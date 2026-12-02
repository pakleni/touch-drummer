import { useState } from 'preact/hooks';
import { ELEMENTS } from '../core/elements.ts';
import { accuracyOf, type ElementInfo, elementStates, playedTempos, toggleOverride } from '../core/progress.ts';
import { lang, t, tx } from '../i18n/index.ts';
import { store, useStore } from '../store.ts';
import { percent } from './common.tsx';
import { LineChart } from './charts.tsx';
import { ElementIcon } from './icons.tsx';
import { tone } from './Metrics.tsx';

const STATE_LABEL = { locked: 'Locked', unlocked: 'Unlocked', mastered: 'Mastered' } as const;

function ElementMap({ states, tempo }: { states: ElementInfo[]; tempo: number }) {
  return (
    <section>
      <h2>{t('Skills at {bpm} BPM', { bpm: tempo })}</h2>
      <p class="muted small">{t('Master each skill at this tempo to open the next one. Click a skill to open or close it by hand.')}</p>
      <ol class="element-map">
        {ELEMENTS.map((e, i) => {
          const s = states[i]!;
          return (
            <li key={e.id}>
              <button
                type="button"
                class={`element ${s.state} ${s.manual ? 'manual' : ''}`}
                title={`${tx(e.hint)} ${t(s.manual ? 'Click to go back to automatic.' : s.state === 'locked' ? 'Click to unlock by hand.' : 'Click to lock by hand.')}`}
                onClick={() => store.progress((p) => toggleOverride(p, e.id, s))}
              >
                <span class={`skill ${tone(s)}`} aria-hidden="true"><ElementIcon id={e.id} /></span>
                <span class="element-name">{tx(e.name)}</span>
                <span class="element-state">
                  {t(STATE_LABEL[s.state])}
                  {s.manual && ` · ${t('manual')}`}
                  {s.accuracy !== null && ` · ${percent(s.accuracy)}`}
                </span>
              </button>
            </li>
          );
        })}
      </ol>
    </section>
  );
}

export function Stats() {
  const { progress, settings } = useStore();
  const tempos = playedTempos(progress);
  const [tempo, setTempo] = useState(progress.tempo);
  const [chart, setChart] = useState('all');
  const states = elementStates(progress, tempo, settings.lessonsToMaster);
  const options = [...new Set([...tempos, progress.tempo])].sort((a, b) => a - b);
  const when = (at: number) => new Date(at).toLocaleString(lang(), { dateStyle: 'medium', timeStyle: 'short' });

  const history = progress.history.slice(-60);
  const series = history.flatMap((h) => {
    if (chart === 'all') return [{ at: h.at, value: Math.round(h.accuracy * 100) }];
    const e = h.elements[chart];
    return e && e.n ? [{ at: h.at, value: Math.round((e.ok / e.n) * 100) }] : [];
  });

  return (
    <div class="page">
      <h1>{t('Stats')}</h1>
      {!progress.history.length && <p class="muted">{t('Finish a lesson and your accuracy shows up here.')}</p>}

      <div class="row">
        <label class="field">
          <span class="field-label">{t('Tempo')}</span>
          <select value={tempo} onChange={(e) => setTempo(Number(e.currentTarget.value))}>
            {options.map((o) => (
              <option key={o} value={o}>{o} BPM{o === progress.tempo ? ` ${t('(current)')}` : ''}</option>
            ))}
          </select>
        </label>
      </div>
      <ElementMap states={states} tempo={tempo} />

      <section>
        <h2>{t('Accuracy over time')}</h2>
        <label class="field">
          <span class="field-label">{t('Show')}</span>
          <select value={chart} onChange={(e) => setChart(e.currentTarget.value)}>
            <option value="all">{t('All lessons')}</option>
            {ELEMENTS.map((e) => (
              <option key={e.id} value={e.id}>{tx(e.name)}</option>
            ))}
          </select>
        </label>
        <LineChart
          title={t('Accuracy')}
          unit="%"
          domain={[0, 100]}
          values={series.map((s) => s.value)}
          labels={series.map((s) => when(s.at))}
        />
      </section>

      {tempos.length > 0 && (
        <section>
          <h2>{t('Accuracy by skill and tempo')}</h2>
          <div class="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>{t('Skill')}</th>
                  {tempos.map((bpm) => (
                    <th key={bpm}>{bpm}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {ELEMENTS.filter((e) => tempos.some((bpm) => progress.elements[e.id]?.[bpm])).map((e) => (
                  <tr key={e.id}>
                    <td>{tx(e.name)}</td>
                    {tempos.map((bpm) => {
                      const a = accuracyOf(progress, e.id, bpm, settings.lessonsToMaster);
                      return <td key={bpm} class={a.accuracy === null ? '' : a.accuracy >= 0.8 ? 'good' : 'weak'}>{percent(a.accuracy)}</td>;
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {progress.history.length > 0 && (
        <section>
          <h2>{t('Recent lessons')}</h2>
          <div class="table-scroll">
            <table>
              <thead>
                <tr><th>{t('When')}</th><th>{t('Tempo')}</th><th>{t('Accuracy')}</th><th>{t('Bars')}</th><th>{t('With mistakes')}</th></tr>
              </thead>
              <tbody>
                {progress.history.slice(-15).reverse().map((h) => (
                  <tr key={h.at}>
                    <td>{when(h.at)}</td>
                    <td>{h.bpm} BPM</td>
                    <td>{percent(h.accuracy)}</td>
                    <td>{h.bars}</td>
                    <td>{h.failed}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}
