import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ELEMENTS } from '../src/core/elements.ts';
import {
  accuracyOf,
  addPlayTime,
  applyLesson,
  elementStates,
  focusOf,
  keepOpened,
  elementWeights,
  type LessonRecord,
  newProgress,
  openElements,
  type Progress,
  secondsToday,
  toggleOverride,
} from '../src/core/progress.ts';
import type { Tally } from '../src/core/scoring.ts';

const X = 3;
const record = (bpm: number): LessonRecord => ({ at: 0, bpm, bars: 8, attempts: 8, failed: 0, accuracy: 1, seconds: 30, elements: {} });
const lesson = (p: Progress, bpm: number, accuracy: Record<string, number>, strokes = 20): Progress => {
  const tallies: Record<string, Tally> = {};
  for (const [id, a] of Object.entries(accuracy)) tallies[id] = { n: strokes, ok: Math.round(strokes * a), off: 0, m: strokes };
  return applyLesson(p, bpm, tallies, record(bpm));
};
const master = (p: Progress, bpm: number, ids: string[], accuracy = 0.9) => {
  for (let i = 0; i < X; i++) p = lesson(p, bpm, Object.fromEntries(ids.map((id) => [id, accuracy])));
  return p;
};
const ids = (n: number) => ELEMENTS.slice(0, n).map((e) => e.id);
const state = (p: Progress, bpm: number, id: string) => elementStates(p, bpm, X).find((s) => s.id === id)!;

test('everyone starts with hi-hat, kick and snare', () => {
  const open = openElements(elementStates(newProgress(), 80, X));
  assert.deepEqual(open, ['hat8', 'kick13', 'snare24']);
});

test('an element needs 80% over the required number of lessons at the tempo', () => {
  let p = newProgress();
  p = lesson(p, 80, { hat8: 0.95 });
  p = lesson(p, 80, { hat8: 0.95 });
  assert.equal(state(p, 80, 'hat8').state, 'unlocked', 'two lessons are not enough');
  p = lesson(p, 80, { hat8: 0.95 });
  assert.equal(state(p, 80, 'hat8').state, 'mastered');
  const weak = master(newProgress(), 80, ['hat8'], 0.7);
  assert.equal(state(weak, 80, 'hat8').state, 'unlocked', '70% is not enough');
  assert.equal(accuracyOf(weak, 'hat8', 80, X).accuracy, 0.7);
});

test('a handful of strokes is not enough evidence', () => {
  let p = newProgress();
  for (let i = 0; i < X; i++) p = lesson(p, 80, { hat8: 1 }, 2);
  assert.equal(state(p, 80, 'hat8').state, 'unlocked');
});

test('the next element opens when all current ones are mastered', () => {
  let p = master(newProgress(), 80, ids(2));
  assert.equal(state(p, 80, 'kick-and').state, 'locked', 'snare on 2 and 4 is not mastered yet');
  p = master(p, 80, ['snare24']);
  assert.equal(state(p, 80, 'kick-and').state, 'unlocked');
  assert.equal(state(p, 80, 'crash1').state, 'locked', 'one at a time');
});

test('only the latest lessons count', () => {
  let p = master(newProgress(), 80, ids(3));
  assert.equal(state(p, 80, 'hat8').state, 'mastered');
  p = master(p, 80, ['hat8'], 0.4);
  assert.equal(state(p, 80, 'hat8').state, 'unlocked', 'recent poor lessons count against it');
});

test('raising the tempo locks elements again, and the old stats are kept', () => {
  let p = master(newProgress(), 80, ids(4));
  assert.equal(state(p, 80, 'kick-and').state, 'mastered');
  assert.equal(state(p, 80, 'crash1').state, 'unlocked');
  assert.equal(state(p, 100, 'kick-and').state, 'locked');
  assert.equal(state(p, 100, 'crash1').state, 'locked');
  assert.deepEqual(openElements(elementStates(p, 100, X)), ['hat8', 'kick13', 'snare24']);
  assert.equal(accuracyOf(p, 'kick-and', 80, X).accuracy, 0.9, 'still there');
  assert.equal(accuracyOf(p, 'kick-and', 100, X).accuracy, null);
  p = master(p, 100, ids(3));
  assert.equal(state(p, 100, 'kick-and').state, 'unlocked', 'opens again once the earlier ones are solid at 100');
  assert.equal(state(p, 80, 'kick-and').state, 'mastered', 'and 80 is unchanged');
});

test('mastering at a faster tempo counts at every slower one', () => {
  const p = master(newProgress(), 120, ids(4));
  assert.equal(state(p, 120, 'kick-and').masteredAt, 120);
  assert.equal(state(p, 100, 'kick-and').state, 'mastered', 'never played at 100');
  assert.equal(state(p, 100, 'kick-and').masteredAt, 120);
  assert.equal(state(p, 100, 'kick-and').accuracy, null, 'accuracy is still per tempo');
  assert.equal(state(p, 100, 'crash1').state, 'unlocked');
  assert.equal(state(p, 140, 'kick-and').state, 'locked', 'but not at a faster one');
  const q = master(p, 100, ['kick-and']);
  assert.equal(state(q, 100, 'kick-and').masteredAt, 100, 'the closest tempo is named');
});

