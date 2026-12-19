import { ArchiveIcon, ChevronLeftIcon, ChevronRightIcon, Cross2Icon, ImageIcon } from "@radix-ui/react-icons";
import { HiOutlineMusicNote, HiPause, HiPlay } from "react-icons/hi";
import { FaSpotify, FaYoutube } from "react-icons/fa";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import Image from "next/image";
import { Album } from "@/models";
import { secretPagesStorage, type SecretPageRecord } from "@/services/secretPagesStorage";
import { yearlyDataStorage } from "@/services/yearlyDataStorage";
import { formatSecondsAsMmSs, parseTimeToSeconds } from "@/utils/audioStartTime";
import { extractAlbumAccentColor, peekAlbumAccentColor } from "@/utils/albumAccentColor";
import {
  encodeSpotifySoundtrackPath,
  encodeYoutubeSoundtrackPath,
  getSoundtrackSource,
  parseSpotifySoundtrackId,
  parseYoutubeSoundtrackId,
  type SoundtrackSource,
} from "@/utils/soundtrackSource";
import { Button, InlineMarkdown, Skeleton, Spinner, useToast } from "@/components";
import { Dialog } from "../Dialog";
import { shouldIgnoreDialogDismiss } from "../Toast/dismissGuard";
import { ExternalSoundtrackPlayer } from "./ExternalSoundtrackPlayer";
import { SoundtrackChooser } from "./SoundtrackChooser";
import styles from "./styles.module.scss";

