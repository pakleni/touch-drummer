import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ELEMENTS } from '../src/core/elements.ts';
import {
  addPlayTime,
  completeProgress,
  reviveProgress,
  practiceCalendar,
  applyLesson,
  bestStreak,
  elementStates,
  elementWeights,
  focusOf,
  keepOpened,
  type LessonRecord,
  MIN_BARS,
  REFERENCE_BPM,
  toleranceAt,
  joinTakes,
  recordedLessons,
  saveFitting,
  splitTakes,
  newProgress,
  openElements,
  type Progress,
  secondsToday,
  streak,
  toggleOverride,
} from '../src/core/progress.ts';
import { emptyTally, type Tally } from '../src/core/scoring.ts';

const TOL = 50;
const record = (bpm: number, failed = 0): LessonRecord => ({ at: 0, bpm, bars: 8, failed, accuracy: 1, seconds: 30, elements: {} });

interface Play {
  /** Average offset, ms; strokes alternate this ± spread. */
  bias?: number;
  spread?: number;
  /** Share of the skill's bars with a mistake. */
  err?: number;
  bars?: number;
}

/**
 * One lesson. Each skill is played in `bars` bars, four strokes a bar; the rest of the groove is
 * 100 strokes at `rest` ms (a setup delay moves everything alike).
 */
const lesson = (p: Progress, bpm: number, skills: Record<string, Play>, rest = 0, failed = 0): Progress => {
  const tallies: Record<string, Tally> = {};
  let offSum = 100 * rest;
  let offCount = 100;
  for (const [id, { bias = 0, spread = 0, err = 0, bars = 4 }] of Object.entries(skills)) {
    const t = emptyTally();
    for (let i = 0; i < bars * 4; i++) {
      const x = rest + bias + (i % 2 ? spread : -spread);
      t.n++;
      t.m++;
      t.off += x;
      t.sq += x * x;
    }
    t.ok = t.n;
    t.bars = bars;
    t.errBars = Math.round(err * bars);
    t.beats = bars * 4;
    t.errBeats = Math.round(err * bars * 4);
    tallies[id] = t;
    offSum += t.off;
    offCount += t.m;
  }
  return keepOpened(applyLesson(p, bpm, tallies, { offSum, offCount }, record(bpm, failed), TOL), bpm, TOL);
};
const good: Play = { bias: 2, spread: 10, err: 0 };
/** Enough clean lessons to master everything in `ids`. */
const master = (p: Progress, bpm: number, ids: string[], play: Play = good) => {
  for (let i = 0; i < MIN_BARS / 4; i++) p = lesson(p, bpm, Object.fromEntries(ids.map((id) => [id, play])));
  return p;
};
const ids = (n: number) => ELEMENTS.slice(0, n).map((e) => e.id);
const state = (p: Progress, bpm: number, id: string) => elementStates(p, bpm, TOL).find((s) => s.id === id)!;

test('everyone starts with hi-hat, kick and snare', () => {
  assert.deepEqual(openElements(elementStates(newProgress(), 80, TOL)), ['hat8', 'kick13', 'snare24']);
});

test('a skill is judged only after enough bars, then mastered when all three measures are in limits', () => {
  let p = newProgress();
  for (let i = 0; i < MIN_BARS / 4 - 1; i++) p = lesson(p, 80, { hat8: good });
  assert.equal(state(p, 80, 'hat8').state, 'unlocked', 'not enough bars yet');
  assert.equal(state(p, 80, 'hat8').score, null);
  p = lesson(p, 80, { hat8: good });
  assert.equal(state(p, 80, 'hat8').state, 'mastered');
  assert.equal(state(p, 80, 'hat8').bars, MIN_BARS);
});

test('rushing, dragging, scattering or making mistakes each keep a skill from mastery', () => {
  for (const [why, play] of [
    ['rushing', { bias: -16, spread: 5 }],
    ['dragging', { bias: 16, spread: 5 }],
    ['uneven', { bias: 0, spread: 30 }],
    ['mistakes', { bias: 0, spread: 5, err: 0.25 }],
  ] as const) {
    const s = state(master(newProgress(), REFERENCE_BPM, ['hat8'], play), REFERENCE_BPM, 'hat8');
    assert.equal(s.state, 'unlocked', why);
    assert.ok(s.score! > 1, why);
  }
  const s = state(master(newProgress(), REFERENCE_BPM, ['hat8'], { bias: -16, spread: 30, err: 0.25 }), REFERENCE_BPM, 'hat8');
  assert.ok(Math.abs(s.bias! + 16) < 1e-9 && Math.abs(s.spread! - 30) < 1e-9 && Math.abs(s.errorRate! - 0.25) < 1e-9, JSON.stringify(s));
});

