import { useEffect, useRef } from "react";
import { ExternalSoundtrackPlayer } from "../ModalExtraContent/ExternalSoundtrackPlayer";
import type { SoundtrackSource } from "@/utils/soundtrackSource";
import { attachSoundtrackAnalyser, detachSoundtrackAnalyser, prepareAnalysableAudioUrl, rememberOwnedAudioUrl, releaseAnalysableAudioUrl } from "@/utils/soundtrackPulse";
import styles from "./styles.module.scss";

export type AlbumSoundtrackSession = {
  key: string;
  source: SoundtrackSource;
  externalId: string | null;
  fileUrl: string | null;
  startSeconds: number;
};

interface AlbumSoundtrackHostProps {
  session: AlbumSoundtrackSession | null;
  paused: boolean;
  playNonce: number;
  onPlayingChange: (playing: boolean) => void;
  onEnded: () => void;
}

export function AlbumSoundtrackHost({ session, paused, playNonce, onPlayingChange, onEnded }: AlbumSoundtrackHostProps) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const pausedRef = useRef(paused);
  const onPlayingChangeRef = useRef(onPlayingChange);
  const onEndedRef = useRef(onEnded);
  pausedRef.current = paused;
  onPlayingChangeRef.current = onPlayingChange;
  onEndedRef.current = onEnded;
  const fileActive = Boolean(session?.source === "file" && session.fileUrl);
  const externalSource = session?.source === "youtube" || session?.source === "spotify" ? session.source : null;
  const handleExternalPlayingChange = (playing: boolean) => {
    if (!externalSource) return;
    onPlayingChangeRef.current(playing);
  };

  useEffect(() => {
    const el = audioRef.current;
    if (!el || !fileActive || !session?.fileUrl) {
      if (el) {
        el.pause();
        el.removeAttribute("src");
        el.load();
        detachSoundtrackAnalyser(el);
        releaseAnalysableAudioUrl(el);
      }
      if (!externalSource) onPlayingChangeRef.current(false);
      return;
    }

    const startSec = Math.max(0, session.startSeconds);
    let stopped = false;

    const beginPlayback = () => {
      if (stopped) return;
      if (startSec > 0 && Number.isFinite(el.duration) && el.duration > 0) {
        el.currentTime = Math.min(startSec, Math.max(0, el.duration - 0.05));
      } else if (startSec > 0) {
        el.currentTime = startSec;
      }
      if (pausedRef.current) {
        el.pause();
        return;
      }
      attachSoundtrackAnalyser(el);
      void el.play().catch(() => {
        if (stopped) return;
        el.addEventListener("canplay", () => {
          if (!stopped && !pausedRef.current) void el.play().catch(() => undefined);
        }, { once: true });
      });
    };

    const onEndedEvent = () => {
      onPlayingChangeRef.current(false);
      onEndedRef.current();
    };
    const syncPlaying = () => onPlayingChangeRef.current(!el.paused && !el.ended);
    const onPlaying = () => {
      syncPlaying();
      attachSoundtrackAnalyser(el);
    };
    const onPause = () => {
      syncPlaying();
      detachSoundtrackAnalyser(el);
    };

    el.loop = false;
    el.addEventListener("ended", onEndedEvent);
    el.addEventListener("playing", onPlaying);
    el.addEventListener("pause", onPause);
    el.addEventListener("ended", syncPlaying);

    void prepareAnalysableAudioUrl(session.fileUrl).then((prepared) => {
      if (stopped) {
        if (prepared.owned) URL.revokeObjectURL(prepared.url);
        return;
      }
      rememberOwnedAudioUrl(el, prepared.url, prepared.owned);
      el.src = prepared.url;
      el.load();
      if (el.readyState >= HTMLMediaElement.HAVE_METADATA) beginPlayback();
      else el.addEventListener("loadedmetadata", beginPlayback, { once: true });
    });

    return () => {
      stopped = true;
      el.removeEventListener("ended", onEndedEvent);
      el.removeEventListener("loadedmetadata", beginPlayback);
      el.removeEventListener("playing", onPlaying);
      el.removeEventListener("pause", onPause);
      el.removeEventListener("ended", syncPlaying);
      el.pause();
      detachSoundtrackAnalyser(el);
      releaseAnalysableAudioUrl(el);
      onPlayingChangeRef.current(false);
    };
  }, [fileActive, session?.fileUrl, session?.startSeconds, session?.key, externalSource]);

  useEffect(() => {
    const el = audioRef.current;
    if (!el || !fileActive) return;
    if (paused) {
      el.pause();
      return;
    }
    attachSoundtrackAnalyser(el);
    void el.play().catch(() => undefined);
  }, [paused, fileActive]);

  useEffect(() => {
    const el = audioRef.current;
    if (!el || !fileActive || pausedRef.current) return;
    void el.play().catch(() => undefined);
  }, [playNonce, fileActive]);

  return (
    <>
      <audio ref={audioRef} className={styles.hiddenAudio} playsInline preload="auto" />
      <ExternalSoundtrackPlayer
        source={externalSource}
        externalId={session?.externalId ?? null}
        active={Boolean(externalSource && session?.externalId)}
        startSeconds={session?.startSeconds ?? 0}
        paused={paused}
        playNonce={playNonce}
        onPlayingChange={handleExternalPlayingChange}
        onEnded={onEnded}
      />
    </>
  );
}
