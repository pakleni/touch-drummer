import type { ComponentChild } from 'preact';
import { store } from '../store.ts';
import { ar } from './ar.ts';
import { bn } from './bn.ts';
import { de } from './de.ts';
import { en } from './en.ts';
import { es } from './es.ts';
import { fr } from './fr.ts';
import { hi } from './hi.ts';
import { pt } from './pt.ts';
import { ru } from './ru.ts';
import { sr } from './sr.ts';
import { ur } from './ur.ts';
import { zh } from './zh.ts';

export type Key = Exclude<keyof typeof en, `${string}|${string}`>;
/** A translation: every key, plus plural forms as `key|few` and so on where the language needs them. */
export type Dict = Partial<Record<Key, string>> & Record<string, string>;

/** The ten most spoken languages, plus German and Serbian, each named in itself. */
export const LANGUAGES = [
  { code: 'en', name: 'English' },
  { code: 'zh', name: '中文' },
  { code: 'hi', name: 'हिन्दी' },
  { code: 'es', name: 'Español' },
  { code: 'ar', name: 'العربية' },
  { code: 'fr', name: 'Français' },
  { code: 'bn', name: 'বাংলা' },
  { code: 'pt', name: 'Português' },
  { code: 'ru', name: 'Русский' },
  { code: 'ur', name: 'اردو' },
  { code: 'de', name: 'Deutsch' },
  { code: 'sr', name: 'Srpski' },
] as const;
export type Lang = (typeof LANGUAGES)[number]['code'];

const DICTS: Record<Lang, Dict> = { en, zh, hi, es, ar, fr, bn, pt, ru, ur, de, sr };
const RTL: Lang[] = ['ar', 'ur'];
const known = (code: string): code is Lang => code in DICTS;

/** The chosen language, or the first of the browser's languages that the app speaks. */
export function lang(): Lang {
  const chosen = store.get().settings.language;
  if (known(chosen)) return chosen;
  for (const tag of globalThis.navigator?.languages ?? []) {
    const code = tag.slice(0, 2).toLowerCase();
    if (known(code)) return code;
  }
  return 'en';
}

export const isRtl = (l: Lang = lang()) => RTL.includes(l);

type Vars = Record<string, string | number>;
const fill = (text: string, vars: Vars) => text.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m));

export function t(key: Key, vars: Vars = {}): string {
  return fill(DICTS[lang()][key] ?? en[key], vars);
}

/** For names kept in data, such as the skills and the kit pieces, whose English wording is the key. */
export const tx = (text: string): string => t(text as Key);

/** Text that depends on a count `n`, in the plural form the language uses for it. */
export function tn(key: Key, n: number, vars: Vars = {}): string {
  const l = lang();
  const d = DICTS[l];
  const form = new Intl.PluralRules(l).select(n);
  return fill(d[`${key}|${form}`] ?? d[key] ?? en[key], { n, ...vars });
}

/** Like `t`, but the placeholders can be elements, such as a key name in bold. */
export function rich(key: Key, parts: Record<string, ComponentChild>): ComponentChild[] {
  return t(key)
    .split(/(\{\w+\})/)
    .map((piece) => {
      const name = /^\{(\w+)\}$/.exec(piece)?.[1];
      return name && name in parts ? parts[name] : piece;
    });
}
