import { type BarStatus, LessonFlow } from '../core/flow.ts';
import { BAR, type Bar, barMs, type Phrase, PPQ } from '../core/music.ts';
import { type BarPick, type BarTake, type RawHit, type GradeOptions, gradeBar, type Hit, type Result, takeBar, type Tally, tally, usedHitIds } from '../core/scoring.ts';
import { GRACE_GAP_MS } from '../core/scoring.ts';
import { dropped as padDropped, hits as padHits } from '../input/input.ts';
import { audio } from './engine.ts';

export interface RunnerConfig {
  bpm: number;
  units: Phrase[];
  /** Why each bar is there, to be kept with how it was played. */
  picks?: BarPick[];
  /** Play the written bars once, to listen to them. Nothing is graded. */
  demo: boolean;
  grade: GradeOptions;
  latencyMs: number;
}

export type Phase = 'countin' | 'playing' | 'done';

export interface RunnerState {
  phase: Phase;
  /** The beat of the count-in, 1 to 4. */
  count: number | null;
  bars: Bar[];
  /** The bar being played. */
  pointer: number;
  status: BarStatus[];
  /** How each bar was played. */
  results: Record<number, Result[]>;
  /** Hits no stroke asked for, per bar. */
  extras: Record<number, Hit[]>;
  failedAttempts: number;
}

export interface LessonSummary {
  bpm: number;
  bars: number;
  failedAttempts: number;
  /** How many hits were detected, however well placed. */
  hits: number;
  strokes: number;
  accurate: number;
  accuracy: number;
  /** Average early/late over all strokes, ms (positive is late), or null if nothing was hit. */
  meanOffset: number | null;
  /** Sum and count of every stroke's offset, so each skill can be timed against the others. */
  offSum: number;
  offCount: number;
  tallies: Record<string, Tally>;
  /** Every bar as it was played, in order. */
  take: BarTake[];
  /** Every hit as it arrived, including those left out and those on unassigned pads. */
  raw: RawHit[];
  seconds: number;
}

const LOOKAHEAD_S = 0.15;
const INTERVAL_MS = 25;
const START_DELAY_S = 0.12;
/** Wait this long after a bar ends before judging it, for hits still on their way. */
const FINALIZE_DELAY_MS = 35;
const RESCORE_MS = 60;
/** Hits this close to a bar's edges can belong to it. */
const CLAIM_MS = 130;
const COUNT_IN_BEATS = 4;

/**
 * Plays the click and grades what you play, one bar at a time. A bar is judged when it
 * ends, and the result decides which bar comes next.
 */
export class Runner {
  state: RunnerState;
  onChange: () => void = () => {};
  /** Called every frame with the bar being played and how far through it we are, in ticks. */
  onFrame: (bar: number, tick: number | null) => void = () => {};
  onDone: (summary: LessonSummary) => void = () => {};

  private cfg: RunnerConfig;
  private flow: LessonFlow;
  private hits: Hit[] = [];
  private claimed = new Set<number>();
  private nextId = 0;
  private slot = 0;
  private index = 0;
  private finished = false;
  private start = 0;
  private origin = 0;
  private samples: number[] = [];
  private locked = false;
  private raf = 0;
  private timer = 0;
  private offHits: () => void = () => {};
  private queued: (() => void)[] = [];
  private nextBeat = -COUNT_IN_BEATS;
  private demoSlot = 0;
  private scoredAt = 0;
  private dirty = true;
  private tallies: Record<string, Tally> = {};
  private take: BarTake[] = [];
  private raw: RawHit[] = [];
  private strokes = 0;
  private accurate = 0;
  private offSum = 0;
  private offCount = 0;

  constructor(cfg: RunnerConfig) {
    this.cfg = cfg;
    this.flow = new LessonFlow(cfg.units);
    this.state = {
      phase: 'countin',
      count: null,
      bars: this.flow.bars,
      pointer: 0,
      status: [...this.flow.status],
      results: {},
      extras: {},
      failedAttempts: 0,
    };
  }

