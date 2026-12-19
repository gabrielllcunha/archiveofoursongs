type PulseListener = (pulse: number) => void;

const listeners = new Set<PulseListener>();
const sources = new WeakMap<HTMLAudioElement, MediaElementAudioSourceNode>();
const ownedUrls = new WeakMap<HTMLAudioElement, string>();

let audioCtx: AudioContext | null = null;
let analyser: AnalyserNode | null = null;
let frequencyData: ReturnType<typeof createFrequencyData> | null = null;
let analyserConnected = false;
let activeAudio: HTMLAudioElement | null = null;
let rafId = 0;
let pulse = 0;

function emit(next: number) {
  pulse = next;
  listeners.forEach((listener) => listener(pulse));
}

function isSafeMediaUrl(url: string) {
  if (!url) return false;
  if (url.startsWith("blob:") || url.startsWith("data:")) return true;
  try {
    return new URL(url, window.location.href).origin === window.location.origin;
  } catch {
    return false;
  }
}

function createFrequencyData(size: number) {
  return new Uint8Array(new ArrayBuffer(size));
}

function ensureGraph() {
  if (audioCtx && analyser && frequencyData) return true;
  const Ctx = window.AudioContext || (window as typeof window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctx) return false;
  audioCtx = audioCtx ?? new Ctx();
  analyser = audioCtx.createAnalyser();
  analyser.fftSize = 256;
  analyser.smoothingTimeConstant = 0.72;
  frequencyData = createFrequencyData(analyser.frequencyBinCount);
  return true;
}

function tick() {
  rafId = 0;
  if (!analyser || !frequencyData || !activeAudio || activeAudio.paused || activeAudio.ended) {
    if (pulse !== 0) emit(0);
    return;
  }
  analyser.getByteFrequencyData(frequencyData);
  let bass = 0;
  const bassBins = Math.min(12, frequencyData.length);
  for (let i = 1; i < bassBins; i += 1) bass += frequencyData[i];
  const raw = Math.min(1, (bass / ((bassBins - 1) * 140)) ** 0.86);
  const next = raw > pulse ? pulse * 0.2 + raw * 0.8 : pulse * 0.72 + raw * 0.28;
  emit(next);
  rafId = window.requestAnimationFrame(tick);
}

function startLoop() {
  if (rafId) return;
  rafId = window.requestAnimationFrame(tick);
}

export function getSoundtrackPulse() {
  return pulse;
}

export function subscribeSoundtrackPulse(listener: PulseListener) {
  listeners.add(listener);
  listener(pulse);
  return () => {
    listeners.delete(listener);
  };
}

export async function prepareAnalysableAudioUrl(url: string): Promise<{ url: string; owned: boolean }> {
  if (isSafeMediaUrl(url)) return { url, owned: false };
  try {
    const res = await fetch(url, { mode: "cors", credentials: "omit" });
    if (!res.ok) return { url, owned: false };
    const blob = await res.blob();
    if (!blob.size) return { url, owned: false };
    return { url: URL.createObjectURL(blob), owned: true };
  } catch {
    return { url, owned: false };
  }
}

export function releaseAnalysableAudioUrl(audio: HTMLAudioElement) {
  const owned = ownedUrls.get(audio);
  if (!owned) return;
  URL.revokeObjectURL(owned);
  ownedUrls.delete(audio);
}

export function rememberOwnedAudioUrl(audio: HTMLAudioElement, url: string, owned: boolean) {
  releaseAnalysableAudioUrl(audio);
  if (owned) ownedUrls.set(audio, url);
}

export function attachSoundtrackAnalyser(audio: HTMLAudioElement) {
  const src = audio.currentSrc || audio.src;
  if (!isSafeMediaUrl(src) || !ensureGraph() || !audioCtx || !analyser) {
    if (activeAudio === audio) activeAudio = null;
    emit(0);
    return;
  }
  try {
    let source = sources.get(audio);
    if (!source) {
      source = audioCtx.createMediaElementSource(audio);
      sources.set(audio, source);
      source.connect(analyser);
      if (!analyserConnected) {
        analyser.connect(audioCtx.destination);
        analyserConnected = true;
      }
    }
    activeAudio = audio;
    void audioCtx.resume().catch(() => undefined);
    startLoop();
  } catch {
    if (activeAudio === audio) activeAudio = null;
    emit(0);
  }
}

export function detachSoundtrackAnalyser(audio?: HTMLAudioElement | null) {
  if (audio && activeAudio && activeAudio !== audio) return;
  activeAudio = null;
  if (rafId) {
    window.cancelAnimationFrame(rafId);
    rafId = 0;
  }
  emit(0);
}
