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
function setAudioSession(type: 'transient' | 'auto') {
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

/** Ring until `stop()` is called or `maxSec` passes. Returns stop(). */
export function startAlarm(opts: { loud?: boolean; maxSec?: number; onAutoStop?: () => void } = {}): () => void {
  const c = audioContext();
  const vibrate = () => { try { navigator.vibrate?.([400, 200, 400]); } catch { /* not on iPhone */ } };
  vibrate();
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
  const tick = setInterval(() => { schedule(); vibrate(); }, BAR * 1000);
  let stopped = false;
  const stop = () => {
    if (stopped) return;
    stopped = true;
    clearInterval(tick);
    clearTimeout(auto);
    try { master.gain.cancelScheduledValues(c.currentTime); master.gain.setTargetAtTime(0, c.currentTime, 0.03); } catch { /* ignore */ }
    setTimeout(() => { try { master.disconnect(); } catch { /* ignore */ } setAudioSession('auto'); }, 200);
  };
  const auto = setTimeout(() => { stop(); opts.onAutoStop?.(); }, (opts.maxSec ?? 60) * 1000);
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
