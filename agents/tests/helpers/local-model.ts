import { mkdirSync, mkdtempSync, truncateSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { ARCTIC, MANIFEST_FILE, localModelDir, type Extractor, type LoadExtractor, type LocalEmbedSpec } from "../../src/ledger/local-embed";

const SMALL_SHA = "0".repeat(64);

/**
 * A fake local copy of the model in a new temp folder: every pinned file at its pinned size (sparse, so no disk is used) and a manifest.
 * No real weights: tests load it with a fake extractor. `over` edits the manifest; `skip` leaves a file out.
 */
export function fakeModelRoot(opts: { over?: Record<string, unknown>; skip?: string; badSize?: string } = {}): string {
  const root = mkdtempSync(join(tmpdir(), "wisentry-embed-"));
  const dir = localModelDir(root);
  const files: Record<string, { bytes: number; sha256: string }> = {};
  for (const [name, pin] of Object.entries(ARCTIC.files)) {
    const bytes = pin?.bytes ?? 64;
    files[name] = { bytes, sha256: pin?.sha256 ?? SMALL_SHA };
    if (name === opts.skip) continue;
    const f = join(dir, name);
    mkdirSync(dirname(f), { recursive: true });
    writeFileSync(f, "");
    truncateSync(f, name === opts.badSize ? bytes - 1 : bytes);
  }
  mkdirSync(dir, { recursive: true });
  const manifest = { repo: ARCTIC.repo, revision: ARCTIC.revision, dtype: ARCTIC.dtype, dims: ARCTIC.dims, files, downloadedAt: "2026-11-19T00:00:00.000Z", ...opts.over };
  writeFileSync(join(dir, MANIFEST_FILE), JSON.stringify(manifest));
  return root;
}

/** A fake extractor loader: deterministic unit vectors of `dims` from the text, and a record of loads and calls. */
export function fakeLoader(dims: number = ARCTIC.dims): LoadExtractor & { loads: string[]; calls: string[][]; fail: number } {
  const loads: string[] = [];
  const calls: string[][] = [];
  const ex: Extractor = async (texts) => {
    calls.push(texts);
    return texts.map((t) => {
      let h = 2166136261;
      for (const ch of t) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
      const v = Array.from({ length: dims }, (_, i) => Math.sin(((h >>> 0) % 9973) * (i + 1)));
      const n = Math.hypot(...v) || 1;
      return v.map((x) => x / n);
    });
  };
  const load = (async (root: string, _spec?: LocalEmbedSpec) => {
    loads.push(root);
    if (load.fail > 0) { load.fail--; throw new TypeError("no such file"); }
    return ex;
  }) as LoadExtractor & { loads: string[]; calls: string[][]; fail: number };
  return Object.assign(load, { loads, calls, fail: 0 });
}
