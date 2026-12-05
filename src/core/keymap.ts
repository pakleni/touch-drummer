import type { Instrument } from './music.ts';

/** Which drum each key plays, by `KeyboardEvent.code`, so it follows the key's place and not its letter. */
export type KeyMap = Record<string, Instrument>;

/** Home row, with the toms high to low from the left. J and H both play the hi-hat, J being the one shown. */
export function defaultKeyMap(): KeyMap {
  return {
    Space: 'kick',
    KeyF: 'snare',
    KeyJ: 'hihat',
    KeyH: 'hihat',
    KeyK: 'openhat',
    KeyG: 'pedal',
    KeyA: 'tom1',
    KeyS: 'tom2',
    KeyD: 'floor',
    Semicolon: 'crash',
    KeyL: 'ride',
  };
}

/** Enter and Escape run lessons, Tab moves around the page, and Shift and Alt make accents and ghost notes. */
export const isBindable = (code: string): boolean => code !== '' && !/^(Escape|Enter|NumpadEnter|Tab|CapsLock|(Shift|Alt|Control|Meta|OS).*)$/.test(code);

const PUNCTUATION: Record<string, string> = {
  Semicolon: ';',
  Quote: "'",
  Comma: ',',
  Period: '.',
  Slash: '/',
  Backslash: '\\',
  BracketLeft: '[',
  BracketRight: ']',
  Minus: '-',
  Equal: '=',
  Backquote: '`',
  ArrowLeft: '←',
  ArrowRight: '→',
  ArrowUp: '↑',
  ArrowDown: '↓',
};

/** What to call a key. `layout` gives what the user's own layout prints on it, where the browser can tell. */
export function keyLabel(code: string, layout?: { get(code: string): string | undefined }): string {
  return layout?.get(code)?.toUpperCase() ?? PUNCTUATION[code] ?? code.replace(/^(Key|Digit)/, '');
}