test('timing is measured against the rest of the groove, so a setup delay does not matter', () => {
  let p = newProgress();
  for (let i = 0; i < MIN_BARS / 4; i++) p = lesson(p, 80, { hat8: good }, 40);
  assert.equal(state(p, 80, 'hat8').state, 'mastered');
  assert.ok(Math.abs(state(p, 80, 'hat8').bias! - 2) < 1, 'its own 2 ms, not the 40 ms delay');
});

test('the first lesson counts as exactly what was played', () => {
  const p = lesson(newProgress(), 80, { hat8: { bias: 10, spread: 20, err: 0.5 } });
  const s = state(p, 80, 'hat8');
  assert.ok(Math.abs(s.errorRate! - 0.5) < 1e-9);
  assert.ok(Math.abs(s.bias! - 10) < 1, String(s.bias));
});

test('one rough lesson does not cost a mastery, a run of them does', () => {
  let p = master(newProgress(), 80, ['hat8'], { bias: 0, spread: 8, err: 0 });
  p = master(p, 80, ['hat8'], { bias: 0, spread: 8, err: 0 });
  assert.equal(state(p, 80, 'hat8').state, 'mastered');
  const one = lesson(p, 80, { hat8: { bias: 0, spread: 8, err: 1, bars: 1 } });
  assert.equal(state(one, 80, 'hat8').state, 'mastered', 'one bad bar');
  const rough = lesson(p, 80, { hat8: { bias: 0, spread: 8, err: 0.5 } });
  assert.equal(state(rough, 80, 'hat8').state, 'mastered', 'kept above the gain limit, under the loss limit');
  let bad = p;
  for (let i = 0; i < 4; i++) bad = lesson(bad, 80, { hat8: { bias: 0, spread: 8, err: 0.5 } });
  assert.equal(state(bad, 80, 'hat8').state, 'unlocked');
});

test('the next skill opens when all current ones are mastered, one at a time', () => {
  let p = master(newProgress(), 80, ids(2));
  assert.equal(state(p, 80, 'kick-and').state, 'locked', 'snare on 2 and 4 is not mastered yet');
  p = master(p, 80, ['snare24']);
  assert.equal(state(p, 80, 'kick-and').state, 'unlocked');
  assert.equal(state(p, 80, 'crash1').state, 'locked');
});

test('an earned skill stays open when an earlier one slips', () => {
  let p = master(newProgress(), 100, ids(3));
  assert.equal(state(p, 100, 'kick-and').state, 'unlocked');
  p = master(p, 100, ['snare24'], { bias: 0, spread: 5, err: 0.5 });
  assert.equal(state(p, 100, 'snare24').state, 'unlocked', 'no longer mastered');
  assert.equal(state(p, 100, 'kick-and').state, 'unlocked', 'but what it opened stays open');
  assert.equal(state(p, 80, 'kick-and').state, 'unlocked', 'at slower tempos too');
});

test('a small step up in tempo keeps skills open; a big one closes them again', () => {
  const p = master(newProgress(), 100, ids(4));
  assert.equal(state(p, 100, 'kick-and').state, 'mastered');
  const near = state(p, 110, 'kick-and');
  assert.equal(near.state, 'unlocked', 'open but not mastered at 110');
  assert.equal(near.bars, MIN_BARS / 2, 'the old measures count as half');
  assert.equal(state(p, 110, 'crash1').state, 'locked', 'crash on 1 was never mastered at 100');
  assert.equal(state(p, 115, 'kick-and').state, 'locked', 'more than 10% faster');
  const again = master(p, 110, ids(4).slice(0, 2).concat(['snare24', 'kick-and']).slice(0, 4));
  assert.equal(state(again, 110, 'kick-and').state, 'mastered');
  let quick = p;
  for (let i = 0; i < 2; i++) quick = lesson(quick, 110, { 'kick-and': good });
  assert.equal(state(quick, 110, 'kick-and').state, 'mastered', 'a steady skill re-masters in two lessons');
});