  private get beatMs() {
    return 60000 / this.cfg.bpm;
  }

  private get slotMs() {
    return barMs(this.cfg.bpm);
  }

  /** Milliseconds from the start of the first bar, as heard. Negative during the count-in. */
  position(perf = performance.now()): number {
    if (!this.locked) {
      this.samples.push(audio.perfTimeOf(this.start));
      if (this.samples.length > 31) this.samples.shift();
      this.origin = [...this.samples].sort((a, b) => a - b)[this.samples.length >> 1]!;
      // Once the first bar is close, stop re-measuring so the clock holds still.
      this.locked = perf - this.origin > -250 && this.samples.length > 5;
    }
    return perf - this.origin;
  }

  begin(): void {
    const ctx = audio.ctx;
    this.start = ctx.currentTime + START_DELAY_S + (COUNT_IN_BEATS * 60) / this.cfg.bpm;
    this.origin = audio.perfTimeOf(this.start);
    this.timer = window.setInterval(() => this.schedule(), INTERVAL_MS);
    this.schedule();
    if (!this.cfg.demo) {
      const offHits = padHits.on((h) => {
        const at = this.position(h.time);
        this.raw.push([Math.round(at), h.note ?? null, h.inst ?? null, h.velocity]);
        if (!h.inst) return;
        this.hits.push({ inst: h.inst, velocity: h.velocity, time: at - this.cfg.latencyMs, id: this.nextId++ });
        this.dirty = true;
      });
      const offDropped = padDropped.on((h) => this.raw.push([Math.round(this.position(h.time)), h.note ?? null, h.inst ?? null, h.velocity, h.why]));
      this.offHits = () => {
        offHits();
        offDropped();
      };
    }
    this.raf = requestAnimationFrame(this.frame);
  }

  /** End early. Reports how long you played and whether you played at all. */
  stop(): { seconds: number; played: boolean } {
    const seconds = Math.max(0, (this.position() + COUNT_IN_BEATS * this.beatMs) / 1000);
    const played = this.hits.length > 0;
    this.halt();
    this.finished = true;
    return { seconds, played };
  }

  private halt() {
    clearInterval(this.timer);
    cancelAnimationFrame(this.raf);
    this.offHits();
    for (const cancel of this.queued) cancel();
    this.queued = [];
  }

  private schedule() {
    const ctx = audio.ctx;
    const spb = 60 / this.cfg.bpm;
    while (!this.finished) {
      const t = this.start + this.nextBeat * spb;
      if (t > ctx.currentTime + LOOKAHEAD_S) break;
      this.queued.push(audio.click(Math.max(t, ctx.currentTime), this.nextBeat % 4 === 0 ? 'bar' : 'beat'));
      this.nextBeat++;
    }
    if (!this.cfg.demo) return;
    while (this.demoSlot < this.flow.bars.length) {
      const t = this.start + this.demoSlot * spb * 4;
      if (t > ctx.currentTime + LOOKAHEAD_S) break;
      for (const n of this.flow.bars[this.demoSlot]!.notes) {
        const when = t + (n.tick / PPQ) * spb;
        for (let g = 1; g <= (n.grace ?? 0); g++) this.queued.push(audio.drum(n.inst, when - ((n.grace! - g + 1) * GRACE_GAP_MS) / 1000, 'normal'));
        this.queued.push(audio.drum(n.inst, Math.max(when, ctx.currentTime), n.dyn));
      }
      this.demoSlot++;
    }
  }

  private emit() {
    this.state = { ...this.state };
    this.onChange();
  }

