import { useCallback, useEffect, useRef, useState } from "react";
import { secretPagesStorage } from "@/services/secretPagesStorage";
import { getSoundtrackSource, parseSpotifySoundtrackId, parseYoutubeSoundtrackId } from "@/utils/soundtrackSource";
import type { AlbumSoundtrackSession } from "./index";

const HOVER_PREVIEW_DELAY_MS = 140;
const HOVER_PREVIEW_MQ = "(hover: hover) and (pointer: fine)";

type PreviewState = AlbumSoundtrackSession & {
  year: number;
  month: string;
  handedOff: boolean;
};

function canHoverPreview() {
  return typeof window !== "undefined" && window.matchMedia(HOVER_PREVIEW_MQ).matches;
}

export function useAlbumSoundtrackPreview(year: number, modalOpen: boolean) {
  const [preview, setPreview] = useState<PreviewState | null>(null);
  const [playing, setPlaying] = useState(false);
  const [paused, setPaused] = useState(false);
  const [playNonce, setPlayNonce] = useState(0);
  const [endedNonce, setEndedNonce] = useState(0);
  const previewRef = useRef<PreviewState | null>(null);
  const playingRef = useRef(false);
  const modalOpenRef = useRef(modalOpen);
  const hoverTimerRef = useRef<number | null>(null);
  const requestIdRef = useRef(0);
  playingRef.current = playing;
  modalOpenRef.current = modalOpen;

  const clearHoverTimer = useCallback(() => {
    if (hoverTimerRef.current === null) return;
    window.clearTimeout(hoverTimerRef.current);
    hoverTimerRef.current = null;
  }, []);

  const stopPreview = useCallback(() => {
    clearHoverTimer();
    requestIdRef.current += 1;
    previewRef.current = null;
    setPreview(null);
    setPlaying(false);
    setPaused(false);
    setEndedNonce(0);
  }, [clearHoverTimer]);

  const startPreview = useCallback(async (targetYear: number, month: string) => {
    if (modalOpenRef.current) return;
    const current = previewRef.current;
    if (current && current.year === targetYear && current.month === month && !current.handedOff) return;
    const requestId = ++requestIdRef.current;
    const username = localStorage.getItem("lastfm_username");
    if (!username) return;

    let rec = secretPagesStorage.peekSecretPage(username, targetYear, month);
    if (!rec) rec = await secretPagesStorage.getSecretPage(username, targetYear, month);
    if (requestId !== requestIdRef.current || modalOpenRef.current) return;

    const hasBlob = Boolean(rec.audio_blob && rec.audio_blob.byteLength > 0);
    const source = getSoundtrackSource(rec.audio_storage_path, hasBlob);
    if (!source) {
      if (previewRef.current && !previewRef.current.handedOff) stopPreview();
      return;
    }

    const startSeconds = typeof rec.audio_start_seconds === "number" && Number.isFinite(rec.audio_start_seconds) ? Math.max(0, rec.audio_start_seconds) : 0;
    let fileUrl: string | null = null;
    if (source === "file") {
      fileUrl = secretPagesStorage.peekAudioPlaybackUrl(targetYear, month, rec) ?? await secretPagesStorage.getAudioPlaybackUrl(targetYear, month, rec);
      if (requestId !== requestIdRef.current || modalOpenRef.current) return;
      if (!fileUrl) return;
    }

    const externalId = source === "youtube" ? parseYoutubeSoundtrackId(rec.audio_storage_path) : source === "spotify" ? parseSpotifySoundtrackId(rec.audio_storage_path) : null;
    if (source !== "file" && !externalId) return;

    const next: PreviewState = {
      key: `${targetYear}:${month}:${source}:${externalId ?? fileUrl ?? ""}:${startSeconds}`,
      year: targetYear,
      month,
      source,
      externalId,
      fileUrl,
      startSeconds,
      handedOff: false,
    };
    previewRef.current = next;
    setPaused(false);
    setPlaying(false);
    setPreview(next);
  }, [stopPreview]);

  const handleAlbumHoverEnter = useCallback((month: string) => {
    if (!canHoverPreview() || modalOpenRef.current) return;
    clearHoverTimer();
    hoverTimerRef.current = window.setTimeout(() => {
      hoverTimerRef.current = null;
      void startPreview(year, month);
    }, HOVER_PREVIEW_DELAY_MS);
  }, [clearHoverTimer, startPreview, year]);

  const handleAlbumHoverLeave = useCallback((month: string) => {
    clearHoverTimer();
    const current = previewRef.current;
    if (current?.handedOff) return;
    if (!current || (current.year === year && current.month === month)) stopPreview();
  }, [clearHoverTimer, stopPreview, year]);

  const handoffPreviewForMonth = useCallback((month: string) => {
    clearHoverTimer();
    const current = previewRef.current;
    if (current && current.year === year && current.month === month) {
      const handed = { ...current, handedOff: true };
      previewRef.current = handed;
      setPreview(handed);
      setPaused(false);
      setPlayNonce((n) => n + 1);
      return true;
    }
    stopPreview();
    return false;
  }, [clearHoverTimer, stopPreview, year]);

  const togglePaused = useCallback(() => {
    setPaused((current) => !current);
  }, []);

  const ensurePlaying = useCallback(() => {
    setPaused(false);
    setPlayNonce((n) => n + 1);
  }, []);

  const handleEnded = useCallback(() => {
    const current = previewRef.current;
    if (current?.handedOff) {
      setEndedNonce((n) => n + 1);
      return;
    }
    stopPreview();
  }, [stopPreview]);

  useEffect(() => {
    stopPreview();
  }, [year, stopPreview]);

  useEffect(() => () => {
    clearHoverTimer();
  }, [clearHoverTimer]);

  const session: AlbumSoundtrackSession | null = preview ? {
    key: preview.key,
    source: preview.source,
    externalId: preview.externalId,
    fileUrl: preview.fileUrl,
    startSeconds: preview.startSeconds,
  } : null;

  const handoff = preview?.handedOff ? { year: preview.year, month: preview.month, playing: playing && !paused } : null;
  const previewMonth = preview && !preview.handedOff ? preview.month : null;
  const isHandedOff = useCallback(() => Boolean(previewRef.current?.handedOff), []);

  return {
    session,
    paused,
    playNonce,
    endedNonce,
    handoff,
    playing,
    previewMonth,
    isHandedOff,
    stopPreview,
    handleAlbumHoverEnter,
    handleAlbumHoverLeave,
    handoffPreviewForMonth,
    togglePaused,
    ensurePlaying,
    handleEnded,
    setPlaying,
  };
}
