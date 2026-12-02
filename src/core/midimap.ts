import type { Instrument } from './music.ts';

export type NoteMap = Record<number, Instrument>;

/** General MIDI plus the extra zone numbers common on Roland and Alesis modules. */
const DEFAULTS: Partial<Record<Instrument, number[]>> = {
  kick: [35, 36],
  snare: [37, 38, 40],
  hihat: [22, 42],
  openhat: [26, 46],
  pedal: [44],
  tom1: [48, 50],
  tom2: [45, 47],
  floor: [41, 43, 58],
  crash: [49, 52, 55, 57],
  ride: [51, 53, 59],
};

export function defaultNoteMap(): NoteMap {
  const map: NoteMap = {};
  for (const [inst, notes] of Object.entries(DEFAULTS) as [Instrument, number[]][]) {
    for (const n of notes) map[n] = inst;
  }
  return map;
}

export interface NoteOn {
  note: number;
  velocity: number;
}

/** Extract a note-on from a raw MIDI message, on any channel. */
export function parseNoteOn(data: ArrayLike<number> | null | undefined): NoteOn | null {
  if (!data || data.length < 3) return null;
  const [status, note, velocity] = [data[0]!, data[1]!, data[2]!];
  if ((status & 0xf0) !== 0x90 || velocity === 0) return null;
  return { note, velocity };
}