  private frame = () => {
    if (this.finished) return;
    const pos = this.position();
    if (pos < 0) {
      const count = Math.min(COUNT_IN_BEATS, Math.floor((pos + COUNT_IN_BEATS * this.beatMs) / this.beatMs) + 1);
      if (count !== this.state.count) {
        this.state.count = count;
        this.emit();
      }
      this.onFrame(this.index, null);
    } else {
      if (this.state.phase !== 'playing') {
        this.state.phase = 'playing';
        this.state.count = null;
        this.emit();
      }
      while (!this.finished && pos >= (this.slot + 1) * this.slotMs + FINALIZE_DELAY_MS) this.finalize();
      if (this.finished) return;
      const now = performance.now();
      if (!this.cfg.demo && (this.dirty || now - this.scoredAt > RESCORE_MS)) {
        this.dirty = false;
        this.scoredAt = now;
        const grade = gradeBar(this.flow.bars[this.index]!, this.relative(this.slot), this.cfg.bpm, this.cfg.grade, pos - this.cfg.latencyMs - this.slot * this.slotMs);
        this.state.results[this.index] = grade.results;
        this.state.extras[this.index] = grade.extras;
        this.emit();
      }
      const into = pos - this.slot * this.slotMs;
      // The bar is judged a moment after it ends; meanwhile the playhead already moves on.
      const last = this.index + 1 >= this.flow.bars.length;
      if (into < this.slotMs) this.onFrame(this.index, (into / this.slotMs) * BAR);
      else this.onFrame(last ? this.index : this.index + 1, last ? BAR : ((into - this.slotMs) / this.slotMs) * BAR);
    }
    this.raf = requestAnimationFrame(this.frame);
  };

  /** Hits that may belong to a slot, with times measured from its start. */
  private relative(slot: number): Hit[] {
    const from = slot * this.slotMs - CLAIM_MS;
    const to = (slot + 1) * this.slotMs + CLAIM_MS;
    return this.hits.filter((h) => !this.claimed.has(h.id!) && h.time >= from && h.time < to).map((h) => ({ ...h, time: h.time - slot * this.slotMs }));
  }

  private finalize() {
    const bar = this.flow.bars[this.index]!;
    let passed = true;
    if (!this.cfg.demo) {
      const grade = gradeBar(bar, this.relative(this.slot), this.cfg.bpm, this.cfg.grade);
      passed = grade.passed;
      // A hit this bar used, even as a wrong pad, is not for the next bar to count again.
      for (const id of usedHitIds(grade.results)) this.claimed.add(id);
      for (const r of grade.results) {
        this.strokes++;
        if (r.accurate) this.accurate++;
        if (r.offset !== undefined) {
          this.offSum += r.offset;
          this.offCount++;
        }
      }
      // An extra hit counts against the lesson's accuracy, though not against any one skill.
      this.strokes += grade.extras.length;
      tally(grade.results, this.tallies);
      this.take.push({ ...takeBar(bar, grade), ...this.cfg.picks?.[this.index] });
      this.state.results[this.index] = grade.results;
      this.state.extras[this.index] = grade.extras;
    }
    const was = this.index;
    this.flow.complete(passed);
    this.state.bars = this.flow.bars;
    this.state.status = [...this.flow.status];
    this.state.failedAttempts = this.flow.failedAttempts;
    if (this.flow.finished) {
      this.state.pointer = was;
      this.finish();
      return;
    }
    this.index = this.flow.pointer;
    delete this.state.results[this.index];
    delete this.state.extras[this.index];
    this.state.pointer = this.index;
    this.slot++;
    this.emit();
  }

  private finish() {
    this.halt();
    this.finished = true;
    this.state.phase = 'done';
    this.state.count = null;
    this.onFrame(this.index, null);
    this.emit();
    this.onDone({
      bpm: this.cfg.bpm,
      bars: this.flow.bars.length,
      failedAttempts: this.flow.failedAttempts,
      hits: this.hits.length,
      strokes: this.strokes,
      accurate: this.accurate,
      accuracy: this.strokes ? this.accurate / this.strokes : 0,
      meanOffset: this.offCount ? this.offSum / this.offCount : null,
      offSum: this.offSum,
      offCount: this.offCount,
      tallies: this.tallies,
      take: this.take,
      raw: this.raw,
      seconds: ((this.slot + 1) * this.slotMs + COUNT_IN_BEATS * this.beatMs) / 1000,
    });
  }
}

