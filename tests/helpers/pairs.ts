import { random } from './random.js';

/** A short list of combinations in which every two choices appear together at least once. */
export function allPairs<T extends Record<string, readonly unknown[]>>(choices: T, seed = 7): { [K in keyof T]: T[K][number] }[] {
  const r = random(seed);
  const names = Object.keys(choices);
  const open = new Set<string>();
  const key = (a: number, i: number, b: number, k: number) => `${a}.${i}|${b}.${k}`;
  names.forEach((_, a) => names.slice(a + 1).forEach((_, rest) => {
    const b = a + 1 + rest;
    choices[names[a]!]!.forEach((_, i) => choices[names[b]!]!.forEach((_, k) => open.add(key(a, i, b, k))));
  }));
  const covers = (row: number[]) => row.flatMap((i, a) => row.slice(a + 1).map((k, rest) => key(a, i, a + 1 + rest, k))).filter((pair) => open.has(pair));
  const rows: number[][] = [];
  while (open.size) {
    // Start from a pair that is still missing, fill in the rest at random and keep the best of many tries.
    const [first] = open;
    const [[a, i], [b, k]] = first!.split('|').map((half) => half.split('.').map(Number)) as [[number, number], [number, number]];
    let best: number[] = [];
    let most = -1;
    for (let tries = 0; tries < 60; tries++) {
      const row = names.map((name) => r.upTo(choices[name]!.length));
      row[a] = i;
      row[b] = k;
      const count = covers(row).length;
      if (count > most) [best, most] = [row, count];
    }
    covers(best).forEach((pair) => open.delete(pair));
    rows.push(best);
  }
  return rows.map((row) => Object.fromEntries(row.map((i, a) => [names[a], choices[names[a]!]![i]])) as { [K in keyof T]: T[K][number] });
}
