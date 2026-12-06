// Rest alarm sound. iPhones only let a web app play sound after the audio engine has been started
// by a tap, so we "unlock" it on every tap (cheap) and the alarm can then ring when rest ends.
// The ringtone is our own: a bright four-note bell arpeggio, repeated until stopped.

type Ctx = AudioContext;
let ctx: Ctx | null = null;
let installed = false;

function audioContext(): Ctx | null {
  try {
    const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AC) return null;
    ctx ??= new AC();
    return ctx;
  } catch { return null; }
}

/** Start/resume the audio engine. Must run inside a tap to work on iPhone. */
export function unlockAudio() {
  primeMedia();
  const c = audioContext();
  if (!c) return;
  if (c.state !== 'running') c.resume().catch(() => {});
  try { // a silent one-sample sound completes the unlock on older iOS
    const src = c.createBufferSource();
    src.buffer = c.createBuffer(1, 1, 22050);
    src.connect(c.destination);
    src.start(0);
  } catch { /* ignore */ }
}

/** Listen for any tap anywhere and keep the audio engine unlocked. Call once at app start. */
export function installAudioUnlock() {
  if (installed) return;
  installed = true;
  const h = () => unlockAudio();
  for (const ev of ['touchend', 'pointerup', 'click', 'keydown']) document.addEventListener(ev, h, { capture: true, passive: true });
  document.addEventListener('visibilitychange', () => { if (!document.hidden && ctx && ctx.state !== 'running') ctx.resume().catch(() => {}); });
}

/** iOS 17+: let the alarm play like a short alert over (ducking) music, rather than as quiet ambient sound. */
function setAudioSession(type: 'transient' | 'ambient' | 'auto') {
  const s = (navigator as Navigator & { audioSession?: { type: string } }).audioSession;
  if (s) { try { s.type = type; } catch { /* ignore */ } }
}

/** One bell-like note: a sine with a soft octave overtone and a quick attack, long decay. */
function bell(c: Ctx, out: AudioNode, at: number, freq: number, vol: number, len = 0.55) {
  for (const [mult, share] of [[1, 1], [2, 0.35], [3.01, 0.12]] as const) {
    const o = c.createOscillator(), g = c.createGain();
    o.type = 'sine';
    o.frequency.value = freq * mult;
    g.gain.setValueAtTime(0.0001, at);
    g.gain.exponentialRampToValueAtTime(vol * share, at + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, at + len);
    o.connect(g); g.connect(out);
    o.start(at); o.stop(at + len + 0.05);
  }
}

const PATTERN = [1046.5, 1318.5, 1568, 2093]; // C6 E6 G6 C7, rising
const BAR = 1.5; // seconds per repeat

// ---------- media-element alarm (plays even with the silent switch on) ----------

/** Render one bar of the ringtone to a 16-bit mono WAV (our own synthesis, ~66 KB). */
export function renderAlarmWav(sampleRate = 22050): Uint8Array {
  const n = Math.round(BAR * sampleRate);
  const buf = new Float32Array(n);
  const notes: [number, number, number][] = [];
  PATTERN.forEach((f, i) => notes.push([i * 0.13, f, 0.6]));
  PATTERN.slice(0, 3).reverse().forEach((f, i) => notes.push([0.62 + i * 0.13, f, 0.45]));
  for (const [start, freq, vol] of notes) {
    const s0 = Math.round(start * sampleRate);
    const len = Math.round(0.55 * sampleRate);
    for (let k = 0; k < len && s0 + k < n; k++) {
      const t = k / sampleRate;
      const env = Math.min(1, t / 0.012) * Math.exp(-t * 7);
      buf[s0 + k] += vol * env * (Math.sin(2 * Math.PI * freq * t) + 0.35 * Math.sin(4 * Math.PI * freq * t) + 0.12 * Math.sin(2 * Math.PI * 3.01 * freq * t));
    }
  }
  let peak = 0;
  for (const v of buf) peak = Math.max(peak, Math.abs(v));
  const scale = peak ? 0.95 / peak : 1;
  const out = new Uint8Array(44 + n * 2);
  const dv = new DataView(out.buffer);
  const str = (o: number, t: string) => { for (let i = 0; i < t.length; i++) out[o + i] = t.charCodeAt(i); };
  str(0, 'RIFF'); dv.setUint32(4, 36 + n * 2, true); str(8, 'WAVE'); str(12, 'fmt ');
  dv.setUint32(16, 16, true); dv.setUint16(20, 1, true); dv.setUint16(22, 1, true);
  dv.setUint32(24, sampleRate, true); dv.setUint32(28, sampleRate * 2, true); dv.setUint16(32, 2, true); dv.setUint16(34, 16, true);
  str(36, 'data'); dv.setUint32(40, n * 2, true);
  for (let i = 0; i < n; i++) dv.setInt16(44 + i * 2, Math.max(-32767, Math.min(32767, Math.round(buf[i] * scale * 32767))), true);
  return out;
}