interface ModalExtraContentProps {
  year: number;
  albums: Album[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
  yearSelectRevision: number;
  onYearChange: (year: number) => void;
  minYear: number;
  maxYear: number;
  pendingMonthIndex: number | null;
  onPendingMonthConsumed: () => void;
  playbackHandoff?: { year: number; month: string; playing: boolean } | null;
  handoffEndedNonce?: number;
  onHandoffTogglePause?: () => void;
  onHandoffEnsurePlay?: () => void;
  onHandoffRelease?: () => void;
}

function truncateFilename(name: string, maxLen: number) {
  if (name.length <= maxLen) return name;
  return `${name.slice(0, maxLen - 1)}…`;
}

const MOBILE_SWIPE_MQ = "(hover: none) and (pointer: coarse)";
const SWIPE_AXIS_LOCK_PX = 12;
const SWIPE_COMMIT_PX = 64;
const SWIPE_COMMIT_RATIO = 0.18;
const SWIPE_VELOCITY = 0.4;
const SWIPE_OUT_MS = 220;
const SWIPE_IN_MS = 340;
const EDGE_RESISTANCE = 0.22;

function isMobileSwipeDevice() {
  return window.matchMedia(MOBILE_SWIPE_MQ).matches;
}

function pageKeyYearMonth(pageKey: string): { year: number; month: string } | null {
  const sep = pageKey.indexOf(":");
  if (sep <= 0) return null;
  const year = Number(pageKey.slice(0, sep));
  const month = pageKey.slice(sep + 1);
  if (!Number.isFinite(year) || !month) return null;
  return { year, month };
}

function isMonthSwipeIgnoredTarget(target: EventTarget | null) {
  if (!(target instanceof Element)) return false;
  return Boolean(target.closest("button, input, textarea, select, a"));
}

function normalizeCoverUrl(url: string | null | undefined): string | null {
  const trimmed = typeof url === "string" ? url.trim() : "";
  return trimmed ? trimmed : null;
}

function waitMs(ms: number) {
  return new Promise<void>((resolve) => {
    window.setTimeout(resolve, ms);
  });
}

function useMobileMonthSwipe({
  onPrev,
  onNext,
  prevDisabled,
  nextDisabled,
}: {
  onPrev: () => void;
  onNext: () => void;
  prevDisabled: boolean;
  nextDisabled: boolean;
}) {
  const surfaceNodeRef = useRef<HTMLDivElement | null>(null);
  const layerNodeRef = useRef<HTMLDivElement | null>(null);
  const cleanupRef = useRef<(() => void) | null>(null);
  const onPrevRef = useRef(onPrev);
  const onNextRef = useRef(onNext);
  const prevDisabledRef = useRef(prevDisabled);
  const nextDisabledRef = useRef(nextDisabled);
  onPrevRef.current = onPrev;
  onNextRef.current = onNext;
  prevDisabledRef.current = prevDisabled;
  nextDisabledRef.current = nextDisabled;

  const attachIfReady = useCallback(() => {
    cleanupRef.current?.();
    cleanupRef.current = null;
    const surface = surfaceNodeRef.current;
    const layer = layerNodeRef.current;
    if (!surface || !layer) return;

    let cancelled = false;
    const state = {
      mode: "none" as "none" | "touch" | "pointer",
      pointerId: -1,
      startX: 0,
      startY: 0,
      lastX: 0,
      lastT: 0,
      velocity: 0,
      axis: null as "h" | "v" | null,
      offset: 0,
      active: false,
      busy: false,
      windowBound: false,
    };

    const prefersReducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    const setOffset = (px: number, animateMs = 0) => {
      if (cancelled) return;
      state.offset = px;
      const width = Math.max(surface.clientWidth, 1);
      const fade = Math.min(Math.abs(px) / width * 0.28, 0.28);
      layer.style.transition = animateMs > 0
        ? `transform ${animateMs}ms cubic-bezier(0.22, 1, 0.36, 1), opacity ${animateMs}ms ease`
        : "none";
      layer.style.transform = `translate3d(${px}px, 0, 0)`;
      layer.style.opacity = px === 0 ? "1" : String(1 - fade);
    };

    const resetLayer = () => {
      layer.style.transition = "none";
      layer.style.transform = "";
      layer.style.opacity = "";
      state.offset = 0;
    };

    const resist = (dx: number) => {
      const blocked = (dx > 0 && prevDisabledRef.current) || (dx < 0 && nextDisabledRef.current);
      return blocked ? dx * EDGE_RESISTANCE : dx;
    };

    const finishSwipe = async (commitDir: "prev" | "next" | null) => {
      const width = Math.max(surface.clientWidth, 1);
      if (!commitDir) {
        setOffset(0, 280);
        await waitMs(300);
        if (!cancelled) resetLayer();
        return;
      }

      if (prefersReducedMotion()) {
        resetLayer();
        if (commitDir === "next") onNextRef.current();
        else onPrevRef.current();
        return;
      }

      setOffset(commitDir === "next" ? -width : width, SWIPE_OUT_MS);
      await waitMs(SWIPE_OUT_MS);
      if (cancelled) return;
      setOffset(commitDir === "next" ? width : -width, 0);
      if (commitDir === "next") onNextRef.current();
      else onPrevRef.current();
      await new Promise<void>((resolve) => {
        requestAnimationFrame(() => {
          requestAnimationFrame(() => resolve());
        });
      });
      if (cancelled) return;
      setOffset(0, SWIPE_IN_MS);
      await waitMs(SWIPE_IN_MS);
      if (!cancelled) resetLayer();
    };

    const unbindWindow = () => {
      if (!state.windowBound) return;
      state.windowBound = false;
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerUp);
      window.removeEventListener("pointercancel", onPointerCancel);
      window.removeEventListener("touchmove", onTouchMove);
      window.removeEventListener("touchend", onTouchEnd);
      window.removeEventListener("touchcancel", onTouchCancel);
    };

    const bindWindow = () => {
      if (state.windowBound) return;
      state.windowBound = true;
      window.addEventListener("pointermove", onPointerMove, { passive: false });
      window.addEventListener("pointerup", onPointerUp);
      window.addEventListener("pointercancel", onPointerCancel);
      window.addEventListener("touchmove", onTouchMove, { passive: false });
      window.addEventListener("touchend", onTouchEnd);
      window.addEventListener("touchcancel", onTouchCancel);
    };

    const beginSwipe = (clientX: number, clientY: number, timeStamp: number, pointerId: number, mode: "touch" | "pointer") => {
      state.active = true;
      state.mode = mode;
      state.axis = null;
      state.pointerId = pointerId;
      state.startX = clientX;
      state.startY = clientY;
      state.lastX = clientX;
      state.lastT = timeStamp;
      state.velocity = 0;
      state.offset = 0;
      bindWindow();
    };

    const handleMove = (clientX: number, clientY: number, timeStamp: number) => {
      const dx = clientX - state.startX;
      const dy = clientY - state.startY;
      const dt = timeStamp - state.lastT;
      if (dt > 0) {
        state.velocity = (clientX - state.lastX) / dt;
      }
      state.lastX = clientX;
      state.lastT = timeStamp;

      if (!state.axis) {
        if (Math.abs(dx) < SWIPE_AXIS_LOCK_PX && Math.abs(dy) < SWIPE_AXIS_LOCK_PX) return;
        state.axis = Math.abs(dx) >= Math.abs(dy) ? "h" : "v";
        if (state.axis === "v") {
          unbindWindow();
          state.active = false;
          state.mode = "none";
          state.pointerId = -1;
          resetLayer();
          return;
        }
      }

      if (state.axis !== "h") return;
      setOffset(resist(dx));
    };

    const completeSwipe = () => {
      const wasHorizontal = state.axis === "h";
      const offset = state.offset;
      const velocity = state.velocity;
      state.active = false;
      state.mode = "none";
      state.axis = null;
      state.pointerId = -1;
      unbindWindow();

      if (!wasHorizontal) {
        resetLayer();
        return;
      }

      const width = Math.max(surface.clientWidth, 1);
      const threshold = Math.min(SWIPE_COMMIT_PX, width * SWIPE_COMMIT_RATIO);
      const dir: "prev" | "next" = offset < 0 ? "next" : "prev";
      const blocked = dir === "next" ? nextDisabledRef.current : prevDisabledRef.current;
      const distanceOk = Math.abs(offset) >= threshold;
      const velocityOk =
        (dir === "next" && velocity <= -SWIPE_VELOCITY) ||
        (dir === "prev" && velocity >= SWIPE_VELOCITY);
      const commit = !blocked && (distanceOk || (velocityOk && Math.abs(offset) > 16));

      state.busy = true;
      void finishSwipe(commit ? dir : null).finally(() => {
        state.busy = false;
      });
    };

    const onTouchStart = (event: TouchEvent) => {
      if (state.busy || state.active) return;
      if (!isMobileSwipeDevice()) return;
      if (isMonthSwipeIgnoredTarget(event.target)) return;
      if (event.touches.length !== 1) return;
      const touch = event.touches[0];
      beginSwipe(touch.clientX, touch.clientY, event.timeStamp, touch.identifier, "touch");
    };

    const onTouchMove = (event: TouchEvent) => {
      if (!state.active || state.mode !== "touch") return;
      const touch =
        Array.from(event.changedTouches).find((item) => item.identifier === state.pointerId) ??
        Array.from(event.touches).find((item) => item.identifier === state.pointerId) ??
        event.touches[0];
      if (!touch) return;
      handleMove(touch.clientX, touch.clientY, event.timeStamp);
      if (state.axis === "h") event.preventDefault();
    };

    const onTouchEnd = (event: TouchEvent) => {
      if (!state.active || state.mode !== "touch") return;
      const ended = Array.from(event.changedTouches).some((item) => item.identifier === state.pointerId);
      if (!ended && event.touches.length > 0) return;
      completeSwipe();
    };

    const onTouchCancel = (event: TouchEvent) => {
      if (!state.active || state.mode !== "touch") return;
      const ended = Array.from(event.changedTouches).some((item) => item.identifier === state.pointerId);
      if (!ended && event.touches.length > 0) return;
      completeSwipe();
    };

    const onPointerDown = (event: PointerEvent) => {
      if (state.busy || state.active) return;
      if (!isMobileSwipeDevice()) return;
      if (event.pointerType === "touch") return;
      if (event.pointerType !== "mouse") return;
      if (event.button !== 0) return;
      if (isMonthSwipeIgnoredTarget(event.target)) return;
      beginSwipe(event.clientX, event.clientY, event.timeStamp, event.pointerId, "pointer");
    };

    const onPointerMove = (event: PointerEvent) => {
      if (!state.active || state.mode !== "pointer") return;
      if (event.pointerId !== state.pointerId) return;
      handleMove(event.clientX, event.clientY, event.timeStamp);
      if (state.axis === "h") event.preventDefault();
    };

    const onPointerUp = (event: PointerEvent) => {
      if (!state.active || state.mode !== "pointer") return;
      if (event.pointerId !== state.pointerId) return;
      completeSwipe();
    };

    const onPointerCancel = (event: PointerEvent) => {
      if (!state.active || state.mode !== "pointer") return;
      if (event.pointerId !== state.pointerId) return;
      completeSwipe();
    };

    const onDragStart = (event: DragEvent) => {
      event.preventDefault();
    };

    surface.addEventListener("touchstart", onTouchStart, { passive: true });
    surface.addEventListener("pointerdown", onPointerDown);
    surface.addEventListener("dragstart", onDragStart);

    cleanupRef.current = () => {
      cancelled = true;
      unbindWindow();
      surface.removeEventListener("touchstart", onTouchStart);
      surface.removeEventListener("pointerdown", onPointerDown);
      surface.removeEventListener("dragstart", onDragStart);
      resetLayer();
    };
  }, []);

