import { useEffect, useRef, useState } from 'preact/hooks';
import { audio } from '../audio/engine.ts';
import { Runner, type RunnerState } from '../audio/runner.ts';
import { type Plan, planLesson } from '../core/generator.ts';
import { INSTRUMENT_NAMES, type Phrase } from '../core/music.ts';
import { applyLesson, elementStates, elementWeights, focusOf, keepOpened, type LessonRecord, MAX_BPM, MIN_BARS, openElements, streak } from '../core/progress.ts';
import { randomSeed } from '../core/rng.ts';
import { rich, t, tx } from '../i18n/index.ts';
import { hits as padHits, keyFor, kitsInUse } from '../input/input.ts';
import { recordPracticeTime, store, useStore } from '../store.ts';
import { Calibration } from './Calibration.tsx';
import { Metrics } from './Metrics.tsx';
import { NoteBar } from './NoteBar.tsx';
import { Results, type LessonResult } from './Results.tsx';
import { Staff } from './Staff.tsx';
import { useMidi } from './useMidi.ts';

/** Pad hits this soon after a lesson are the tail of the playing, not a command. */
const PAD_GUARD_MS = 1500;

function makePlan(): Plan {
  const { progress, settings } = store.get();
  const states = elementStates(progress, progress.tempo, settings.toleranceMs);
  const focus = focusOf(states);
  return planLesson({
    unlocked: openElements(states),
    weights: elementWeights(states),
    focus,
    // A skill still being learned, with too few bars to judge, is eased in among skills already mastered.
    settling: !!focus && (states.find((s) => s.id === focus)?.bars ?? 0) < MIN_BARS,
    familiar: states.filter((s) => s.state === 'mastered').map((s) => s.id),
    bars: settings.lessonBars,
    preferMusical: settings.preferMusical,
    seed: randomSeed(),
  });
}

