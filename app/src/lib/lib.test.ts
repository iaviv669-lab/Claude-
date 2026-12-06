import { describe, expect, it } from 'vitest';
import { plateBreakdown, nearestLoadable } from './plates';
import { e1rm, nRm } from './e1rm';
import { fmtWeight, parseNum, toKg } from './units';
import { warmupSets } from './warmup';
import { weekStart, fmtClock } from './time';

describe('plates', () => {
  const lb = [45, 35, 25, 10, 5, 2.5];
  it('135 on a 45 bar is one 45 a side', () => expect(plateBreakdown(135, 45, lb)).toEqual({ perSide: [45], loaded: 135, exact: true }));
  it('100 on a 45 bar is 25+2.5 a side', () => expect(plateBreakdown(100, 45, lb)?.perSide).toEqual([25, 2.5]));
  it('just the bar', () => expect(plateBreakdown(20, 20, [25, 20]) ).toEqual({ perSide: [], loaded: 20, exact: true }));
  it('below the bar is null', () => expect(plateBreakdown(10, 20, [5])).toBeNull());
  it('flags an unloadable weight', () => {
    const r = plateBreakdown(101, 45, lb)!;
    expect(r.exact).toBe(false);
    expect(r.loaded).toBe(100);
  });
  it('kg fractional plates', () => expect(plateBreakdown(62.5, 20, [25, 20, 15, 10, 5, 2.5, 1.25])?.perSide).toEqual([20, 1.25]));
  it('nearest loadable', () => expect(nearestLoadable(101, 45, lb)).toEqual({ below: 100, above: 105 }));
});

describe('e1rm', () => {
  it('single is itself', () => expect(e1rm(100, 1)).toBe(100));
  it('epley 100x10', () => expect(e1rm(100, 10)).toBeCloseTo(133.33, 1));
  it('no estimate past 12 reps', () => expect(e1rm(50, 20)).toBeNull());
  it('round trip', () => expect(nRm(e1rm(100, 5)!, 5)).toBeCloseTo(100, 6));
});

describe('units', () => {
  it('round trips lb display', () => expect(fmtWeight(toKg(135, 'lb'), 'lb')).toBe('135'));
  it('kg display trims', () => expect(fmtWeight(62.5, 'kg')).toBe('62.5'));
  it('comma decimals', () => expect(parseNum('22,5')).toBe(22.5));
  it('rejects junk', () => { expect(parseNum('abc')).toBeNull(); expect(parseNum('-3')).toBeNull(); expect(parseNum('')).toBeNull(); });
});

describe('warmups', () => {
  const scheme = [{ pct: 0.4, reps: 8 }, { pct: 0.6, reps: 5 }, { pct: 0.8, reps: 3 }];
  it('100kg working', () => expect(warmupSets(100, scheme)).toEqual([{ weightKg: 40, reps: 8 }, { weightKg: 60, reps: 5 }, { weightKg: 80, reps: 3 }]));
  it('floors to bar and drops duplicates', () => expect(warmupSets(30, scheme, 2.5, 20)).toEqual([{ weightKg: 20, reps: 8 }, { weightKg: 25, reps: 3 }]));
  it('nothing for zero', () => expect(warmupSets(0, scheme)).toEqual([]));
});

describe('time', () => {
  it('monday week start', () => expect(weekStart('2026-11-25', 1)).toBe('2026-11-23'));
  it('sunday week start', () => expect(weekStart('2026-11-25', 0)).toBe('2026-11-22'));
  it('clock', () => { expect(fmtClock(90)).toBe('1:30'); expect(fmtClock(3725)).toBe('1:02:05'); });
});

import { suggestProgression } from './progression';
describe('double progression', () => {
  const S = (w: number, r: number, rir: number | null = null) => ({ weightKg: w, reps: r, rir });
  it('weight up when all sets hit the top', () => expect(suggestProgression([S(100, 12), S(100, 12)], 8, 12, 2, 2.5)).toMatchObject({ weightKg: 102.5, reps: 8, up: true }));
  it('one more rep otherwise', () => expect(suggestProgression([S(100, 12), S(100, 10)], 8, 12, 2, 2.5)).toMatchObject({ weightKg: 100, reps: 11, up: false }));
  it('too hard (RIR below target) holds the weight', () => expect(suggestProgression([S(100, 12, 0)], 8, 12, 2, 2.5)?.up).toBe(false));
  it('nothing to go on', () => expect(suggestProgression([], 8, 12, 2, 2.5)).toBeNull());
});

