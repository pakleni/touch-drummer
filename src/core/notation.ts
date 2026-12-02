import { BAR, BEATS_PER_BAR, type Note, PPQ } from './music.ts';

/** One written symbol: a chord, or a rest when it holds no notes. */
export interface Symbol {
  tick: number;
  /** Length in ticks. */
  length: number;
  duration: 'w' | 'q' | '8' | '16';
  dotted: boolean;
  notes: Note[];
}

export interface BeatGroup {
  triplet: boolean;
  symbols: Symbol[];
}

const WRITTEN: Record<number, [Symbol['duration'], boolean]> = {
  12: ['q', false],
  9: ['8', true],
  6: ['8', false],
  3: ['16', false],
};
const TRIPLET_WRITTEN: Record<number, Symbol['duration']> = { 12: 'q', 8: 'q', 4: '8' };

/** Spell one bar as beats of notes and rests. */
export function spellBar(notes: Note[], bar: number): BeatGroup[] {
  const inBar = notes.filter((n) => Math.floor(n.tick / BAR) === bar);
  if (!inBar.length) {
    return [{ triplet: false, symbols: [{ tick: bar * BAR, length: BAR, duration: 'w', dotted: false, notes: [] }] }];
  }
  return Array.from({ length: BEATS_PER_BAR }, (_, beat) => spellBeat(inBar, bar * BAR + beat * PPQ));
}

export function spellBeat(notes: Note[], start: number): BeatGroup {
  const inBeat = notes.filter((n) => n.tick >= start && n.tick < start + PPQ);
  const onsets = [...new Set(inBeat.map((n) => n.tick - start))].sort((a, b) => a - b);
  const triplet = onsets.some((o) => o === 4 || o === 8);
  const edges = onsets[0] === 0 ? onsets : [0, ...onsets];
  const symbols = edges.map((from, i): Symbol => {
    const length = (edges[i + 1] ?? PPQ) - from;
    const written = triplet ? ([TRIPLET_WRITTEN[length], false] as const) : WRITTEN[length];
    if (!written?.[0]) throw new Error(`cannot write a note ${length} ticks long`);
    return {
      tick: start + from,
      length,
      duration: written[0],
      dotted: written[1],
      notes: inBeat.filter((n) => n.tick === start + from),
    };
  });
  return { triplet, symbols };
}
