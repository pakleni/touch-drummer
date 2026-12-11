import { audio } from '../audio/engine.ts';
import { keyLabel } from '../core/keymap.ts';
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

/** Letters as the user's layout prints them. Only Chromium browsers can say. */
let layout: Map<string, string> | undefined;
void (globalThis.navigator as { keyboard?: { getLayoutMap(): Promise<Map<string, string>> } } | undefined)?.keyboard
  ?.getLayoutMap()
  .then((map) => (layout = map))
  .catch(() => {});

export const keyName = (code: string): string => keyLabel(code, layout);

/** The first key that plays a drum, by name. */
export const keyFor = (inst: Instrument): string | undefined => {
  const code = Object.entries(store.get().keyMap).find(([, i]) => i === inst)?.[0];
  return code === undefined ? undefined : keyName(code);
};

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
/** Hits that were filtered out before they could count, and why: for the record of a lesson. */
export const dropped = emitter<PadHit & { why: 'quiet' | 'double' }>();
export const midiChanges = emitter<MidiState>();

export let midiState: MidiState = { status: 'pending', inputs: [] };
let access: MIDIAccess | null = null;
const lastHit = new Map<string, number>();

function dispatch(hit: PadHit) {
  const { debounceMs, minVelocity, monitorMidi } = store.get().settings;
  if (hit.source === 'midi') {
    if (hit.velocity < minVelocity) return dropped.emit({ ...hit, why: 'quiet' });
    // Drop double triggers from the same pad.
    const key = hit.inst ?? `note-${hit.note}`;
    if (hit.time - (lastHit.get(key) ?? -Infinity) < debounceMs) return dropped.emit({ ...hit, why: 'double' });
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
  if (store.get().settings.midiInput === KEYBOARD) return;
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

/** The saved choice that means "play on the keyboard, even though a kit is connected". */
export const KEYBOARD = 'keyboard';

export function chooseDevice(midiInput: string) {
  const before = store.get().settings.midiInput;
  // Going to the keyboard remembers the kit, so that switching back returns to it.
  store.settings(midiInput === KEYBOARD && before !== KEYBOARD ? { midiInput, lastKit: before } : { midiInput });
  attachInputs();
}

/** The kits being played: none when there are none, or when the keyboard was chosen instead. */
export const kitsInUse = (state: MidiState = midiState): MidiState['inputs'] => {
  const wanted = store.get().settings.midiInput;
  if (wanted === KEYBOARD) return [];
  const chosen = state.inputs.filter((i) => i.id === wanted);
  return chosen.length ? chosen : state.inputs;
};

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

/** True when the keyboard plays the drums. */
export const keyboardActive = (): boolean => kitsInUse().length === 0;

export function listenToKeyboard() {
  window.addEventListener('keydown', (e) => {
    const inst = store.get().keyMap[e.code];
    if (!inst || !keyboardActive() || e.metaKey || e.ctrlKey) return;
    const target = e.target as HTMLElement;
    // A radio button takes only the arrows, so the keys go on playing while one has focus.
    if (target.closest('input:not([type=radio]), select, textarea')) return;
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
