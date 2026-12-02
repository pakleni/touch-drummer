import { ELEMENTS, elementById } from '../core/elements.ts';
import { accuracyOf, type ElementInfo, elementStates, MASTERY, MIN_STROKES, secondsToday, toggleOverride } from '../core/progress.ts';
import { t, tn, tx } from '../i18n/index.ts';
import { store, useStore } from '../store.ts';
import { BpmStepper, percent } from './common.tsx';
import { Sparkline } from './charts.tsx';
import { ElementIcon } from './icons.tsx';

const RECENT = 10;
/** How many lessons the hover charts go back. */
const CHART_LESSONS = 30;

/** How a tile is coloured: by state, and by accuracy once an open element has been played. */
export function tone(s: ElementInfo): string {
  if (s.state === 'locked') return 'locked';
  if (s.state === 'mastered') return 'mastered';
  if (s.accuracy === null) return 'new';
  return s.accuracy >= 0.8 ? 'good' : s.accuracy >= 0.6 ? 'fair' : 'weak';
}

const STATE_TEXT = { locked: 'Locked', unlocked: 'Open', mastered: 'Mastered' } as const;
const stateText = (s: ElementInfo['state']) => t(STATE_TEXT[s]);

/** What is still missing before an open element counts as mastered. */
function toMaster(lessons: number, strokes: number, accuracy: number | null, needed: number): string {
  const parts: string[] = [];
  if (lessons < needed) parts.push(tn('{n} more lessons', needed - lessons));
  if (strokes < MIN_STROKES) parts.push(tn('{n} more strokes', MIN_STROKES - strokes));
  if ((accuracy ?? 0) < MASTERY)
    parts.push(accuracy === null ? t('{p} accuracy', { p: percent(MASTERY) }) : t('{n}% more accuracy', { n: Math.ceil((MASTERY - accuracy) * 100) }));
  return parts.join(', ');
}

/** A skill as a tile; hovering or focusing it shows where you stand on it and how to open it. */
function SkillTile({ info, current, end }: { info: ElementInfo; current: boolean; end: boolean }) {
  const { progress, settings } = useStore();
  const e = elementById(info.id)!;
  const needed = settings.lessonsToMaster;
  const { lessons, strokes } = accuracyOf(progress, info.id, progress.tempo, needed);
  const override = progress.overrides[info.id];
  const toggle = () => store.progress((p) => toggleOverride(p, info.id, info));
  const action =
    override === 'locked' ? 'Unlock' : override === 'unlocked' && info.manual ? 'Lock again' : info.state === 'locked' ? 'Unlock now' : null;
  const name = tx(e.name);
  const left = info.state === 'mastered' ? '' : toMaster(lessons, strokes, info.accuracy, needed);
  const trend = progress.history
    .flatMap((h) => (h.elements[info.id]?.n ? [Math.round((h.elements[info.id]!.ok / h.elements[info.id]!.n) * 100)] : []))
    .slice(-CHART_LESSONS);
  return (
    <li class={`skill-wrap ${end ? 'end' : ''}`}>
      <button type="button" class={`skill ${tone(info)} ${current ? 'current' : ''}`} aria-label={`${name}: ${stateText(info.state)}`} aria-describedby={`skill-${info.id}`}>
        <ElementIcon id={info.id} />
      </button>
      <div class="skill-card" id={`skill-${info.id}`} role="tooltip">
        <div class="skill-card-head">
          <strong>{name}</strong>
          <span class={`skill-state ${tone(info)}`}>{stateText(info.state)}{info.manual ? ` ${t('by hand')}` : ''}</span>
        </div>
        <p class="muted">{tx(e.hint)}</p>
        {info.state === 'locked' && !override ? (
          <p>{t('Opens when every skill before it is mastered at {bpm} BPM.', { bpm: progress.tempo })}</p>
        ) : (
          <dl class="skill-figures">
            <dt>{t('Accuracy')}</dt>
            <dd>{percent(info.accuracy)}</dd>
            <dt>{t('Lessons')}</dt>
            <dd>{t('{a} of {b}', { a: Math.min(lessons, needed), b: needed })}</dd>
            <dt>{t('Strokes')}</dt>
            <dd>{strokes}</dd>
          </dl>
        )}
        {trend.length > 0 && (
          <div class="card-chart">
            <span class="card-chart-label">{tn('Accuracy, last {n} lessons', trend.length)}</span>
            <Sparkline values={trend} label={t('{name}: accuracy by lesson', { name })} goal={MASTERY * 100} />
          </div>
        )}
        {info.state !== 'locked' && (
          <>
            <span class={`meter ${info.state === 'mastered' ? 'full' : ''}`}><i style={{ width: `${info.state === 'mastered' ? 100 : Math.round(((info.accuracy ?? 0) / MASTERY) * Math.min(1, lessons / needed) * 100)}%` }} /></span>
            <p>{info.state === 'mastered' ? t('Mastered at {bpm} BPM.', { bpm: info.masteredAt! }) : t('To master: {left}.', { left })}</p>
          </>
        )}
        {action && <button type="button" class={action.startsWith('Lock') ? '' : 'primary'} onClick={toggle}>{t(action)}</button>}
      </div>
    </li>
  );
}

