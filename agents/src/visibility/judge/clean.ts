const MAX_CHARS = 20_000;

/** Markdown links, `[1]` citation markers, HTML tags and emphasis marks are noise for the judge. Offsets map back to the original text. */
export function cleanAnswer(original: string): { clean: string; toOriginal(i: number): number } {
  const drop: [number, number][] = [];
  for (const m of original.matchAll(/\[([^\]\n]{1,200})\]\((https?:\/\/[^)\s]{1,2000})\)/g)) {
    const i = m.index ?? 0;
    drop.push([i, i + 1], [i + 1 + m[1].length, i + m[0].length]);
  }
  for (const re of [/\[\d{1,3}\]/g, /<\/?[a-zA-Z][^>]{0,200}>/g, /[*`]+/g, /^#{1,6}[ \t]+/gm]) for (const m of original.matchAll(re)) drop.push([m.index ?? 0, (m.index ?? 0) + m[0].length]);
  drop.sort((a, b) => a[0] - b[0]);
  let out = "";
  const map: number[] = [];
  let di = 0;
  let skipUntil = 0;
  for (let i = 0; i < original.length && out.length < MAX_CHARS; i++) {
    while (di < drop.length && drop[di][0] <= i) { skipUntil = Math.max(skipUntil, drop[di][1]); di++; }
    if (i < skipUntil) continue;
    out += original[i];
    map.push(i);
  }
  map.push(original.length);
  return { clean: out, toOriginal: (i) => map[Math.max(0, Math.min(i, map.length - 1))] };
}