export function Practice() {
  const { progress, settings } = useStore();
  const midi = useMidi();
  const kit = kitsInUse(midi).length > 0;
  const [plan, setPlan] = useState<Plan>(makePlan);
  const [snap, setSnap] = useState<RunnerState | null>(null);
  const [result, setResult] = useState<LessonResult | null>(null);
  const [blocked, setBlocked] = useState(false);
  const runner = useRef<Runner | null>(null);
  const starting = useRef(false);
  const endedAt = useRef(-Infinity);
  const playhead = useRef<(bar: number, tick: number | null) => void>(null);
  /** Whether the lesson on screen has been played yet. */
  const planPlayed = useRef(false);

  const needsCalibration = kit && settings.calibration === 'none';
  const running = snap !== null;
  const flat = plan.units.flat();

  // A new tempo, setting or hand-opened skill means a different lesson. Leave a lesson in progress alone.
  useEffect(() => {
    if (runner.current) return;
    planPlayed.current = false;
    setPlan(makePlan());
  }, [progress.tempo, progress.overrides, settings.lessonBars, settings.preferMusical, settings.toleranceMs]);

  const finish = (summary: NonNullable<Parameters<Runner['onDone']>[0]>) => {
    const bpm = summary.bpm;
    const tol = store.get().settings.toleranceMs;
    const before = elementStates(store.get().progress, bpm, tol);
    if (summary.hits > 0) {
      const record: LessonRecord = {
        at: Date.now(),
        bpm,
        bars: summary.bars,
        attempts: summary.attempts,
        failed: summary.failedAttempts,
        accuracy: summary.accuracy,
        seconds: summary.seconds,
        elements: Object.fromEntries(Object.entries(summary.tallies).map(([id, t]) => [id, { n: t.n, ok: t.ok, bars: t.bars, err: t.errBars }])),
      };
      const timing = { offSum: summary.offSum, offCount: summary.offCount };
      store.progress((p) => keepOpened(applyLesson(keepOpened(p, bpm, tol), bpm, summary.tallies, timing, record, tol), bpm, tol));
      recordPracticeTime(summary.seconds);
    }
    const after = elementStates(store.get().progress, bpm, tol);
    const was = new Map(before.map((s) => [s.id, s.state]));
    setResult({
      summary,
      unlocked: after.filter((s) => s.state !== 'locked' && was.get(s.id) === 'locked').map((s) => s.id),
      mastered: after.filter((s) => s.state === 'mastered' && was.get(s.id) !== 'mastered').map((s) => s.id),
      allMastered: summary.hits > 0 && after.every((s) => s.state === 'mastered'),
      streak: summary.hits > 0 ? streak(store.get().progress) : 0,
    });
  };

  const begin = async (units: Phrase[], demo: boolean) => {
    if (runner.current || starting.current) return;
    starting.current = true;
    const ok = await audio.resume();
    starting.current = false;
    if (!ok) return setBlocked(true);
    setBlocked(false);
    if (!demo) planPlayed.current = true;
    (document.activeElement as HTMLElement | null)?.blur();
    const s = store.get().settings;
    audio.setVolumes(s.clickVolume, s.drumVolume);
    const r = new Runner({
      bpm: store.get().progress.tempo,
      units,
      demo,
      grade: { toleranceMs: s.toleranceMs, ghostMax: s.ghostMax, accentMin: s.accentMin, mergeHats: s.mergeHats },
      latencyMs: s.latencyMs,
    });
    runner.current = r;
    r.onChange = () => setSnap(r.state);
    r.onFrame = (bar, tick) => playhead.current?.(bar, tick);
    r.onDone = (summary) => {
      runner.current = null;
      endedAt.current = performance.now();
      setSnap(null);
      if (!demo) finish(summary);
    };
    setResult(null);
    setSnap(r.state);
    r.begin();
  };

  const abort = () => {
    const r = runner.current;
    if (!r) return;
    const { seconds, played } = r.stop();
    runner.current = null;
    endedAt.current = performance.now();
    setSnap(null);
    if (played) recordPracticeTime(seconds);
  };

  const replay = () => void begin(plan.units, false);
  const next = () => {
    if (runner.current) return;
    // Until the lesson on screen has been played, "next" means start it.
    if (!planPlayed.current) return replay();
    const fresh = makePlan();
    planPlayed.current = false;
    setPlan(fresh);
    void begin(fresh.units, false);
  };
  const listen = () => void begin(plan.units, true);

  // The drums are the controls. Keep the latest handlers where the listeners can see them.
  const act = useRef({ replay, next, listen, abort });
  act.current = { replay, next, listen, abort };
  useEffect(
    () =>
      padHits.on((h) => {
        const s = store.get().settings;
        if (!h.inst || runner.current || starting.current) return;
        if (performance.now() - endedAt.current < PAD_GUARD_MS) return;
        if (s.calibration === 'none' && kit) return;
        if (h.inst === s.padListen) act.current.listen();
        else if (h.inst === s.padNext) act.current.next();
        else if (h.inst === s.padRetry) act.current.replay();
      }),
    [kit],
  );

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.repeat || e.metaKey || e.ctrlKey || e.altKey) return;
      if ((e.target as HTMLElement).closest('input, select, textarea, a, summary')) return;
      if (e.code === 'Escape') act.current.abort();
      else if (e.code === 'Enter' && !runner.current) {
        e.preventDefault();
        if (result) act.current.next();
        else act.current.replay();
      }
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [result]);

  useEffect(() => {
    // Animation frames stop in background tabs, so a lesson can't be judged there.
    const hidden = () => document.hidden && act.current.abort();
    document.addEventListener('visibilitychange', hidden);
    return () => {
      document.removeEventListener('visibilitychange', hidden);
      act.current.abort();
    };
  }, []);

  useEffect(() => {
    if (running) document.body.dataset.playing = 'true';
    return () => {
      delete document.body.dataset.playing;
    };
  }, [running]);

  const padName = (i: typeof settings.padRetry) => (kit ? tx(INSTRUMENT_NAMES[i]) : (keyFor(i) ?? tx(INSTRUMENT_NAMES[i])));
  const passed = snap ? snap.status.filter((s) => s === 'pass').length : 0;

  return (
    <div class="practice">
      <Metrics focus={plan.focus} running={running} />

      <section class="lesson" aria-label={t('Lesson')}>
        {needsCalibration ? (
          <div class="calibration-card">
            <h2>{t('One quick timing check')}</h2>
            <Calibration onSkip={() => store.settings({ calibration: 'skipped' })} />
          </div>
        ) : result && !running ? (
          <Results
            result={result}
            pads={{ retry: padName(settings.padRetry), next: padName(settings.padNext), listen: padName(settings.padListen) }}
            onRetry={replay}
            onNext={next}
            onListen={listen}
            onFaster={() => store.progress((p) => ({ ...p, tempo: Math.min(MAX_BPM, p.tempo + 5) }))}
          />
        ) : (
          <>
            <Staff
              bars={snap?.bars ?? flat}
              pointer={snap?.pointer ?? 0}
              status={snap?.status ?? []}
              results={snap?.results ?? {}}
              extras={snap?.extras ?? {}}
              bpm={progress.tempo}
              playing={running && snap!.phase === 'playing'}
              flash={settings.visualClick}
              playhead={playhead}
            />
            {snap?.phase === 'countin' && snap.count !== null && <div class="count-in" aria-live="assertive">{snap.count}</div>}
            {!running && (
              <div class="idle">
                <p>
                  {rich(kit ? 'Hit {pad} to start.' : 'Hit {pad} to start (or press Enter).', { pad: <strong>{padName(settings.padNext)}</strong> })}{' '}
                  <button type="button" class="link" onClick={listen}>{t('Listen first ({pad})', { pad: padName(settings.padListen) })}</button>
                </p>
                <button type="button" class="primary" onClick={replay}>{t('Start')}</button>
              </div>
            )}
            {running && (
              <div class="running">
                <span>{t('Bar {n} of {m}', { n: Math.min(passed + 1, snap!.bars.length), m: snap!.bars.length })}</span>
                <button type="button" class="link" onClick={abort}>{t('Stop (Esc)')}</button>
              </div>
            )}
          </>
        )}
        {blocked && <p class="notice">{t('Your browser blocked the sound. Click Start with the mouse once to allow it.')}</p>}
      </section>

      <NoteBar />
    </div>
  );
}
