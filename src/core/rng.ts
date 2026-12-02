export type Rng = () => number;

/** Small seeded generator (mulberry32) so lessons can be reproduced. */
export function makeRng(seed: number): Rng {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const randomSeed = (): number => Math.floor(Math.random() * 2 ** 32);

export function pick<T>(rng: Rng, items: readonly T[], weight: (item: T) => number = () => 1): T {
  if (!items.length) throw new Error('pick from empty list');
  const weights = items.map((i) => Math.max(0.0001, weight(i)));
  let r = rng() * weights.reduce((a, b) => a + b, 0);
  for (let i = 0; i < items.length; i++) {
    r -= weights[i]!;
    if (r <= 0) return items[i]!;
  }
  return items.at(-1)!;
}
