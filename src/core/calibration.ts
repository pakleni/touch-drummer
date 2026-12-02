import { median } from './scoring.ts';

export interface CalibrationResult {
  /** Median delay of the taps behind the click, ms. */
  latencyMs: number;
  /** Median absolute deviation: how much the taps disagree. */
  spreadMs: number;
  taps: number;
}

export const CALIBRATION_MIN_TAPS = 8;
/** Beats ignored while the player settles in. */
const SETTLE_BEATS = 2;

/** Estimate input/output delay from hits played along with a click. Times are ms from the first graded beat. */
export function calibrate(times: number[], beatMs: number, beats: number): CalibrationResult | null {
  const perBeat = new Map<number, number>();
  for (const time of times) {
    const beat = Math.round(time / beatMs);
    if (beat < SETTLE_BEATS || beat >= beats) continue;
    const offset = time - beat * beatMs;
    if (Math.abs(offset) > beatMs * 0.4) continue;
    // One tap per beat: the closest wins.
    const old = perBeat.get(beat);
    if (old === undefined || Math.abs(offset) < Math.abs(old)) perBeat.set(beat, offset);
  }
  const offsets = [...perBeat.values()];
  if (offsets.length < CALIBRATION_MIN_TAPS) return null;
  const latency = median(offsets);
  return {
    latencyMs: Math.round(latency),
    spreadMs: Math.round(median(offsets.map((o) => Math.abs(o - latency)))),
    taps: offsets.length,
  };
}
