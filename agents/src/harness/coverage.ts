/**
 * H2: finds `createWorkflow({ ... })` calls whose config object has no `options: runRecordOptions(...)`. Pure, reads source text only;
 * tests/harness-coverage.test.ts runs it over src (like guard-coverage). Returns the id expression of each unharnessed workflow.
 */
export function findUnharnessed(source: string): string[] {
  const out: string[] = [];
  const re = /\bcreateWorkflow\(\{/g;
  for (let m = re.exec(source); m; m = re.exec(source)) {
    const open = m.index + m[0].length - 1;
    let depth = 0, end = open;
    for (let i = open; i < source.length; i++) {
      const ch = source[i];
      if (ch === "{") depth++;
      else if (ch === "}" && --depth === 0) { end = i; break; }
    }
    const body = source.slice(open, end + 1);
    if (/\boptions:\s*runRecordOptions\(/.test(body)) continue;
    const id = /\bid:\s*([^,\n}]+)/.exec(body)?.[1]?.trim() ?? "?";
    out.push(id.replace(/^["'`](.*)["'`]$/, "$1"));
  }
  return out;
}