let media: HTMLAudioElement | null = null;
let mediaReady = false;
let alarmUrl = '', silentUrl = '';

/** A tenth of a second of silence (played once, inside a tap, to unlock the media player). */
function silentWav(): Uint8Array {
  const n = 800, out = new Uint8Array(44 + n * 2);
  out.set(renderAlarmWav(8000).subarray(0, 44));
  const dv = new DataView(out.buffer);
  dv.setUint32(4, 36 + n * 2, true); dv.setUint32(24, 8000, true); dv.setUint32(28, 16000, true); dv.setUint32(40, n * 2, true);
  return out;
}

function mediaElement(): HTMLAudioElement | null {
  if (media) return media;
  try {
    alarmUrl = URL.createObjectURL(new Blob([renderAlarmWav()], { type: 'audio/wav' }));
    silentUrl = URL.createObjectURL(new Blob([silentWav()], { type: 'audio/wav' }));
    media = new Audio();
    media.preload = 'auto';
    media.setAttribute('playsinline', '');
    return media;
  } catch { return null; }
}

/** Once, inside a tap: play a moment of silence so iOS lets this player start by itself later.
 *  Marked as ambient audio so it mixes with (doesn't stop) music that's playing. */
function primeMedia() {
  const el = mediaElement();
  if (!el || mediaReady) return;
  setAudioSession('ambient');
  el.loop = false;
  el.src = silentUrl;
  el.play().then(() => { mediaReady = true; }).catch(() => {}).finally(() => setTimeout(() => setAudioSession('auto'), 300));
}

/** Ring until `stop()` is called or `maxSec` passes. Returns stop(). */
export function startAlarm(opts: { loud?: boolean; maxSec?: number; onAutoStop?: () => void } = {}): () => void {
  const vibrate = () => { try { navigator.vibrate?.([400, 200, 400]); } catch { /* not on iPhone */ } };
  vibrate();
  // Preferred: the media player (not muted by the silent switch). Falls back to Web Audio if it refuses.
  const el = mediaElement();
  if (el) {
    setAudioSession('transient');
    el.src = alarmUrl;
    el.loop = true;
    el.volume = opts.loud ? 1 : 0.8; // ignored on iPhone (the phone's volume applies)
    let stopped = false;
    let fallbackStop: (() => void) | null = null;
    const buzz = setInterval(vibrate, BAR * 1000);
    const stop = () => {
      if (stopped) return;
      stopped = true;
      clearInterval(buzz); clearTimeout(auto);
      el.pause(); el.currentTime = 0;
      fallbackStop?.();
      setAudioSession('auto');
    };
    const auto = setTimeout(() => { stop(); opts.onAutoStop?.(); }, (opts.maxSec ?? 60) * 1000);
    el.play().catch(() => { if (!stopped) fallbackStop = webAudioAlarm(opts); });
    return stop;
  }
  return webAudioAlarm(opts);
}

/** Web Audio version (respects the silent switch on iPhone); used when the media player can't play. */
function webAudioAlarm(opts: { loud?: boolean }): () => void {
  const c = audioContext();
  if (!c) return () => {};
  if (c.state !== 'running') c.resume().catch(() => {});
  setAudioSession('transient');
  const out = c.createDynamicsCompressor();
  const master = c.createGain();
  master.gain.value = opts.loud ? 1 : 0.7;
  out.connect(master); master.connect(c.destination);
  let next = c.currentTime + 0.05;
  const schedule = () => {
    while (next < c.currentTime + 2 * BAR) {
      PATTERN.forEach((f, i) => bell(c, out, next + i * 0.13, f, 0.6));
      PATTERN.slice(0, 3).reverse().forEach((f, i) => bell(c, out, next + 0.62 + i * 0.13, f, 0.45));
      next += BAR;
    }
  };
  schedule();
  const tick = setInterval(schedule, BAR * 1000);
  let stopped = false;
  const stop = () => {
    if (stopped) return;
    stopped = true;
    clearInterval(tick);
    clearTimeout(auto);
    try { master.gain.cancelScheduledValues(c.currentTime); master.gain.setTargetAtTime(0, c.currentTime, 0.03); } catch { /* ignore */ }
    setTimeout(() => { try { master.disconnect(); } catch { /* ignore */ } setAudioSession('auto'); }, 200);
  };
  const auto = setTimeout(stop, 120_000); // safety net; the caller stops it sooner
  return stop;
}

/** A single short chime (for people who prefer it to the alarm). */
export function chimeOnce() {
  const c = audioContext();
  if (!c) return;
  if (c.state !== 'running') c.resume().catch(() => {});
  try { navigator.vibrate?.([200, 100, 200]); } catch { /* ignore */ }
  PATTERN.forEach((f, i) => bell(c, c.destination, c.currentTime + 0.05 + i * 0.13, f, 0.5));
}
