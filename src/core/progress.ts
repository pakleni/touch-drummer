import { ELEMENTS, INITIAL_ELEMENTS } from './elements.ts';
import type { Tally } from './scoring.ts';

/** An element counts as mastered at this accuracy. */
export const MASTERY = 0.8;
/** ...and only with at least this many strokes behind it. */
export const MIN_STROKES = 12;
const RECENT_LESSONS = 10;
export const HISTORY_LIMIT = 300;
export const MIN_BPM = 30;
export const MAX_BPM = 240;

/** What one lesson contributed to one element. */
export interface Slice {
  n: number;
  ok: number;
  off: number;
  m: number;
}

export interface TempoStat {
  /** The latest lessons, oldest first. */
  recent: Slice[];
  n: number;
  ok: number;
}

export interface LessonRecord {
  at: number;
  bpm: number;
  bars: number;
  attempts: number;
  failed: number;
  accuracy: number;
  seconds: number;
  elements: Record<string, { n: number; ok: number }>;
}

export interface Progress {
  /** Set by the player; nothing changes it automatically. */
  tempo: number;
  /** Accuracy per element and per tempo. Never thrown away when the tempo changes. */
  elements: Record<string, Record<string, TempoStat>>;
  /** Elements unlocked or locked by hand. */
  overrides: Record<string, 'unlocked' | 'locked'>;
  /** The fastest tempo each element has been earned at. It stays open there and at every slower tempo. */
  opened: Record<string, number>;
  history: LessonRecord[];
  /** Seconds played on one date, for the daily goal. */
  daily: { date: string; seconds: number };
}

export const newProgress = (): Progress => ({
  tempo: 60,
  elements: {},
  overrides: {},
  opened: {},
  history: [],
  daily: { date: '', seconds: 0 },
});

export type ElementState = 'locked' | 'unlocked' | 'mastered';

export interface ElementInfo {
  id: string;
  state: ElementState;
  /** Opened or closed by hand rather than earned. */
  manual: boolean;
  /** Accuracy over the latest lessons at this tempo, or null if there are none. */
  accuracy: number | null;
  lessons: number;
  /** Strokes of it over those lessons. */
  strokes: number;
  /** The tempo it was mastered at: this one, or a faster one. Null if not mastered. */
  masteredAt: number | null;
}

export function accuracyOf(p: Progress, id: string, bpm: number, lessons: number): { accuracy: number | null; lessons: number; strokes: number } {
  const slices = p.elements[id]?.[bpm]?.recent.slice(-lessons) ?? [];
  const n = slices.reduce((s, x) => s + x.n, 0);
  const ok = slices.reduce((s, x) => s + x.ok, 0);
  return { accuracy: n ? ok / n : null, lessons: slices.length, strokes: n };
}

export function isMastered(p: Progress, id: string, bpm: number, lessons: number): boolean {
  const a = accuracyOf(p, id, bpm, lessons);
  return a.lessons >= lessons && a.strokes >= MIN_STROKES && (a.accuracy ?? 0) >= MASTERY;
}

/** The slowest tempo at or above `bpm` where the element is mastered: mastering it faster counts slower too. */
export function masteredAt(p: Progress, id: string, bpm: number, lessons: number): number | null {
  const tempos = Object.keys(p.elements[id] ?? {}).map(Number).filter((t) => t >= bpm).sort((a, b) => a - b);
  return tempos.find((t) => isMastered(p, id, t, lessons)) ?? null;
}

/**
 * Where every element stands at a tempo. The first three are always open. Each later one
 * opens when everything before it is mastered at this tempo or a faster one, and once earned
 * it stays open even if an earlier one slips. Raising the tempo closes the later ones again
 * until they are earned there. Nothing is forgotten.
 */