test('a tempo is never changed by playing', () => {
  const p = master(newProgress(), 80, ids(3));
  assert.equal(p.tempo, 60);
});

test('elements can be opened and closed by hand, and are marked until earned', () => {
  let p = newProgress();
  const locked = state(p, 80, 'ride');
  assert.equal(locked.state, 'locked');
  p = toggleOverride(p, 'ride', locked);
  assert.equal(state(p, 80, 'ride').state, 'unlocked');
  assert.equal(state(p, 80, 'ride').manual, true);
  assert.ok(openElements(elementStates(p, 80, X)).includes('ride'));
  p = toggleOverride(p, 'ride', state(p, 80, 'ride'));
  assert.equal(state(p, 80, 'ride').state, 'locked', 'back to automatic');
  assert.equal(state(p, 80, 'ride').manual, false);

  const hat = state(p, 80, 'hat8');
  p = toggleOverride(p, 'hat8', hat);
  assert.equal(state(p, 80, 'hat8').state, 'locked');
  assert.equal(state(p, 80, 'hat8').manual, true);
});

test('a manual unlock stops being marked once the element is earned', () => {
  let p = toggleOverride(newProgress(), 'kick-and', state(newProgress(), 80, 'kick-and'));
  assert.equal(state(p, 80, 'kick-and').manual, true);
  p = master(p, 80, ids(3));
  assert.equal(state(p, 80, 'kick-and').manual, false);
});

test('an element locked by hand does not hold up the ones after it', () => {
  let p = master(newProgress(), 80, ids(3));
  p = toggleOverride(p, 'kick-and', state(p, 80, 'kick-and'));
  assert.equal(state(p, 80, 'kick-and').state, 'locked');
  assert.equal(state(p, 80, 'crash1').state, 'unlocked');
});

test('weak and untried elements come up more often', () => {
  let p = master(newProgress(), 80, ['hat8', 'kick13']);
  p = master(p, 80, ['snare24'], 0.5);
  const w = elementWeights(elementStates(p, 80, X));
  assert.ok(w['snare24']! > w['hat8']! * 3, JSON.stringify(w));
  const fresh = elementWeights(elementStates(newProgress(), 80, X));
  assert.ok(fresh['hat8']! > 3);
  assert.equal(w['kick-and'], undefined, 'locked elements are not in the mix');
});

test('the daily goal counts the seconds played today', () => {
  const noon = new Date(2026, 5, 10, 12).getTime();
  let p = addPlayTime(newProgress(), 120, noon);
  p = addPlayTime(p, 30, noon + 3_600_000);
  assert.equal(secondsToday(p, noon), 150);
  assert.equal(secondsToday(p, noon + 86_400_000), 0, 'a new day starts again');
  assert.equal(secondsToday(addPlayTime(p, 10, noon + 86_400_000), noon + 86_400_000), 10);
});

test('an earned element stays open when an earlier one slips', () => {
  let p = keepOpened(master(newProgress(), 100, ids(3)), 100, X);
  assert.equal(state(p, 100, 'kick-and').state, 'unlocked');
  for (let i = 0; i < X; i++) p = keepOpened(lesson(p, 100, { snare24: 0.2 }), 100, X);
  assert.equal(state(p, 100, 'snare24').state, 'unlocked', 'no longer mastered');
  assert.equal(state(p, 100, 'kick-and').state, 'unlocked', 'but what it opened stays open');
  assert.equal(state(p, 80, 'kick-and').state, 'unlocked', 'at slower tempos too');
  assert.equal(state(p, 120, 'kick-and').state, 'locked', 'not at faster ones');
});

test('the focus is the newest skill until mastered, then whichever has slipped', () => {
  let p = keepOpened(master(newProgress(), 100, ids(3)), 100, X);
  assert.equal(focusOf(elementStates(p, 100, X)), 'kick-and', 'new and unplayed');
  p = keepOpened(lesson(p, 100, { 'kick-and': 0.5 }, 5), 100, X);
  assert.equal(focusOf(elementStates(p, 100, X)), 'kick-and', 'too few strokes to judge');
  p = keepOpened(master(p, 100, ['kick-and']), 100, X);
  assert.equal(focusOf(elementStates(p, 100, X)), 'crash1', 'the next one opened, and is new');
  for (let i = 0; i < X; i++) p = keepOpened(lesson(p, 100, { crash1: 0.9, snare24: 0.7 }), 100, X);
  assert.equal(state(p, 100, 'crash1').state, 'mastered');
  assert.equal(focusOf(elementStates(p, 100, X)), 'snare24', 'then the one that slipped');
  assert.equal(focusOf(elementStates(master(p, 100, ids(21)), 100, X)), null);
});
