import { audio } from '../audio/engine.ts';
import { parseNoteOn } from '../core/midimap.ts';
import type { Instrument } from '../core/music.ts';
import { store } from '../store.ts';

export interface PadHit {
  /** Undefined when the MIDI note is not mapped to a pad. */
  inst: Instrument | undefined;
  note?: number;
  velocity: number;
  /** performance.now() timeline. */
  time: number;
  source: 'midi' | 'keyboard';
}

export type MidiStatus = 'unsupported' | 'pending' | 'denied' | 'ready';

export interface MidiState {
  status: MidiStatus;
  inputs: { id: string; name: string }[];
}

/** The keyboard plays the drums when no kit is connected. */
export const KEYMAP: Record<string, Instrument> = {
  Space: 'kick',
  KeyF: 'snare',
  KeyJ: 'hihat',
  KeyK: 'openhat',
  KeyB: 'pedal',
  KeyE: 'tom1',
  KeyD: 'tom2',
  KeyC: 'floor',
  KeyI: 'crash',
  KeyO: 'ride',
};

export const keyFor = (inst: Instrument): string | undefined =>
  Object.entries(KEYMAP)
    .find(([, i]) => i === inst)?.[0]
    .replace('Key', '')
    .replace('Space', 'Space');

type Listener<T> = (value: T) => void;

function emitter<T>() {
  const listeners = new Set<Listener<T>>();
  return {
    on(fn: Listener<T>) {
      listeners.add(fn);
      return () => void listeners.delete(fn);
    },
    emit(value: T) {
      for (const fn of [...listeners]) fn(value);
    },
  };
}

export const hits = emitter<PadHit>();
export const midiChanges = emitter<MidiState>();

export let midiState: MidiState = { status: 'pending', inputs: [] };
let access: MIDIAccess | null = null;
const lastHit = new Map<string, number>();

function dispatch(hit: PadHit) {
  const { debounceMs, minVelocity, monitorMidi } = store.get().settings;
  if (hit.source === 'midi') {
    if (hit.velocity < minVelocity) return;
    // Drop double triggers from the same pad.
    const key = hit.inst ?? `note-${hit.note}`;
    if (hit.time - (lastHit.get(key) ?? -Infinity) < debounceMs) return;
    lastHit.set(key, hit.time);
  }
  if (hit.inst && (hit.source === 'keyboard' || monitorMidi)) {
    if (audio.ctx.state === 'running') audio.drum(hit.inst, undefined, hit.velocity);
  }
  hits.emit(hit);
}

/** Event timestamps share the performance.now() clock, but guard against drivers that disagree. */
const eventTime = (stamp: number) => {
  const now = performance.now();
  return stamp > 0 && Math.abs(now - stamp) < 1000 ? stamp : now;
};

function onMidi(event: MIDIMessageEvent) {
  const on = parseNoteOn(event.data);
  if (!on) return;
  dispatch({
    inst: store.get().noteMap[on.note],
    note: on.note,
    velocity: on.velocity,
    time: eventTime(event.timeStamp),
    source: 'midi',
  });
}

export function attachInputs() {
  if (!access) return;
  const wanted = store.get().settings.midiInput;
  const inputs = [...access.inputs.values()];
  // Fall back to listening to everything if the saved device has gone.
  const useAll = !wanted || !inputs.some((i) => i.id === wanted);
  for (const input of inputs) {
    input.onmidimessage = useAll || input.id === wanted ? onMidi : null;
  }
  midiState = {
    status: 'ready',
    inputs: inputs.filter((i) => i.state !== 'disconnected').map((i) => ({ id: i.id, name: i.name ?? 'MIDI input' })),
  };
  midiChanges.emit(midiState);
}

export async function connectMidi() {
  const set = (status: MidiStatus) => {
    midiState = { status, inputs: [] };
    midiChanges.emit(midiState);
  };
  if (!navigator.requestMIDIAccess) return set('unsupported');
  set('pending');
  try {
    access = await navigator.requestMIDIAccess();
    access.onstatechange = attachInputs;
    attachInputs();
  } catch {
    set('denied');
  }
}

/** Firefox only lists MIDI devices that were plugged in when it started. */
export const isFirefox = typeof navigator !== 'undefined' && /firefox/i.test(navigator.userAgent);

/** True when the keyboard stands in for a kit. */
export const keyboardActive = (): boolean => midiState.inputs.length === 0;

export function listenToKeyboard() {
  window.addEventListener('keydown', (e) => {
    const inst = KEYMAP[e.code];
    if (!inst || !keyboardActive() || e.metaKey || e.ctrlKey) return;
    const target = e.target as HTMLElement;
    if (target.closest('input, select, textarea')) return;
    e.preventDefault();
    if (e.repeat) return;
    void audio.resume();
    dispatch({ inst, velocity: e.shiftKey ? 115 : e.altKey ? 40 : 80, time: eventTime(e.timeStamp), source: 'keyboard' });
  });
  // Space on a focused button would also click it.
  window.addEventListener('keyup', (e) => {
    if (e.code === 'Space' && keyboardActive() && !(e.target as HTMLElement).closest('input, textarea')) e.preventDefault();
  });
}