test('mastering at a faster tempo counts at every slower one', () => {
  const p = master(newProgress(), 120, ids(4));
  assert.equal(state(p, 100, 'kick-and').state, 'mastered', 'never played at 100');
  assert.equal(state(p, 100, 'kick-and').masteredAt, 120);
  assert.equal(state(p, 100, 'crash1').state, 'unlocked');
  assert.equal(state(p, 140, 'kick-and').state, 'locked');
  assert.equal(state(master(p, 100, ['kick-and']), 100, 'kick-and').masteredAt, 100, 'the closest tempo is named');
});

test('a tempo is never changed by playing', () => {
  assert.equal(master(newProgress(), 80, ids(3)).tempo, 60);
});

test('skills can be opened and closed by hand, and are marked until earned', () => {
  let p = newProgress();
  p = toggleOverride(p, 'ride', state(p, 80, 'ride'));
  assert.equal(state(p, 80, 'ride').state, 'unlocked');
  assert.equal(state(p, 80, 'ride').manual, true);
  p = toggleOverride(p, 'ride', state(p, 80, 'ride'));
  assert.equal(state(p, 80, 'ride').state, 'locked', 'back to automatic');
  assert.equal(state(p, 80, 'ride').manual, false);
  p = toggleOverride(p, 'hat8', state(p, 80, 'hat8'));
  assert.equal(state(p, 80, 'hat8').state, 'locked');

  let q = toggleOverride(newProgress(), 'kick-and', state(newProgress(), 80, 'kick-and'));
  q = master(q, 80, ids(3));
  assert.equal(state(q, 80, 'kick-and').manual, false, 'earned now');
  q = toggleOverride(q, 'kick-and', state(q, 80, 'kick-and'));
  q = toggleOverride(q, 'kick-and', state(q, 80, 'kick-and'));
  assert.equal(state(q, 80, 'kick-and').state, 'locked');
  assert.equal(state(q, 80, 'crash1').state, 'unlocked', 'a hand-locked skill does not hold up the next');
});

test('the focus is an unjudged skill first, then the one furthest from mastery', () => {
  let p = master(newProgress(), 100, ids(3));
  assert.equal(focusOf(elementStates(p, 100, TOL)), 'kick-and', 'new and unplayed');
  p = master(p, 100, ['kick-and']);
  assert.equal(focusOf(elementStates(p, 100, TOL)), 'crash1', 'the next one opened, and is new');
  p = master(p, 100, ['crash1']);
  p = master(p, 100, ['snare24'], { bias: 0, spread: 5, err: 0.5 });
  assert.equal(focusOf(elementStates(p, 100, TOL)), 'snare-and', 'a newly opened one still comes first');
  p = master(p, 100, ['snare-and']);
  assert.equal(focusOf(elementStates(p, 100, TOL)), 'snare24', 'then the one that slipped');
  assert.equal(focusOf(elementStates(master(newProgress(), 100, ids(ELEMENTS.length)), 100, TOL)), null, 'nothing left');
});

test('weak skills come up most, unjudged ones a lot, mastered ones still sometimes', () => {
  let p = master(newProgress(), 80, ['hat8', 'kick13']);
  p = master(p, 80, ['snare24'], { bias: 0, spread: 5, err: 0.6 });
  const w = elementWeights(elementStates(p, 80, TOL));
  assert.ok(w['snare24']! >= 5, JSON.stringify(w));
  assert.ok(w['hat8']! < 1 && w['hat8']! >= 0.3, JSON.stringify(w));
  assert.equal(elementWeights(elementStates(master(newProgress(), 80, ['hat8'], { bias: 0, spread: 1 }), 80, TOL))['hat8'], 0.3, 'never below the floor');
  assert.equal(elementWeights(elementStates(newProgress(), 80, TOL))['hat8'], 2);
  assert.equal(w['kick-and'], undefined, 'locked skills are not in the mix');
});

test('streaks count lessons in a row without a bar with a mistake', () => {
  let p = newProgress();
  for (const failed of [0, 0, 0, 1, 0, 0]) p = lesson(p, 80, {}, 0, failed);
  assert.equal(streak(p), 2);
  assert.equal(bestStreak(p), 3);
  assert.equal(streak(newProgress()), 0);
});