function Delta({ now, before }: { now: number; before: number | undefined }) {
  if (before === undefined) return null;
  const d = Math.round((now - before) * 100);
  if (d === 0) return <span class="delta">(±0%)</span>;
  return <span class={`delta ${d > 0 ? 'up' : 'down'}`}>({d > 0 ? '↑' : '↓'}{Math.abs(d)}%)</span>;
}

/** Where you stand, at the top of the practice page: tempo, accuracy, every skill and the daily goal. */
export function Metrics({ focus, running }: { focus: string; running: boolean }) {
  const { progress, settings } = useStore();
  const states = elementStates(progress, progress.tempo, settings.lessonsToMaster);
  const history = progress.history;
  const last = history.at(-1);
  const recent = history.slice(-RECENT);
  const average = recent.length ? recent.reduce((s, h) => s + h.accuracy, 0) / recent.length : null;
  const open = states.filter((s) => s.state !== 'locked').length;
  const mastered = states.filter((s) => s.state === 'mastered').length;
  const focused = states.find((s) => s.id === focus);
  const goal = settings.dailyGoalMinutes * 60;
  const done = secondsToday(progress);

  return (
    <dl class="metrics">
      <dt>{t('Tempo:')}</dt>
      <dd>
        <BpmStepper value={progress.tempo} disabled={running} onChange={(tempo) => store.progress((p) => ({ ...p, tempo }))} />
      </dd>

      <dt>{t('Metrics:')}</dt>
      <dd class="figures">
        {last ? (
          <>
            <span class="hover-wrap" tabIndex={0}>
              {t('Accuracy:')} <strong>{percent(last.accuracy)}</strong> <Delta now={last.accuracy} before={history.at(-2)?.accuracy} />
              <span class="hover-card" role="tooltip">
                <span class="card-chart-label">{tn('Accuracy, last {n} lessons', Math.min(history.length, CHART_LESSONS))}</span>
                <Sparkline values={history.slice(-CHART_LESSONS).map((h) => Math.round(h.accuracy * 100))} label={t('Accuracy by lesson')} goal={MASTERY * 100} />
                <span class="muted small">{t('Best {best}, average of the last {n} {avg}', { best: percent(Math.max(...history.map((h) => h.accuracy))), n: recent.length, avg: percent(average) })}</span>
              </span>
            </span>
            <span>{t('Last {n}:', { n: recent.length })} <strong>{percent(average)}</strong></span>
            <span>{t('Lessons:')} <strong>{history.length}</strong></span>
          </>
        ) : (
          <span class="muted">{t('Play a lesson to see your accuracy.')}</span>
        )}
      </dd>

      <dt>{t('Skills:')}</dt>
      <dd>
        <ul class="skills" aria-label={t('{open} of {total} skills open, {mastered} mastered at {bpm} BPM', { open, total: ELEMENTS.length, mastered, bpm: progress.tempo })}>
          {ELEMENTS.map((e, i) => (
            <SkillTile key={e.id} info={states[i]!} current={e.id === focus} end={i >= ELEMENTS.length / 2} />
          ))}
        </ul>
      </dd>

      {focused && (
        <>
          <dt>{t('Focus:')}</dt>
          <dd class="focus-row">
            <span class={`skill ${tone(focused)}`} aria-hidden="true"><ElementIcon id={focus} /></span>
            <strong>{tx(elementById(focus)?.name ?? '')}</strong>
            <span class="muted">
              {focused.accuracy === null
                ? t('not played at {bpm} BPM yet', { bpm: progress.tempo })
                : t('{acc} over {n} of {m} lessons, 80% to master', { acc: percent(focused.accuracy), n: focused.lessons, m: settings.lessonsToMaster })}
            </span>
          </dd>
        </>
      )}

      <dt>{t('Daily goal:')}</dt>
      <dd class={`daily ${done >= goal ? 'met' : ''}`}>
        <span>{tn('{done}/{goal} minutes', settings.dailyGoalMinutes, { done: Math.floor(done / 60), goal: settings.dailyGoalMinutes })}</span>
        <span class="meter"><i style={{ width: `${Math.min(100, (done / goal) * 100)}%` }} /></span>
      </dd>
    </dl>
  );
}