  const surfaceRef = useCallback((node: HTMLDivElement | null) => {
    surfaceNodeRef.current = node;
    attachIfReady();
  }, [attachIfReady]);

  const layerRef = useCallback((node: HTMLDivElement | null) => {
    layerNodeRef.current = node;
    attachIfReady();
  }, [attachIfReady]);

  useEffect(() => () => {
    cleanupRef.current?.();
    cleanupRef.current = null;
  }, []);

  return { surfaceRef, layerRef };
}

export function ModalExtraContent({
  year,
  albums,
  open,
  onOpenChange,
  yearSelectRevision,
  onYearChange,
  minYear,
  maxYear,
  pendingMonthIndex,
  onPendingMonthConsumed,
  playbackHandoff = null,
  handoffEndedNonce = 0,
  onHandoffTogglePause,
  onHandoffEnsurePlay,
  onHandoffRelease,
}: ModalExtraContentProps) {
  const { show: showToast } = useToast();
  const months = useMemo(() => [
    "January", "February", "March", "April", "May", "June",
    "July", "August", "September", "October", "November", "December",
  ], []);
  const [view, setView] = useState({ year, monthIndex: 0 });
  const modalYear = view.year;
  const selectedMonthIndex = view.monthIndex;
  const [content, setContent] = useState("");
  const [loadingContent, setLoadingContent] = useState(false);
  const [editing, setEditing] = useState(false);
  const editingRef = useRef(false);
  editingRef.current = editing;
  const [albumEntries, setAlbumEntries] = useState<Album[]>(albums);
  const [albumEntriesYear, setAlbumEntriesYear] = useState(year);
  const [imageLoading, setImageLoading] = useState(false);
  const [audioSrc, setAudioSrc] = useState<string | null>(null);
  const [audioReloadNonce, setAudioReloadNonce] = useState(0);
  const [dialogPlaybackNonce, setDialogPlaybackNonce] = useState(0);
  const [uploadBusy, setUploadBusy] = useState(false);
  const [removeBusy, setRemoveBusy] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [savedAlbumCoverUrl, setSavedAlbumCoverUrl] = useState<string | null>(null);
  const [audioUi, setAudioUi] = useState<{
    hasTrack: boolean;
    filename: string | null;
    startSeconds: number;
    source: SoundtrackSource | null;
    externalId: string | null;
  }>({ hasTrack: false, filename: null, startSeconds: 0, source: null, externalId: null });
  const [startTimeDraft, setStartTimeDraft] = useState("0:00");
  const [chooserOpen, setChooserOpen] = useState(false);
  const [confirmEraseNote, setConfirmEraseNote] = useState(false);
  const [eraseNoteBusy, setEraseNoteBusy] = useState(false);
  const [soundtrackPlaying, setSoundtrackPlaying] = useState(false);
  const [externalPlaybackPaused, setExternalPlaybackPaused] = useState(false);
  const [islandAccent, setIslandAccent] = useState<{ url: string; color: string } | null>(null);
  const [renderedSoundtrackKey, setRenderedSoundtrackKey] = useState("");
  const [loadedSoundtrackKey, setLoadedSoundtrackKey] = useState("");
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const debounceRef = useRef<number | null>(null);
  const startTimeDebounceRef = useRef<number | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [audioElement, setAudioElement] = useState<HTMLAudioElement | null>(null);
  const setAudioNode = useCallback((node: HTMLAudioElement | null) => {
    audioRef.current = node;
    setAudioElement((current) => (current === node ? current : node));
  }, []);
  const keyboardFocusAnchorRef = useRef<HTMLDivElement | null>(null);
  const viewRevisionRef = useRef(0);
  const islandAccentUrlRef = useRef<string | null>(null);
  const appliedPageSignatureRef = useRef("");
  const decryptFailedRef = useRef(false);
  const contentLoadedKeyRef = useRef<string | null>(null);
  const loadedRevisionRef = useRef<number | null>(null);
  const loadedHadContentRef = useRef(false);
  const lastSavedContentRef = useRef("");
  const contentRef = useRef("");
  const modalYearRef = useRef(modalYear);
  modalYearRef.current = modalYear;

  const resolvedMonthIndex = open && pendingMonthIndex !== null ? pendingMonthIndex : selectedMonthIndex;
  const selectedMonth = months[resolvedMonthIndex];
  const soundtrackPageKey = `${modalYear}:${selectedMonth}`;
  if (renderedSoundtrackKey !== soundtrackPageKey) {
    setRenderedSoundtrackKey(soundtrackPageKey);
    setLoadedSoundtrackKey("");
    setIslandAccent(null);
    setSavedAlbumCoverUrl(null);
    setSoundtrackPlaying(false);
    setExternalPlaybackPaused(false);
    setAudioUi({ hasTrack: false, filename: null, startSeconds: 0, source: null, externalId: null });
  }
  const selectedAlbum = albumEntries.find((item) => item.month === selectedMonth);
  const monthAlbumCoverUrl = albumEntriesYear === modalYear ? normalizeCoverUrl(selectedAlbum?.imageUrl) : null;
  const backgroundImageUrl = normalizeCoverUrl(savedAlbumCoverUrl) ?? monthAlbumCoverUrl;
  const peekedIslandAccent = backgroundImageUrl ? peekAlbumAccentColor(backgroundImageUrl) : null;
  const islandAccentColor = peekedIslandAccent ?? (islandAccent && backgroundImageUrl && islandAccent.url === backgroundImageUrl ? islandAccent.color : null);
  const soundtrackReady = loadedSoundtrackKey === soundtrackPageKey;
  const handoffActive = Boolean(open && playbackHandoff && playbackHandoff.year === modalYear && playbackHandoff.month === selectedMonth);
  const islandPlaying = handoffActive ? playbackHandoff!.playing : soundtrackPlaying;

  contentRef.current = content;
  const displayAudioName = (audioUi.filename?.trim() || "Soundtrack").replace(/\s—\s/g, " - ");

  const stopAudioPlayback = useCallback(() => {
    const el = audioRef.current;
    if (!el) return;
    el.pause();
    el.removeAttribute("src");
    el.load();
  }, []);

  const toggleSoundtrackPlayback = useCallback(() => {
    if (handoffActive) {
      onHandoffTogglePause?.();
      return;
    }
    if (audioUi.source === "file") {
      const el = audioRef.current;
      if (!el) return;
      if (el.paused) void el.play().catch(() => undefined);
      else el.pause();
      return;
    }
    if (audioUi.source === "youtube" || audioUi.source === "spotify") {
      setExternalPlaybackPaused((current) => !current);
    }
  }, [audioUi.source, handoffActive, onHandoffTogglePause]);

  const goPrevMonth = useCallback(() => {
    if (selectedMonthIndex > 0) {
      setView((current) => ({ ...current, monthIndex: current.monthIndex - 1 }));
    } else if (modalYear > minYear) {
      const y = modalYear - 1;
      setView({ year: y, monthIndex: months.length - 1 });
      onYearChange(y);
    }
  }, [selectedMonthIndex, modalYear, minYear, months.length, onYearChange]);

  const goNextMonth = useCallback(() => {
    if (selectedMonthIndex < months.length - 1) {
      setView((current) => ({ ...current, monthIndex: current.monthIndex + 1 }));
    } else if (modalYear < maxYear) {
      const y = modalYear + 1;
      setView({ year: y, monthIndex: 0 });
      onYearChange(y);
    }
  }, [selectedMonthIndex, modalYear, maxYear, months.length, onYearChange]);

  const advanceAfterSoundtrack = useCallback(() => {
    if (editingRef.current) return;
    if (resolvedMonthIndex >= months.length - 1) return;
    goNextMonth();
  }, [goNextMonth, resolvedMonthIndex, months.length]);

  const prevDisabled = resolvedMonthIndex === 0 && modalYear <= minYear;
  const nextDisabled = resolvedMonthIndex === months.length - 1 && modalYear >= maxYear;
  const { surfaceRef, layerRef } = useMobileMonthSwipe({
    onPrev: goPrevMonth,
    onNext: goNextMonth,
    prevDisabled,
    nextDisabled,
  });

  const applyLoadedSecretPage = useCallback((rec: SecretPageRecord, revision: number) => {
    decryptFailedRef.current = Boolean(rec.decryptFailed);
    contentLoadedKeyRef.current = `${modalYear}:${selectedMonth}`;
    loadedRevisionRef.current = revision;
    loadedHadContentRef.current = Boolean(rec.content.trim()) || Boolean(rec.decryptFailed);
    lastSavedContentRef.current = rec.content;
    setContent(rec.content);
    setSavedAlbumCoverUrl(normalizeCoverUrl(rec.album_cover_url));
    setLoadedSoundtrackKey(`${modalYear}:${selectedMonth}`);
    const hasBlob = Boolean(rec.audio_blob && rec.audio_blob.byteLength > 0);
    const source = getSoundtrackSource(rec.audio_storage_path, hasBlob);
    const startSec = typeof rec.audio_start_seconds === "number" && Number.isFinite(rec.audio_start_seconds) ? Math.max(0, rec.audio_start_seconds) : 0;
    setAudioUi({
      hasTrack: source !== null,
      filename: rec.audio_original_filename,
      startSeconds: startSec,
      source,
      externalId: source === "youtube" ? parseYoutubeSoundtrackId(rec.audio_storage_path) : source === "spotify" ? parseSpotifySoundtrackId(rec.audio_storage_path) : null,
    });
    setStartTimeDraft(formatSecondsAsMmSs(startSec));
    setLoadingContent(false);
    appliedPageSignatureRef.current = `${modalYear}:${selectedMonth}:${rec.content}:${rec.audio_storage_path ?? ""}:${rec.album_cover_url ?? ""}:${startSec}:${Boolean(rec.decryptFailed)}`;
  }, [modalYear, selectedMonth]);

  useEffect(() => {
    const username = localStorage.getItem("lastfm_username");
    if (!username) return;
    let cancelled = false;
    void secretPagesStorage.prefetchYear(username, modalYear).then(() => {
      if (cancelled) return;
      for (const month of months) {
        const cover = normalizeCoverUrl(secretPagesStorage.peekSecretPage(username, modalYear, month)?.album_cover_url);
        if (cover) void extractAlbumAccentColor(cover);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [modalYear, months]);

  useEffect(() => {
    return secretPagesStorage.subscribe(() => {
      if (!open || editingRef.current) return;
      const username = localStorage.getItem("lastfm_username");
      if (!username) return;
      const cached = secretPagesStorage.peekSecretPage(username, modalYear, selectedMonth);
      if (!cached) return;
      const startSec = typeof cached.audio_start_seconds === "number" && Number.isFinite(cached.audio_start_seconds) ? Math.max(0, cached.audio_start_seconds) : 0;
      const signature = `${modalYear}:${selectedMonth}:${cached.content}:${cached.audio_storage_path ?? ""}:${cached.album_cover_url ?? ""}:${startSec}:${Boolean(cached.decryptFailed)}`;
      if (appliedPageSignatureRef.current === signature) return;
      applyLoadedSecretPage(cached, viewRevisionRef.current);
      const peekedUrl = secretPagesStorage.peekAudioPlaybackUrl(modalYear, selectedMonth, cached);
      if (peekedUrl || !cached.audio_storage_path) setAudioSrc(peekedUrl);
    });
  }, [open, modalYear, selectedMonth, applyLoadedSecretPage]);

  useEffect(() => {
    const username = localStorage.getItem("lastfm_username");
    if (!username || modalYear === year) return;

    const yearToLoad = modalYear;
    let cancelled = false;

    void yearlyDataStorage.getYearlyData(username, yearToLoad, "albums")
      .then((data) => {
        if (cancelled || yearToLoad !== modalYearRef.current) return;
        setAlbumEntries(data && data.length > 0 ? (data as Album[]) : []);
        setAlbumEntriesYear(yearToLoad);
      })
      .catch(() => {
        if (!cancelled && yearToLoad === modalYearRef.current) {
          setAlbumEntries([]);
          setAlbumEntriesYear(yearToLoad);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [modalYear, year]);

  useEffect(() => {
    setView((current) => (current.year === year ? current : { ...current, year }));
  }, [year]);

  useEffect(() => {
    setView((current) => ({ ...current, monthIndex: 0 }));
  }, [yearSelectRevision]);

  useEffect(() => {
    if (!open || pendingMonthIndex === null) return;
    setView((current) => ({ ...current, monthIndex: pendingMonthIndex }));
    onPendingMonthConsumed();
  }, [open, pendingMonthIndex, onPendingMonthConsumed]);

  useLayoutEffect(() => {
    if (modalYear === year) {
      setAlbumEntries(albums);
      setAlbumEntriesYear(year);
      return;
    }
    setAlbumEntries([]);
    setAlbumEntriesYear(modalYear);
  }, [albums, modalYear, year]);

  useEffect(() => {
    if (albumEntriesYear !== modalYear) return;
    for (const album of albumEntries) {
      const cover = normalizeCoverUrl(album.imageUrl);
      if (cover) void extractAlbumAccentColor(cover);
    }
  }, [albumEntries, albumEntriesYear, modalYear]);

  useLayoutEffect(() => {
    if (!open) return;
    viewRevisionRef.current += 1;
    if (debounceRef.current) {
      window.clearTimeout(debounceRef.current);
      debounceRef.current = null;
      const prevKey = contentLoadedKeyRef.current;
      const pending = contentRef.current;
      const parsed = prevKey ? pageKeyYearMonth(prevKey) : null;
      const username = localStorage.getItem("lastfm_username");
      if (parsed && username && pending.trim() && !decryptFailedRef.current) {
        void secretPagesStorage.storeSecretPage(username, parsed.year, parsed.month, { content: pending });
      }
    }
    if (startTimeDebounceRef.current) {
      window.clearTimeout(startTimeDebounceRef.current);
      startTimeDebounceRef.current = null;
    }
    const username = localStorage.getItem("lastfm_username");
    const cached = open && username ? secretPagesStorage.peekSecretPage(username, modalYear, selectedMonth) : null;
    setEditing(false);
    setConfirmEraseNote(false);
    setEraseNoteBusy(false);
    setUploadError(null);
    setSoundtrackPlaying(false);
    setExternalPlaybackPaused(false);
    if (cached) {
      applyLoadedSecretPage(cached, viewRevisionRef.current);
      const peekedUrl = secretPagesStorage.peekAudioPlaybackUrl(modalYear, selectedMonth, cached);
      setAudioSrc(peekedUrl);
      setImageLoading(false);
      return;
    }
    setLoadedSoundtrackKey("");
    setIslandAccent(null);
    decryptFailedRef.current = false;
    contentLoadedKeyRef.current = null;
    loadedRevisionRef.current = null;
    loadedHadContentRef.current = false;
    lastSavedContentRef.current = "";
    setSavedAlbumCoverUrl(null);
    setContent("");
    setLoadingContent(true);
    setImageLoading(false);
    setAudioSrc(null);
    setAudioUi({ hasTrack: false, filename: null, startSeconds: 0, source: null, externalId: null });
    setStartTimeDraft("0:00");
  }, [open, modalYear, selectedMonth, audioReloadNonce, applyLoadedSecretPage]);

  useEffect(() => {
    if (open) {
      return;
    }
    stopAudioPlayback();
    setAudioSrc(null);
    setChooserOpen(false);
  }, [open, stopAudioPlayback]);

  useEffect(() => {
    if (!open) return;
    const username = localStorage.getItem("lastfm_username");
    if (!username) {
      setContent("");
      setSavedAlbumCoverUrl(null);
      setLoadedSoundtrackKey("");
      setAudioSrc(null);
      setAudioUi({ hasTrack: false, filename: null, startSeconds: 0, source: null, externalId: null });
      setStartTimeDraft("0:00");
      setLoadingContent(false);
      return;
    }

    let cancelled = false;
    const revision = viewRevisionRef.current;
    const hadCache = secretPagesStorage.peekSecretPage(username, modalYear, selectedMonth) !== null;

    (async () => {
      const rec = await secretPagesStorage.getSecretPage(username, modalYear, selectedMonth);
      if (cancelled || revision !== viewRevisionRef.current) return;
      if (!hadCache) applyLoadedSecretPage(rec, revision);
      if (rec.decryptFailed) {
        showToast({
          title: 'Could not load this note',
          description: 'You can write a new note. Blank text will not overwrite what is already saved.',
          variant: 'warning',
          duration: 12000,
        });
      }
      const hasBlob = Boolean(rec.audio_blob && rec.audio_blob.byteLength > 0);
      const source = getSoundtrackSource(rec.audio_storage_path, hasBlob);
      const hadPeekedUrl = source === "file" && Boolean(secretPagesStorage.peekAudioPlaybackUrl(modalYear, selectedMonth, rec));
      const url = source === "file" ? await secretPagesStorage.getAudioPlaybackUrl(modalYear, selectedMonth, rec) : null;
      if (cancelled || revision !== viewRevisionRef.current) return;
      setAudioSrc(url);
      setLoadingContent(false);
      if (!hadPeekedUrl) setDialogPlaybackNonce((n) => n + 1);
    })();

    return () => {
      cancelled = true;
    };
  }, [open, modalYear, selectedMonth, audioReloadNonce, showToast, applyLoadedSecretPage]);

  useEffect(() => {
    if (!playbackHandoff || !open) return;
    if (playbackHandoff.year !== modalYear || playbackHandoff.month !== selectedMonth) onHandoffRelease?.();
  }, [playbackHandoff, open, modalYear, selectedMonth, onHandoffRelease]);

  useEffect(() => {
    if (!handoffActive) return;
    onHandoffEnsurePlay?.();
  }, [handoffActive, onHandoffEnsurePlay]);

  const handledHandoffEndedNonceRef = useRef(0);
  useEffect(() => {
    if (handoffEndedNonce === 0) {
      handledHandoffEndedNonceRef.current = 0;
      return;
    }
    if (!handoffActive) return;
    if (handledHandoffEndedNonceRef.current === handoffEndedNonce) return;
    handledHandoffEndedNonceRef.current = handoffEndedNonce;
    advanceAfterSoundtrack();
  }, [handoffEndedNonce, handoffActive, advanceAfterSoundtrack]);

  const handoffReloadNonceRef = useRef(audioReloadNonce);
  useEffect(() => {
    if (!handoffActive) {
      handoffReloadNonceRef.current = audioReloadNonce;
      return;
    }
    if (handoffReloadNonceRef.current === audioReloadNonce) return;
    handoffReloadNonceRef.current = audioReloadNonce;
    onHandoffRelease?.();
  }, [handoffActive, audioReloadNonce, onHandoffRelease]);

  useEffect(() => {
    const el = audioElement;
    if (handoffActive) {
      if (el) el.pause();
      return;
    }
    if (!open || !el || !audioSrc || loadingContent || audioUi.source !== "file") {
      if (el && (!open || !audioSrc || loadingContent)) {
        el.pause();
        if (!open) {
          el.removeAttribute("src");
        }
      }
      if (audioUi.source === "file") setSoundtrackPlaying(false);
      return;
    }

    const startSec = Math.max(0, audioUi.startSeconds);
    let stopped = false;

    const beginPlayback = () => {
      if (stopped) return;
      if (startSec > 0 && Number.isFinite(el.duration) && el.duration > 0) {
        el.currentTime = Math.min(startSec, Math.max(0, el.duration - 0.05));
      }
      void el.play().catch(() => {
        if (stopped) return;
        el.addEventListener("canplay", () => {
          if (!stopped) void el.play().catch(() => undefined);
        }, { once: true });
      });
    };

    const onEnded = () => {
      advanceAfterSoundtrack();
    };

    el.loop = false;
    el.src = audioSrc;
    el.load();
    el.addEventListener("ended", onEnded);

    if (el.readyState >= HTMLMediaElement.HAVE_METADATA) {
      beginPlayback();
    } else {
      el.addEventListener("loadedmetadata", beginPlayback, { once: true });
    }

    const syncPlaying = () => setSoundtrackPlaying(!el.paused && !el.ended);
    el.addEventListener("playing", syncPlaying);
    el.addEventListener("pause", syncPlaying);
    el.addEventListener("ended", syncPlaying);

    return () => {
      stopped = true;
      el.removeEventListener("ended", onEnded);
      el.removeEventListener("loadedmetadata", beginPlayback);
      el.removeEventListener("playing", syncPlaying);
      el.removeEventListener("pause", syncPlaying);
      el.removeEventListener("ended", syncPlaying);
      el.pause();
      setSoundtrackPlaying(false);
    };
  }, [audioElement, open, audioSrc, audioUi.startSeconds, audioUi.source, dialogPlaybackNonce, loadingContent, advanceAfterSoundtrack, handoffActive]);

  useLayoutEffect(() => {
    if (!backgroundImageUrl) {
      setImageLoading(false);
      return;
    }
    const probe = document.createElement("img");
    probe.src = backgroundImageUrl;
    setImageLoading(!(probe.complete && probe.naturalWidth > 0));
  }, [backgroundImageUrl, modalYear, selectedMonth]);

  useEffect(() => {
    if (!open || !soundtrackReady || !audioUi.hasTrack || !backgroundImageUrl) {
      islandAccentUrlRef.current = null;
      setIslandAccent(null);
      return;
    }
    const imageUrl = backgroundImageUrl;
    islandAccentUrlRef.current = imageUrl;
    const cachedAccent = peekAlbumAccentColor(imageUrl);
    if (cachedAccent) {
      setIslandAccent({ url: imageUrl, color: cachedAccent });
      return;
    }
    setIslandAccent(null);
    let cancelled = false;
    const applyAccent = (accent: string | null) => {
      if (cancelled || islandAccentUrlRef.current !== imageUrl || !accent) return;
      setIslandAccent({ url: imageUrl, color: accent });
    };
    void extractAlbumAccentColor(imageUrl).then(applyAccent).catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [open, soundtrackReady, audioUi.hasTrack, backgroundImageUrl, modalYear, selectedMonth, audioReloadNonce]);

  useEffect(() => {
    if (!editing || !textareaRef.current) return;
    textareaRef.current.focus();
    const length = textareaRef.current.value.length;
    textareaRef.current.setSelectionRange(length, length);
  }, [editing]);

  const saveContent = async (value: string, options?: { allowEmpty?: boolean }) => {
    const username = localStorage.getItem("lastfm_username");
    if (!username) return;
    const pageKey = `${modalYear}:${selectedMonth}`;
    if (contentLoadedKeyRef.current !== pageKey) return;
    if (loadedRevisionRef.current !== viewRevisionRef.current) return;
    if (decryptFailedRef.current && !value.trim()) return;
    if (!value.trim() && loadedHadContentRef.current && !options?.allowEmpty) return;
    const cover = monthAlbumCoverUrl ?? normalizeCoverUrl(savedAlbumCoverUrl);
    await secretPagesStorage.storeSecretPage(
      username,
      modalYear,
      selectedMonth,
      cover ? { content: value, album_cover_url: cover } : { content: value },
      { allowReplaceUnreadContent: Boolean(value.trim()) && decryptFailedRef.current, allowEmptyContent: Boolean(options?.allowEmpty) && !value.trim() }
    );
    if (decryptFailedRef.current && value.trim()) {
      decryptFailedRef.current = false;
      loadedHadContentRef.current = true;
    }
    if (value.trim()) {
      loadedHadContentRef.current = true;
      lastSavedContentRef.current = value;
    } else if (options?.allowEmpty) {
      loadedHadContentRef.current = false;
      lastSavedContentRef.current = "";
    }
    if (cover) setSavedAlbumCoverUrl(cover);
  };

  const saveAudioStartSeconds = useCallback(
    async (seconds: number) => {
      const username = localStorage.getItem("lastfm_username");
      if (!username || !audioUi.hasTrack) return;
      const clamped = Math.max(0, seconds);
      await secretPagesStorage.storeSecretPage(username, modalYear, selectedMonth, {
        audio_start_seconds: clamped,
      });
      setAudioUi((u) => ({ ...u, startSeconds: clamped }));
      setStartTimeDraft(formatSecondsAsMmSs(clamped));
      if (handoffActive) onHandoffRelease?.();
    },
    [audioUi.hasTrack, selectedMonth, modalYear, handoffActive, onHandoffRelease]
  );

  const handleChange = (value: string) => {
    setContent(value);
    if (debounceRef.current) window.clearTimeout(debounceRef.current);
    debounceRef.current = window.setTimeout(() => {
      void saveContent(value);
    }, 700);
  };

  const handleBlur = async () => {
    if (debounceRef.current) {
      window.clearTimeout(debounceRef.current);
      debounceRef.current = null;
    }
    if (!content.trim() && loadedHadContentRef.current && !decryptFailedRef.current) {
      setConfirmEraseNote(true);
      setEditing(false);
      return;
    }
    await saveContent(content);
    setEditing(false);
  };

  const cancelEraseNote = () => {
    setConfirmEraseNote(false);
    setContent(lastSavedContentRef.current);
  };

  const confirmEraseNoteSave = async () => {
    setEraseNoteBusy(true);
    try {
      await saveContent("", { allowEmpty: true });
      setContent("");
      setConfirmEraseNote(false);
    } finally {
      setEraseNoteBusy(false);
    }
  };

  const flushStartTime = useCallback(() => {
    if (startTimeDebounceRef.current) {
      window.clearTimeout(startTimeDebounceRef.current);
      startTimeDebounceRef.current = null;
    }
    const parsed = parseTimeToSeconds(startTimeDraft);
    if (parsed === null) {
      setStartTimeDraft(formatSecondsAsMmSs(audioUi.startSeconds));
      return;
    }
    const el = audioRef.current;
    let max = Number.POSITIVE_INFINITY;
    if (el && Number.isFinite(el.duration) && el.duration > 0) {
      max = Math.max(0, el.duration - 0.05);
    }
    const clamped = Math.min(parsed, max);
    void saveAudioStartSeconds(clamped);
  }, [audioUi.startSeconds, startTimeDraft, saveAudioStartSeconds]);

  const handleStartTimeChange = (value: string) => {
    setStartTimeDraft(value);
    if (startTimeDebounceRef.current) window.clearTimeout(startTimeDebounceRef.current);
    startTimeDebounceRef.current = window.setTimeout(() => {
      const parsed = parseTimeToSeconds(value);
      if (parsed === null) return;
      const el = audioRef.current;
      let max = Number.POSITIVE_INFINITY;
      if (el && Number.isFinite(el.duration) && el.duration > 0) {
        max = Math.max(0, el.duration - 0.05);
      }
      void saveAudioStartSeconds(Math.min(parsed, max));
    }, 500);
  };

  const attachMp3File = async (file: File) => {
    const username = localStorage.getItem("lastfm_username");
    if (!username) return;
    setUploadBusy(true);
    setUploadError(null);
    try {
      await secretPagesStorage.uploadAudioFile(username, modalYear, selectedMonth, file);
      setAudioReloadNonce((n) => n + 1);
      setChooserOpen(false);
    } catch (err) {
      const message = err instanceof Error ? err.message : "Upload failed";
      setUploadError(message);
      setAudioReloadNonce((n) => n + 1);
      throw err instanceof Error ? err : new Error(message);
    } finally {
      setUploadBusy(false);
    }
  };

  const attachYoutubeSoundtrack = async (videoId: string, title: string) => {
    const username = localStorage.getItem("lastfm_username");
    if (!username) return;
    setUploadBusy(true);
    setUploadError(null);
    try {
      await secretPagesStorage.setExternalSoundtrack(
        username,
        modalYear,
        selectedMonth,
        encodeYoutubeSoundtrackPath(videoId),
        title
      );
      setAudioReloadNonce((n) => n + 1);
      setChooserOpen(false);
    } catch (err) {
      const message = err instanceof Error ? err.message : "Could not save YouTube soundtrack";
      setUploadError(message);
      throw err instanceof Error ? err : new Error(message);
    } finally {
      setUploadBusy(false);
    }
  };

  const attachSpotifySoundtrack = async (trackId: string, title: string) => {
    const username = localStorage.getItem("lastfm_username");
    if (!username) return;
    setUploadBusy(true);
    setUploadError(null);
    try {
      await secretPagesStorage.setExternalSoundtrack(
        username,
        modalYear,
        selectedMonth,
        encodeSpotifySoundtrackPath(trackId),
        title
      );
      setAudioReloadNonce((n) => n + 1);
      setChooserOpen(false);
    } catch (err) {
      const message = err instanceof Error ? err.message : "Could not save Spotify soundtrack";
      setUploadError(message);
      throw err instanceof Error ? err : new Error(message);
    } finally {
      setUploadBusy(false);
    }
  };

  const handleRemoveAudio = async () => {
    const username = localStorage.getItem("lastfm_username");
    if (!username) return;
    setRemoveBusy(true);
    setUploadError(null);
    const serverOk = await secretPagesStorage.removeAudioFile(username, modalYear, selectedMonth);
    setAudioReloadNonce((n) => n + 1);
    if (!serverOk) {
      showToast({
        title: 'Soundtrack removed locally',
        description: 'The cloud copy may still exist. Try again if needed.',
        variant: 'warning',
      });
    } else {
      showToast({
        title: 'Soundtrack removed',
        variant: 'success',
      });
    }
    setRemoveBusy(false);
  };

  const focusKeyboardAnchor = useCallback(() => {
    keyboardFocusAnchorRef.current?.focus({ preventScroll: true });
  }, []);

  useEffect(() => {
    if (!open) return;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;

      const target = event.target;
      const isTextEntryTarget =
        target instanceof HTMLTextAreaElement ||
        (target instanceof HTMLInputElement && target.type !== "file") ||
        (target instanceof HTMLElement && target.isContentEditable);
      if (isTextEntryTarget) {
        return;
      }

      if (event.key === "ArrowLeft") {
        if (prevDisabled) return;
        event.preventDefault();
        goPrevMonth();
        focusKeyboardAnchor();
      } else if (event.key === "ArrowRight") {
        if (nextDisabled) return;
        event.preventDefault();
        goNextMonth();
        focusKeyboardAnchor();
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [open, prevDisabled, nextDisabled, goPrevMonth, goNextMonth, focusKeyboardAnchor]);

  return (
    <>
      <Dialog
        open={open}
        showCloseButton={false}
        contentClassName={styles.dialogContainer}
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          focusKeyboardAnchor();
        }}
        blockDismiss={chooserOpen}
        onOpenChange={(nextOpen) => {
          if (!nextOpen && chooserOpen) return;
          if (nextOpen && pendingMonthIndex === null) {
            setView({ year, monthIndex: 0 });
          }
          onOpenChange(nextOpen);
        }}
        trigger={
          <div className={`${styles.secretIcon}${!open ? ` ${styles.secretIconMobileFixed}` : ` ${styles.secretIconMobileHidden}`}`}>
            <ArchiveIcon className={styles.archiveIconGlyph} />
          </div>
        }
      >
        <div
          ref={keyboardFocusAnchorRef}
          tabIndex={-1}
          className={styles.keyboardFocusAnchor}
          aria-hidden
        />
        <audio ref={setAudioNode} className={styles.hiddenAudio} playsInline preload="auto" />
        <ExternalSoundtrackPlayer
          source={audioUi.source === "youtube" || audioUi.source === "spotify" ? audioUi.source : null}
          externalId={audioUi.externalId}
          active={open && !loadingContent && !handoffActive}
          startSeconds={audioUi.startSeconds}
          paused={externalPlaybackPaused}
          onPlayingChange={setSoundtrackPlaying}
          onEnded={advanceAfterSoundtrack}
        />
        <div ref={surfaceRef} className={styles.dialogContent}>
          <button
            type="button"
            className={styles.mobileCloseButton}
            onClick={(event) => {
              if (shouldIgnoreDialogDismiss()) {
                event.preventDefault();
                event.stopPropagation();
                return;
              }
              onOpenChange(false);
            }}
            aria-label="Close"
          >
            <Cross2Icon width={18} height={18} />
          </button>
          <div ref={layerRef} className={styles.swipeLayer}>
            {backgroundImageUrl ? (
              <Image
                key={`${modalYear}-${selectedMonth}-${backgroundImageUrl}`}
                className={`${styles.albumBackgroundImage} ${imageLoading ? styles.albumImageLoading : ""}`}
                src={backgroundImageUrl}
                alt={selectedAlbum?.name || selectedMonth}
                fill
                draggable={false}
                sizes="(max-width: 1024px) 100vw, 86vh"
                unoptimized
                onLoad={() => setImageLoading(false)}
                onError={() => setImageLoading(false)}
              />
            ) : (
              <div className={styles.imagePlaceholder} aria-label="No album cover for this month">
                <ImageIcon className={styles.placeholderIcon} aria-hidden />
              </div>
            )}

            {imageLoading && backgroundImageUrl && (
              <div className={styles.imageLoadingOverlay}>
                <Spinner size="large" loading={imageLoading} />
              </div>
            )}

            <div className={styles.foregroundContent}>
              <div className={`${styles.leftPanel}${backgroundImageUrl ? "" : ` ${styles.leftPanelPlain}`}`}>
                <div className={styles.monthHeader}>
                  <button
                    type="button"
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={goPrevMonth}
                    className={`${styles.monthArrow} ${styles.monthArrowLeft}`}
                    aria-label="Previous month"
                    disabled={prevDisabled}
                  >
                    <ChevronLeftIcon />
                  </button>
                  <span className={styles.monthTitle}>{selectedMonth}</span>
                  <button
                    type="button"
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={goNextMonth}
                    className={`${styles.monthArrow} ${styles.monthArrowRight}`}
                    aria-label="Next month"
                    disabled={nextDisabled}
                  >
                    <ChevronRightIcon />
                  </button>
                  <span className={styles.monthYear}>{modalYear}</span>
                </div>
                <div className={styles.mediaRow}>
                  {soundtrackReady && audioUi.hasTrack ? (
                    <div className={styles.soundtrackPlayer}>
                      <div
                        key={soundtrackPageKey}
                        className={`${styles.soundtrackIsland}${islandPlaying ? ` ${styles.soundtrackIslandLive}` : ""}${islandAccentColor ? "" : ` ${styles.soundtrackIslandPending}`}`}
                        style={{ "--island-accent": islandAccentColor ?? "255, 255, 255" } as CSSProperties}
                      >
                        <button
                          type="button"
                          className={`${styles.islandArt}${islandPlaying ? ` ${styles.islandArtLive}` : ""}`}
                          onClick={toggleSoundtrackPlayback}
                          aria-label={islandPlaying ? "Pause soundtrack" : "Play soundtrack"}
                        >
                          {backgroundImageUrl ? (
                            <Image
                              src={backgroundImageUrl}
                              alt=""
                              fill
                              sizes="36px"
                              unoptimized
                              className={styles.islandArtImage}
                            />
                          ) : (
                            <HiOutlineMusicNote className={styles.islandArtFallback} aria-hidden />
                          )}
                          <span className={styles.islandArtAction} aria-hidden>
                            {islandPlaying ? <HiPause /> : <HiPlay />}
                          </span>
                        </button>
                        <span className={styles.islandTitle} title={displayAudioName}>
                          {truncateFilename(displayAudioName, 36)}
                        </span>
                        <div className={`${styles.islandWave}${islandPlaying ? ` ${styles.islandWaveLive}` : ""}`} aria-hidden>
                          <i /><i /><i /><i /><i />
                        </div>
                        <button
                          type="button"
                          className={styles.soundtrackRemove}
                          aria-label="Remove soundtrack"
                          disabled={removeBusy || uploadBusy}
                          onClick={() => void handleRemoveAudio()}
                        >
                          <Cross2Icon width={16} height={16} />
                        </button>
                      </div>
                      <div className={styles.startTimeBridge} aria-hidden />
                      <div className={styles.startTimeTooltip} role="tooltip">
                        {audioUi.source === "youtube" || audioUi.source === "spotify" ? (
                          <span className={styles.startTimeSource}>
                            Added by
                            <span className={audioUi.source === "youtube" ? styles.startTimeSourceYoutube : styles.startTimeSourceSpotify}>
                              {audioUi.source === "youtube" ? <FaYoutube className={styles.startTimeSourceIcon} aria-hidden /> : <FaSpotify className={styles.startTimeSourceIcon} aria-hidden />}
                              {audioUi.source === "youtube" ? "YouTube" : "Spotify"}
                            </span>
                          </span>
                        ) : null}
                        <div className={styles.startTimeRow}>
                          <label className={styles.startTimeLabel} htmlFor="secret-audio-start">
                            First play starts at
                          </label>
                          <input
                            id="secret-audio-start"
                            type="text"
                            className={styles.startTimeInput}
                            value={startTimeDraft}
                            onChange={(e) => handleStartTimeChange(e.target.value)}
                            onBlur={() => flushStartTime()}
                            placeholder="m:ss"
                            inputMode="numeric"
                            autoComplete="off"
                          />
                        </div>
                      </div>
                    </div>
                  ) : (
                    <button
                      type="button"
                      className={styles.mediaButton}
                      disabled={uploadBusy}
                      onClick={() => setChooserOpen(true)}
                    >
                      {uploadBusy ? (
                        "Saving…"
                      ) : (
                        <>
                          <HiOutlineMusicNote className={styles.mediaButtonIcon} aria-hidden />
                          Add Soundtrack
                        </>
                      )}
                    </button>
                  )}
                  {uploadError && (
                    <span className={styles.uploadHint} role="status">
                      {uploadError}
                    </span>
                  )}
                </div>
                {loadingContent ? (
                  <Skeleton className={styles.diarySkeleton} />
                ) : confirmEraseNote ? (
                  <div className={styles.diaryConfirm}>
                    <p className={styles.diaryConfirmText}>Erase this note? The saved text for this month will be removed.</p>
                    <div className={styles.diaryConfirmActions}>
                      <Button variant="secondary" size="small" onClick={cancelEraseNote} disabled={eraseNoteBusy}>Cancel</Button>
                      <Button variant="danger" size="small" onClick={() => void confirmEraseNoteSave()} disabled={eraseNoteBusy}>{eraseNoteBusy ? "Erasing…" : "Erase note"}</Button>
                    </div>
                  </div>
                ) : editing ? (
                  <textarea
                    ref={textareaRef}
                    className={styles.diaryInput}
                    value={content}
                    onChange={(event) => handleChange(event.target.value)}
                    onBlur={handleBlur}
                    placeholder="What did things in this month sound like?"
                  />
                ) : (
                  <div
                    className={
                      `${styles.diaryText}${!content ? ` ${styles.diaryTextPlaceholder}` : ""}`
                    }
                    onClick={() => setEditing(true)}
                  >
                    {content
                      ? (
                        <InlineMarkdown
                          text={content}
                          paragraphClassName={styles.markdownParagraph}
                          blockquoteClassName={styles.diaryBlockquote}
                        />
                      )
                      : "What did things in this month sound like?"}
                  </div>
                )}
              </div>
              <div className={styles.rightSpacer} />
            </div>
          </div>
        </div>
      </Dialog>
      <SoundtrackChooser
        open={chooserOpen}
        busy={uploadBusy}
        onOpenChange={setChooserOpen}
        onAttachMp3={attachMp3File}
        onAttachYoutube={attachYoutubeSoundtrack}
        onAttachSpotify={attachSpotifySoundtrack}
      />
    </>
  );
}