test('every day played is kept, and the calendar shades it by the goal', () => {
  const day = (offset: number) => new Date(2026, 11, 10 + offset, 12).getTime();
  let p = newProgress();
  p = addPlayTime(p, 700, day(-300)); // long ago, past the 26 weeks shown
  p = addPlayTime(p, 1200, day(-2));
  p = addPlayTime(p, 150, day(0));
  const { weeks, practised } = practiceCalendar(p, 600, day(0), 1);
  const all = weeks.flat();
  assert.equal(practised, 3);
  assert.equal(all.find((d) => d.date === '2026-12-08')!.level, 4, 'twice the goal');
  assert.equal(all.find((d) => d.date === '2026-12-10')!.level, 2, 'a quarter to a half of the goal');
  assert.equal(all.find((d) => d.date === '2026-12-09')!.level, 0);
  assert.ok(weeks.length <= 26 && weeks.every((w) => w.length === 7));
  assert.equal(weeks[0]![0]!.date, '2026-06-15', '26 weeks at most, so the oldest day is not shown');
  assert.ok(all.find((d) => d.date === '2026-12-11')!.future);
  assert.equal(weeks.at(-1)![0]!.date, '2026-12-07', 'weeks start on Monday');
  assert.equal(practiceCalendar(p, 600, day(0), 0).weeks.at(-1)![0]!.date, '2026-12-06', 'or on Sunday');
});

test('an older save keeps its progress under the skills that replaced the old ones', () => {
  const stat = { off: 3, sq: 40, tw: 1, err: 0.05, ew: 1, bars: 20, mastered: true };
  const old = { ...newProgress(), elements: { toms: { '80': stat } }, overrides: { toms: 'unlocked' as const }, opened: { toms: 80 }, history: [{ at: 1, bpm: 80, bars: 8, failed: 0, accuracy: 1, seconds: 30, elements: { toms: { n: 4, ok: 4, bars: 2, err: 0 } } }] };
  const p = reviveProgress(old as never);
  assert.deepEqual(p.elements['tom-high'], { '80': stat });
  assert.equal(p.elements.toms, undefined);
  assert.equal(p.overrides['tom-high'], 'unlocked');
  assert.equal(p.opened['tom-high'], 80);
  assert.ok(p.history[0]!.elements['tom-high']);
});

test('old fill progress goes to long fills, and skills that were removed leave nothing behind', () => {
  const stat = { off: 2, sq: 30, tw: 1, err: 0.04, ew: 1, bars: 24, mastered: true };
  const old = {
    ...newProgress(),
    elements: { fill: { '80': stat }, 'crash-ride': { '80': stat }, 'crash-beat': { '80': stat }, hat8: { '80': stat } },
    overrides: { fill: 'unlocked' as const, 'crash-ride': 'locked' as const },
    opened: { fill: 80, 'crash-beat': 80 },
  };
  const p = reviveProgress(old as never);
  assert.deepEqual(p.elements['fill-long'], { '80': stat }, 'the old fills are the long fills');
  assert.equal(p.elements.fill, undefined);
  assert.equal(p.elements['fill-beat'], undefined, 'and not the one-beat fills');
  assert.equal(p.overrides['fill-long'], 'unlocked');
  assert.equal(p.opened['fill-long'], 80);
  for (const id of ['crash-ride', 'crash-beat']) {
    assert.equal(p.elements[id], undefined, `${id} stats`);
    assert.equal(p.overrides[id], undefined, `${id} override`);
    assert.equal(p.opened[id], undefined, `${id} opened`);
  }
  assert.deepEqual(p.elements.hat8, { '80': stat }, 'other skills are untouched');
});

test('older saves get their days and lesson count from the history', () => {
  const at = (d: number) => new Date(2026, 11, d, 20).getTime();
  const rec = (when: number, seconds: number) => ({ at: when, bpm: 80, bars: 8, failed: 0, accuracy: 1, seconds, elements: {} });
  const old = { ...newProgress(), days: undefined, lessons: undefined, history: [rec(at(3), 60), rec(at(3), 90), rec(at(4), 30)], daily: { date: '2026-12-04', seconds: 75 } };
  const p = reviveProgress(old as never);
  assert.deepEqual(p.days, { '2026-12-03': 150, '2026-12-04': 75 }, "today's total also counted a stopped lesson");
  assert.equal(p.lessons, 3);
  assert.equal('daily' in p, false);
  assert.equal(completeProgress(p).lessons, 3, 'completing twice changes nothing');
  assert.deepEqual(reviveProgress(p).days, p.days, 'a current save loads as it is');
  assert.equal(reviveProgress({}).lessons, 0);
  assert.equal(applyLesson(p, 80, {}, { offSum: 0, offCount: 0 }, rec(at(5), 10), TOL).lessons, 4);
});

