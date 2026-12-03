import { useEffect, useRef, useState } from 'preact/hooks';
import { audio } from '../audio/engine.ts';
import { Runner } from '../audio/runner.ts';
import { calibrate, type CalibrationResult } from '../core/calibration.ts';
import { hits } from '../input/input.ts';
import { t } from '../i18n/index.ts';
import { store } from '../store.ts';

const BPM = 90;
const BEATS = 20;
const BEAT_MS = 60000 / BPM;

/**
 * Tap along to 20 clicks to measure how late the kit and the speakers make everything.
 * Uses the lesson runner's clock, so it measures exactly what grading will use.
 */
export function Calibration({ onSkip }: { onSkip?: () => void }) {
  /** Beat being played, 0 during the count-in, or null when idle. */
  const [beat, setBeat] = useState<number | null>(null);
  const [result, setResult] = useState<CalibrationResult | 'failed' | null>(null);
  const cancel = useRef<() => void>(() => {});
  const light = useRef<HTMLSpanElement>(null);
  useEffect(() => () => cancel.current(), []);

  const stop = () => {
    cancel.current();
    setBeat(null);
  };

  const begin = async () => {
    if (!(await audio.resume())) return;
    cancel.current();
    (document.activeElement as HTMLElement | null)?.blur();
    audio.setVolumes(store.get().settings.clickVolume, store.get().settings.drumVolume);
    setResult(null);
    // An empty lesson of five bars: a count-in and then 20 beats of click.
    const runner = new Runner({
      bpm: BPM,
      units: Array.from({ length: 5 }, () => [{ notes: [] }]),
      demo: true,
      grade: { toleranceMs: 50, ghostMax: 60, accentMin: 95, mergeHats: false },
      latencyMs: 0,
    });
    const taps: number[] = [];
    const off = hits.on((h) => taps.push(runner.position(h.time)));
    let frame = 0;
    const tick = () => {
      const p = runner.position();
      if (p >= BEATS * BEAT_MS) {
        stop();
        setResult(calibrate(taps, BEAT_MS, BEATS) ?? 'failed');
        return;
      }
      setBeat(p < 0 ? 0 : Math.floor(p / BEAT_MS) + 1);
      // Flash with the click, timed to when it is heard, as lessons do.
      const into = ((p % BEAT_MS) + BEAT_MS) % BEAT_MS;
      light.current?.classList.toggle('on', store.get().settings.visualClick && into < BEAT_MS * 0.2);
      frame = requestAnimationFrame(tick);
    };
    cancel.current = () => {
      cancelAnimationFrame(frame);
      off();
      runner.stop();
    };
    runner.begin();
    frame = requestAnimationFrame(tick);
  };

  if (beat !== null) {
    return (
      <div class="calibration">
        {store.get().settings.visualClick && <span ref={light} class="beat-light" aria-hidden="true" />}
        <p class="big" data-testid="calibration-status">
          {beat === 0 ? t('Listen to the count-in…') : t('Hit any pad on every click · {n} of {m}', { n: beat, m: BEATS })}
        </p>
        <span class="meter"><i style={{ width: `${(beat / BEATS) * 100}%` }} /></span>
        <button type="button" onClick={stop}>{t('Cancel')}</button>
      </div>
    );
  }

  if (result && result !== 'failed') {
    return (
      <div class="calibration">
        <p class="big">{t(result.latencyMs < 0 ? 'Your setup is about {ms} ms ahead.' : 'Your setup is about {ms} ms behind.', { ms: Math.abs(result.latencyMs) })}</p>
        {result.spreadMs > 25 && <p class="muted">{t('Your taps varied quite a bit, so you may want to try again.')}</p>}
        <div class="row">
          <button
            type="button"
            class="primary"
            onClick={() => {
              store.settings({ latencyMs: result.latencyMs, calibration: 'done' });
              setResult(null);
            }}
          >
            {t('Use {ms} ms', { ms: result.latencyMs })}
          </button>
          <button type="button" onClick={() => void begin()}>{t('Try again')}</button>
        </div>
      </div>
    );
  }

  return (
    <div class="calibration">
      {result === 'failed' && <p class="notice">{t("I couldn't hear enough hits near the clicks. Try again, one hit per click.")}</p>}
      <p>{t('Tap along to the click so grading can allow for the delay of your setup. Use the headphones or speakers you practise with.')}</p>
      <div class="row">
        <button type="button" class="primary" onClick={() => void begin()}>{t('Start the timing check')}</button>
        {onSkip && <button type="button" class="link" onClick={onSkip}>{t('Skip for now')}</button>}
      </div>
    </div>
  );
}
