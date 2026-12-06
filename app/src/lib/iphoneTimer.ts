// "iPhone timer" rest mode: hand the rest time to a Shortcut that starts the real Clock timer,
// which rings like an alarm even with the phone locked. Must be called straight from a tap.
export const SHORTCUT_NAME = 'Ironrow Rest';

export function timerShortcutUrl(seconds: number, name = SHORTCUT_NAME): string {
  return `shortcuts://run-shortcut?name=${encodeURIComponent(name)}&input=text&text=${Math.max(1, Math.round(seconds))}`;
}

export function runTimerShortcut(seconds: number) {
  const url = timerShortcutUrl(seconds);
  const hook = (window as unknown as { __ironrowOpenUrl?: (u: string) => void }).__ironrowOpenUrl; // tests only
  if (hook) hook(url); else window.location.href = url;
}
