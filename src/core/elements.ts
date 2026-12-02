import { type Bar, FEET, type Instrument, PPQ, TOMS } from './music.ts';

export interface Element {
  id: string;
  name: string;
  hint: string;
}

/** The curriculum, in unlock order. The first three are open from the start. */
export const ELEMENTS: Element[] = [
  { id: 'hat8', name: 'Hi-hat 8ths', hint: 'Closed hi-hat on every eighth note.' },
  { id: 'kick13', name: 'Kick on 1 & 3', hint: 'Kick on the beat.' },
  { id: 'snare24', name: 'Snare on 2 & 4', hint: 'The backbeat.' },
  { id: 'kick-and', name: 'Kick on the "&"', hint: 'Kick between the beats.' },
  { id: 'crash1', name: 'Crash on 1', hint: 'Crash together with the kick on beat 1.' },
  { id: 'snare-and', name: 'Snare on the "&"', hint: 'Snare between the beats.' },
  { id: 'hat16', name: 'Hi-hat 16ths', hint: 'Four hi-hat notes per beat.' },
  { id: 'kick-ea', name: 'Kick on "e" / "a"', hint: 'Kick on the sixteenths between the beats.' },
  { id: 'snare16', name: 'Snare 16th runs', hint: 'Fast snare notes, four to a beat.' },
  { id: 'toms', name: 'Toms', hint: 'Move around the toms.' },
  { id: 'fill', name: 'Fills resolving to crash', hint: 'Fill, then land crash and kick on 1.' },
  { id: 'open', name: 'Open hi-hat', hint: 'Let the hi-hat ring.' },
  { id: 'ride', name: 'Ride / bell', hint: 'Keep time on the ride.' },
  { id: 'ghost', name: 'Ghost notes', hint: 'Very quiet snare notes.' },
  { id: 'accent', name: 'Accents', hint: 'Louder notes among softer ones.' },
  { id: 'pedal', name: 'Hi-hat foot', hint: 'Play the hi-hat pedal.' },
  { id: 'dkick', name: 'Double kick', hint: 'Two quick kicks in a row.' },
  { id: 'trip', name: 'Triplets / shuffle', hint: 'Three notes per beat.' },
  { id: 'flam', name: 'Flams / drags', hint: 'Grace notes before the main stroke.' },
  { id: 'linear', name: 'Linear', hint: 'Never two limbs at the same moment.' },
  { id: 'dbass', name: 'Double bass', hint: 'Runs of fast kicks.' },
];

export const ELEMENT_IDS = ELEMENTS.map((e) => e.id);
export const INITIAL_ELEMENTS = 3;
export const elementById = (id: string): Element | undefined => ELEMENTS.find((e) => e.id === id);

/** Runs of notes that are each a sixteenth after the last. */
function chains(ticks: number[]): number[][] {
  const sorted = [...new Set(ticks)].sort((a, b) => a - b);
  const out: number[][] = [];
  let run: number[] = [];
  for (const t of sorted) {
    if (run.length && t - run[run.length - 1]! === 3) run.push(t);
    else {
      if (run.length) out.push(run);
      run = [t];
    }
  }
  if (run.length) out.push(run);
  return out;
}

/**
 * Work out which elements each stroke practises, from what is written. Curated and
 * generated bars are tagged the same way, so the rest of the app can trust the tags.
 * Pass `resolve` for the bar that follows a fill, whose crash belongs to the fill.
 */
export function tagBar(bar: Bar, { resolve = false } = {}): void {
  const fillAt = bar.fillFrom ?? Infinity;
  const groove = bar.notes.filter((n) => n.tick < fillAt);
  const p = (tick: number) => tick % PPQ;
  const triplet = groove.some((n) => p(n.tick) === 4 || p(n.tick) === 8);
  const sixteenthCymbal = groove.some(
    (n) => (n.inst === 'hihat' || n.inst === 'openhat' || n.inst === 'ride') && (p(n.tick) === 3 || p(n.tick) === 9),
  );
  const snareRuns = chains(bar.notes.filter((n) => n.inst === 'snare' && n.dyn !== 'ghost').map((n) => n.tick)).filter((c) => c.length >= 3);
  const inSnareRun = (tick: number) => snareRuns.some((c) => c.includes(tick));
  const kickChains = chains(groove.filter((n) => n.inst === 'kick').map((n) => n.tick));
  const kickRun = (tick: number) => kickChains.find((c) => c.includes(tick))?.length ?? 1;
  const ticks = bar.notes.map((n) => n.tick);
  const linear =
    fillAt === Infinity &&
    !triplet &&
    bar.notes.length >= 6 &&
    new Set(ticks).size === ticks.length &&
    new Set(bar.notes.map((n) => n.inst)).size >= 3;

  for (const n of bar.notes) {
    const e = new Set<string>();
    const pos = p(n.tick);
    if (n.tick >= fillAt) {
      e.add('fill');
      if (TOMS.includes(n.inst)) e.add('toms');
      if (n.inst === 'snare' && inSnareRun(n.tick)) e.add('snare16');
      if (pos === 4 || pos === 8) e.add('trip');
    } else if (triplet && pos % 4 === 0) {
      e.add('trip');
    } else if (TOMS.includes(n.inst)) {
      e.add('toms');
    } else {
      switch (n.inst) {
        case 'hihat':
          e.add(sixteenthCymbal ? 'hat16' : 'hat8');
          break;
        case 'openhat':
          e.add('open');
          break;
        case 'ride':
          e.add('ride');
          break;
        case 'pedal':
          e.add('pedal');
          break;
        case 'crash':
          if (n.tick === 0) e.add('crash1');
          break;
        case 'kick':
          if (pos === 0) e.add('kick13');
          else if (pos === 6) e.add('kick-and');
          else if (pos === 3 || pos === 9) e.add('kick-ea');
          break;
        case 'snare':
          if (n.dyn === 'ghost') e.add('ghost');
          else if (pos !== 0 && inSnareRun(n.tick)) e.add('snare16');
          else if (pos === 0) e.add('snare24');
          else if (pos === 6) e.add('snare-and');
          break;
      }
    }
    if (n.dyn === 'accent') e.add('accent');
    if (n.grace) e.add('flam');
    if (n.inst === 'kick' && n.tick < fillAt) {
      const run = kickRun(n.tick);
      if (run === 2) e.add('dkick');
      else if (run >= 3) e.add('dbass');
    }
    if (linear) e.add('linear');
    if (resolve && n.inst === 'crash' && n.tick === 0) e.add('fill');
    n.els = [...e];
  }
}

export function barElements(bar: Bar): Set<string> {
  return new Set(bar.notes.flatMap((n) => n.els));
}

/** Whether a bar can be played by two hands and two feet, with one cymbal keeping time. */
export function isPlayable(bar: Bar): boolean {
  const byTick = Map.groupBy(bar.notes, (n) => n.tick);
  for (const notes of byTick.values()) {
    const hands = notes.filter((n) => !FEET.includes(n.inst as Instrument));
    if (hands.length > 2) return false;
    if (hands.some((n) => n.inst === 'hihat') && hands.some((n) => n.inst === 'openhat')) return false;
  }
  const has = (i: Instrument) => bar.notes.some((n) => n.inst === i);
  if (has('ride') && (has('hihat') || has('openhat'))) return false;
  return true;
}