export function elementStates(p: Progress, bpm: number, lessons: number): ElementInfo[] {
  let earned = true;
  return ELEMENTS.map((e, i) => {
    const override = p.overrides[e.id];
    const natural = i < INITIAL_ELEMENTS || earned || (p.opened?.[e.id] ?? 0) >= bpm;
    const at = masteredAt(p, e.id, bpm, lessons);
    const mastered = at !== null;
    const open = override === 'locked' ? false : override === 'unlocked' ? true : natural;
    // A hand-locked element is skipped, so it doesn't hold up the ones after it.
    if (!(mastered || override === 'locked')) earned = false;
    const a = accuracyOf(p, e.id, bpm, lessons);
    return {
      id: e.id,
      state: !open ? 'locked' : mastered ? 'mastered' : 'unlocked',
      // Once an element opens on its own merit the override has been earned.
      manual: override === 'locked' || (override === 'unlocked' && !natural),
      accuracy: a.accuracy,
      lessons: a.lessons,
      strokes: a.strokes,
      masteredAt: at,
    };
  });
}

export const openElements = (states: ElementInfo[]): string[] => states.filter((s) => s.state !== 'locked').map((s) => s.id);

/**
 * The skill lessons are built around: the weakest one that is open but not mastered. A skill
 * with too few strokes to judge counts as weakest, so a newly opened one comes first; once it is
 * mastered, an older one that has slipped takes over. Null when everything open is mastered.
 */
export function focusOf(states: ElementInfo[]): string | null {
  const rank = (s: ElementInfo) => (s.strokes < MIN_STROKES || s.accuracy === null ? -1 : s.accuracy);
  let best: ElementInfo | null = null;
  for (const s of states) {
    if (s.state !== 'unlocked') continue;
    if (!best || rank(s) < rank(best)) best = s;
  }
  return best?.id ?? null;
}

/** Remember which elements have been earned at this tempo, so they stay open. */
export function keepOpened(p: Progress, bpm: number, lessons: number): Progress {
  const opened = { ...p.opened };
  let changed = false;
  elementStates(p, bpm, lessons).forEach((s, i) => {
    if (i < INITIAL_ELEMENTS || s.state === 'locked' || s.manual || (opened[s.id] ?? 0) >= bpm) return;
    opened[s.id] = bpm;
    changed = true;
  });
  return changed ? { ...p, opened } : p;
}

/** How often each open element should come up: weak and untried ones most. */
export function elementWeights(states: ElementInfo[]): Record<string, number> {
  const out: Record<string, number> = {};
  const frontier = states.findLast((s) => s.state === 'unlocked')?.id;
  for (const s of states) {
    if (s.state === 'locked') continue;
    const base = s.accuracy === null ? 3.5 : 0.4 + 4 * (1 - s.accuracy);
    out[s.id] = base + (s.id === frontier ? 1 : 0);
  }
  return out;
}

/** Click through the states of an element: locked by hand, open by hand, or back to automatic. */
export function toggleOverride(p: Progress, id: string, info: ElementInfo): Progress {
  const overrides = { ...p.overrides };
  const current = overrides[id];
  if (current) delete overrides[id];
  else overrides[id] = info.state === 'locked' ? 'unlocked' : 'locked';
  return { ...p, overrides };
}

export function applyLesson(p: Progress, bpm: number, tallies: Record<string, Tally>, record: LessonRecord): Progress {
  const elements = { ...p.elements };
  for (const [id, t] of Object.entries(tallies)) {
    const byTempo = { ...(elements[id] ?? {}) };
    const old = byTempo[bpm] ?? { recent: [], n: 0, ok: 0 };
    byTempo[bpm] = {
      recent: [...old.recent, { n: t.n, ok: t.ok, off: t.off, m: t.m }].slice(-RECENT_LESSONS),
      n: old.n + t.n,
      ok: old.ok + t.ok,
    };
    elements[id] = byTempo;
  }
  return { ...p, elements, history: [...p.history, record].slice(-HISTORY_LIMIT) };
}

export const todayKey = (at = Date.now()): string => {
  const d = new Date(at);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};

export function addPlayTime(p: Progress, seconds: number, at = Date.now()): Progress {
  const date = todayKey(at);
  const base = p.daily.date === date ? p.daily.seconds : 0;
  return { ...p, daily: { date, seconds: base + seconds } };
}

export const secondsToday = (p: Progress, at = Date.now()): number => (p.daily.date === todayKey(at) ? p.daily.seconds : 0);

/** Tempos with any data, lowest first. */
export function playedTempos(p: Progress): number[] {
  const set = new Set<number>();
  for (const byTempo of Object.values(p.elements)) for (const t of Object.keys(byTempo)) set.add(Number(t));
  return [...set].sort((a, b) => a - b);
}