import { buildIcs, nextOccurrence, fold, escapeText } from './ics';
describe('calendar reminders', () => {
  const now = new Date(2026, 10, 25, 9, 0); // Wed 25 Nov 2026
  it('next occurrence by weekday (Mon = 0)', () => {
    expect(nextOccurrence(3, 17, 30, now).toDateString()).toBe(new Date(2026, 10, 26).toDateString()); // Thu
    expect(nextOccurrence(0, 17, 30, now).toDateString()).toBe(new Date(2026, 10, 30).toDateString()); // next Mon
    expect(nextOccurrence(2, 17, 30, now).toDateString()).toBe(new Date(2026, 10, 25).toDateString()); // today
  });
  it('weekly events with an alert, valid line endings and folding', () => {
    const ics = buildIcs([{ weekday: 0, title: 'Ironrow: Upper 1', details: 'Incline Dumbbell Press, Pec Deck; and more' }, { weekday: 5, title: 'Ironrow: Legs', details: 'x'.repeat(200) }],
      { time: '17:30', minutesBefore: 15, durationMin: 60, uidPrefix: 'p1', now });
    expect(ics.startsWith('BEGIN:VCALENDAR\r\n')).toBe(true);
    expect(ics.endsWith('END:VCALENDAR\r\n')).toBe(true);
    expect(ics.match(/BEGIN:VEVENT/g)).toHaveLength(2);
    expect(ics).toContain('RRULE:FREQ=WEEKLY;BYDAY=MO');
    expect(ics).toContain('RRULE:FREQ=WEEKLY;BYDAY=SA');
    expect(ics).toContain('DTSTART:20261130T173000');
    expect(ics).toContain('TRIGGER:-PT15M');
    expect(ics).toContain('DESCRIPTION:Incline Dumbbell Press\\, Pec Deck\; and more');
    for (const l of ics.split('\r\n')) expect(new TextEncoder().encode(l).length).toBeLessThanOrEqual(75);
  });
  it('helpers', () => {
    expect(escapeText('a,b;c\nd')).toBe('a\\,b\;c\\nd');
    expect(fold('a'.repeat(80)).split('\r\n ').join('')).toBe('a'.repeat(80));
  });
});

import { renderAlarmWav } from './alarm';
describe('alarm sound file', () => {
  it('is a valid 16-bit mono WAV of one 1.5 s bar, not silent, not clipping', () => {
    const w = renderAlarmWav(22050);
    const dv = new DataView(w.buffer);
    const tag = (o: number) => String.fromCharCode(...w.subarray(o, o + 4));
    expect([tag(0), tag(8), tag(12), tag(36)]).toEqual(['RIFF', 'WAVE', 'fmt ', 'data']);
    expect(dv.getUint16(22, true)).toBe(1);
    expect(dv.getUint32(24, true)).toBe(22050);
    const n = dv.getUint32(40, true) / 2;
    expect(n).toBe(Math.round(1.5 * 22050));
    let peak = 0;
    for (let i = 0; i < n; i++) peak = Math.max(peak, Math.abs(dv.getInt16(44 + i * 2, true)));
    expect(peak).toBeGreaterThan(30000);
    expect(peak).toBeLessThanOrEqual(32767);
  });
});

import { timerShortcutUrl } from './iphoneTimer';
describe('iPhone timer shortcut', () => {
  it('builds the run-shortcut link with the rest seconds', () => {
    expect(timerShortcutUrl(150)).toBe('shortcuts://run-shortcut?name=Ironrow%20Rest&input=text&text=150');
    expect(timerShortcutUrl(89.6)).toBe('shortcuts://run-shortcut?name=Ironrow%20Rest&input=text&text=90');
  });
});