test('the daily goal counts the seconds played today', () => {
  const noon = new Date(2026, 5, 10, 12).getTime();
  let p = addPlayTime(newProgress(), 120, noon);
  p = addPlayTime(p, 30, noon + 3_600_000);
  assert.equal(secondsToday(p, noon), 150);
  assert.equal(secondsToday(p, noon + 86_400_000), 0, 'a new day starts again');
});

test('skills that were merged keep the measures of both', () => {
  const stat = (bars: number) => ({ off: 0, sq: 0, tw: 1, err: 0, ew: 1, bars, mastered: false });
  const p = reviveProgress({
    elements: { drag: { '80': stat(2), '90': stat(3) }, flam: { '80': stat(1) }, linear: { '80': stat(4) } },
    opened: { flam: 80, drag: 90 },
    history: [{ at: 1, bpm: 80, bars: 8, failed: 0, accuracy: 1, seconds: 20, elements: { flam: { n: 2, ok: 1 }, drag: { n: 3, ok: 3 }, linear: { n: 4, ok: 4 } } }],
  });
  assert.deepEqual(p.elements, { grace: { '80': stat(1), '90': stat(3) } }, 'flams count where both were played');
  assert.deepEqual(p.opened, { grace: 90 });
  assert.deepEqual(p.history[0]!.elements, { grace: { n: 5, ok: 4, bars: 0, err: 0 } });
});

test('a save that does not fit gives up the oldest stroke recordings, and says when even that fails', () => {
  const history = Array.from({ length: 8 }, (_, i) => ({ ...record(80), at: i, take: [{ strokes: [] }] }));
  const p = { ...newProgress(), history };
  const room = (takes: number) => (x: ReturnType<typeof newProgress>) => {
    if (x.history.filter((h) => h.take).length > takes) throw new Error('full');
  };
  assert.equal(recordedLessons(p), 8);
  assert.equal(recordedLessons(saveFitting(p, room(5))!), 4, 'what was given up can be counted');
  assert.equal(saveFitting(p, room(8)), p, 'all of it fits');
  assert.deepEqual(saveFitting(p, room(5))!.history.filter((h) => h.take).map((h) => h.at), [4, 5, 6, 7]);
  assert.equal(saveFitting(p, room(0))!.history.length, 8, 'the lessons themselves are kept');
  assert.equal(saveFitting(p, () => { throw new Error('blocked'); }), null);
});

test('recordings can be taken out of the lessons and put back', () => {
  const take = [{ strokes: [] }];
  const p = { ...newProgress(), history: [{ ...record(80), at: 10, take }, { ...record(80), at: 20 }, { ...record(80), at: 30, take }] };
  const { progress, takes } = splitTakes(p);
  assert.deepEqual([...takes.keys()], [10, 30]);
  assert.ok(progress.history.every((h) => !('take' in h)));
  assert.deepEqual(joinTakes(progress, takes), p);
  assert.equal(splitTakes(progress).progress, progress, 'nothing to take out leaves it alone');
});

test('the timing limits follow the length of the beat, within the range of the setting', () => {
  assert.equal(toleranceAt(50, REFERENCE_BPM), 50, 'the setting is for the reference tempo');
  assert.equal(toleranceAt(50, 80), 62.5, 'slower allows more');
  assert.ok(Math.abs(toleranceAt(50, 160) - 31.25) < 1e-9, 'faster allows less');
  assert.equal(toleranceAt(50, 30), 100, 'but never more than the setting can be');
  assert.equal(toleranceAt(30, 240), 20, 'or less');
  // Strokes scattering ±28 ms: too loose at the reference tempo, fine at 80, too loose again at 160 for the same tolerance.
  const wobbly = { bias: 0, spread: 28, err: 0 };
  assert.equal(state(master(newProgress(), REFERENCE_BPM, ['hat8'], wobbly), REFERENCE_BPM, 'hat8').state, 'unlocked');
  assert.equal(state(master(newProgress(), 80, ['hat8'], wobbly), 80, 'hat8').state, 'mastered');
  assert.equal(state(master(newProgress(), 160, ['hat8'], wobbly), 160, 'hat8').state, 'unlocked');
  // Each tempo is judged on its own: the same playing is mastered where the limit is wider.
  const p = master(master(newProgress(), 80, ['hat8'], wobbly), 160, ['hat8'], wobbly);
  assert.deepEqual([state(p, 80, 'hat8').state, state(p, 160, 'hat8').state], ['mastered', 'unlocked']);
});
