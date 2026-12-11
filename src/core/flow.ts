import type { Bar, Phrase } from './music.ts';

export type BarStatus = 'todo' | 'pass' | 'fail';

/**
 * Which bar is played next. A lesson plays straight through: a bar with a mistake is
 * marked and the lesson moves on. To try again, the player replays the whole lesson.
 */
export class LessonFlow {
  bars: Bar[];
  status: BarStatus[];
  pointer = 0;
  finished = false;
  /** Bars played with a mistake. */
  failedAttempts = 0;

  constructor(units: Phrase[]) {
    this.bars = units.flat();
    this.status = this.bars.map(() => 'todo');
  }

  get current(): Bar {
    return this.bars[this.pointer]!;
  }

  /** Record how the bar just played went, and move on. */
  complete(passed: boolean): void {
    const i = this.pointer;
    if (!passed) this.failedAttempts++;
    this.status[i] = passed ? 'pass' : 'fail';
    this.pointer = i + 1;
    if (this.pointer >= this.bars.length) this.finished = true;
  }
}
