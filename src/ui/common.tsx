import type { ComponentChildren } from 'preact';
import { useState } from 'preact/hooks';
import { MAX_BPM, MIN_BPM } from '../core/progress.ts';
import { t } from '../i18n/index.ts';

export const clampBpm = (v: number) => Math.max(MIN_BPM, Math.min(MAX_BPM, Math.round(v) || MIN_BPM));

export function BpmStepper(props: { value: number; onChange: (v: number) => void; disabled?: boolean }) {
  const { value, onChange, disabled } = props;
  const set = (v: number) => onChange(clampBpm(v));
  // What is being typed, so a re-render in the middle of typing doesn't wipe it.
  const [draft, setDraft] = useState<string | null>(null);
  const commit = () => {
    if (draft !== null) set(Number(draft));
    setDraft(null);
  };
  return (
    <div class="stepper" role="group" aria-label={t('Tempo')}>
      <button type="button" disabled={disabled} onClick={() => set(value - 5)} aria-label={t('Tempo down 5')}>−</button>
      <label>
        <input
          type="number"
          min={MIN_BPM}
          max={MAX_BPM}
          value={draft ?? value}
          disabled={disabled}
          aria-label={t('Tempo in beats per minute')}
          onInput={(e) => setDraft(e.currentTarget.value)}
          onChange={commit}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === 'Enter') commit();
          }}
        />
        <span>BPM</span>
      </label>
      <button type="button" disabled={disabled} onClick={() => set(value + 5)} aria-label={t('Tempo up 5')}>+</button>
    </div>
  );
}

export function Field({ label, children }: { label: string; children: ComponentChildren }) {
  return (
    <label class="field">
      <span class="field-label">{label}</span>
      {children}
    </label>
  );
}

export function Toggle(props: { label: string; help?: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label class="toggle">
      <input type="checkbox" checked={props.checked} onChange={(e) => props.onChange(e.currentTarget.checked)} />
      <span>
        {props.label}
        {props.help && <small>{props.help}</small>}
      </span>
    </label>
  );
}

export const describeOffset = (ms: number) =>
  Math.abs(ms) < 0.5 ? t('dead on') : t(ms > 0 ? '{ms} ms late' : '{ms} ms early', { ms: Math.round(Math.abs(ms)) });

export const percent = (v: number | null) => (v === null ? '–' : `${Math.round(v * 100)}%`);
