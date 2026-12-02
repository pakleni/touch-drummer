/** Ticks per quarter note. 12 divides evenly into sixteenths (3) and triplets (4). */
export const PPQ = 12;
export const BEATS_PER_BAR = 4;
export const BAR = PPQ * BEATS_PER_BAR;

export const INSTRUMENTS = ['crash', 'ride', 'openhat', 'hihat', 'tom1', 'tom2', 'snare', 'floor', 'kick', 'pedal'] as const;
export type Instrument = (typeof INSTRUMENTS)[number];

export const INSTRUMENT_NAMES: Record<Instrument, string> = {
  crash: 'Crash',
  ride: 'Ride',
  openhat: 'Open hi-hat',
  hihat: 'Hi-hat',
  tom1: 'High tom',
  tom2: 'Mid tom',
  snare: 'Snare',
  floor: 'Floor tom',
  kick: 'Kick',
  pedal: 'Hi-hat foot',
};

export type Dynamic = 'ghost' | 'normal' | 'accent';

export interface Note {
  /** Ticks from the start of the bar. */
  tick: number;
  inst: Instrument;
  dyn: Dynamic;
  /** Curriculum elements this stroke practises. Filled in by `tagBar`. */
  els: string[];
  /** Number of grace notes played just before it: 1 is a flam, 2 a drag. */
  grace?: 1 | 2;
}

export interface Bar {
  notes: Note[];
  /** Tick where a fill starts, if the bar contains one. */
  fillFrom?: number;
  /** Where the bar came from, for variety and debugging. */
  source?: string;
}

/** One or two bars played as a unit. A fill is followed by the bar that resolves it. */
export type Phrase = Bar[];

export const tickToMs = (tick: number, bpm: number): number => (tick / PPQ) * (60000 / bpm);
export const barMs = (bpm: number): number => tickToMs(BAR, bpm);

export const FEET: Instrument[] = ['kick', 'pedal'];
export const TOMS: Instrument[] = ['tom1', 'tom2', 'floor'];

export function sortNotes(notes: Note[]): Note[] {
  return notes.sort((a, b) => a.tick - b.tick || INSTRUMENTS.indexOf(a.inst) - INSTRUMENTS.indexOf(b.inst));
}
