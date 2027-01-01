/** Random choices that come out the same on every run, so that a failure can be repeated. */
export function random(seed: number) {
  let state = seed;
  const next = () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const upTo = (n: number) => Math.floor(next() * n);
  const pick = <T>(list: readonly T[]): T => list[upTo(list.length)]!;
  const LETTERS = ['a', 'B', '7', ' ', '-', '_', '.', '/', '\\', '"', "'", '<', '>', '&', '%', '#', '?', '{', '}', '[', ']', '$', '\n', '\t', '\r\n', '\u0000', 'é', 'ש', '日', '🦄', '👩‍🚀', '\u202e', '%E0%A4%A', '&amp;', '</script>', '-->', '<!--', ']]>'];
  const text = (max = 12) => Array.from({ length: upTo(max) }, () => pick(LETTERS)).join('');
  /** Damage some bytes, cut the file short or repeat a part of it. */
  const damage = (data: Uint8Array): Uint8Array => {
    const out = data.slice();
    const way = upTo(4);
    if (way === 0) return out.slice(0, upTo(out.length));
    for (let i = 0; i < 1 + upTo(way === 1 ? 3 : 60); i++) out[upTo(way === 3 ? Math.min(600, out.length) : out.length)] = pick([0, 255, 128, upTo(256)]);
    return out;
  };
  /** Any value that JSON can hold. */
  const json = (depth = 3): unknown => pick([() => text(), () => upTo(1e6) / 7, () => -upTo(9), () => null, () => true, () => pick(['#ff0000', 'red', '{a.b}', 'rgb(1 2 3)']), ...(depth ? [() => Array.from({ length: upTo(4) }, () => json(depth - 1)), () => Object.fromEntries(Array.from({ length: upTo(5) }, () => [pick(['a', 'b', '$value', 'value', 'r', 'g', 'valuesByMode', 'meta', 'variables', 'colorSpace', 'components', 'type', '__proto__', text(3)]), json(depth - 1)]))] : [])])();
  return { next, upTo, pick, text, damage, json };
}
