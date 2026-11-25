import { createHash } from "node:crypto";
import { createWriteStream, mkdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { z } from "zod";
import { ARCTIC, MANIFEST_FILE, localModelDir, manifestSchemaFor, readLocalManifest, type LocalEmbedSpec, type LocalManifest, type Pins } from "./local-embed";

/**
 * The one-time download of the local embedder's files (scripts/download-embedder.ts, or the image build). Never called by the server:
 * at run time the files are only read. Each file comes from the pinned revision; pinned files must match their size and sha256, and the
 * manifest, written last, records every file's size and hash. HF_TOKEN is optional (the model is public) and only ever sent as a header.
 */
export const fileUrl = (name: string, spec: LocalEmbedSpec = ARCTIC): string => `https://huggingface.co/${spec.repo}/resolve/${spec.revision}/${name}`;

const TokenSchema = z.string().regex(/^[A-Za-z0-9_\-.]{8,200}$/, "HF_TOKEN must be a plain token").optional();

export type DownloadOpts = {
  fetch?: typeof fetch;
  /** A read-only Hugging Face token. Optional. */
  token?: string;
  /** The embedder to download (default arctic). */
  spec?: LocalEmbedSpec;
  /** The files and their pins. Tests pass small fakes; the default is the spec's pinned files. */
  files?: Pins;
  now?: () => Date;
  log?: (line: string) => void;
};

async function fetchFile(dir: string, name: string, pin: Pins[string], o: Required<Pick<DownloadOpts, "fetch">> & { token?: string; spec: LocalEmbedSpec }) {
  const dest = join(dir, name);
  const part = `${dest}.part`;
  mkdirSync(dirname(dest), { recursive: true });
  const res = await o.fetch(fileUrl(name, o.spec), { headers: o.token ? { authorization: `Bearer ${o.token}` } : {}, redirect: "follow" });
  if (!res.ok || !res.body) throw new Error(`download of ${name} failed (HTTP ${res.status})`);
  const hash = createHash("sha256");
  let bytes = 0;
  const count = new Transform({ transform(chunk: Buffer, _enc, done) { hash.update(chunk); bytes += chunk.length; done(null, chunk); } });
  try {
    await pipeline(Readable.fromWeb(res.body as import("node:stream/web").ReadableStream), count, createWriteStream(part));
    const sha256 = hash.digest("hex");
    if (pin && (pin.bytes !== bytes || pin.sha256 !== sha256)) throw new Error(`${name} does not match its pin (got ${bytes} bytes)`);
    renameSync(part, dest);
    return { bytes, sha256 };
  } finally {
    rmSync(part, { force: true });
  }
}

/** Downloads a complete, checked copy under `root` (the LOCAL_EMBED_MODEL_DIR layout), or returns the copy already there. */
export async function downloadLocalModel(root: string, opts: DownloadOpts = {}): Promise<LocalManifest> {
  const spec = opts.spec ?? ARCTIC;
  const files = opts.files ?? spec.files;
  if (Object.keys(files).length === 0) throw new Error(`${spec.key} has no pinned files yet`);
  const have = readLocalManifest(root, files, spec);
  if (have) return have;
  const token = TokenSchema.parse(opts.token?.trim() || undefined);
  const dir = localModelDir(root, spec);
  const got: LocalManifest["files"] = {};
  for (const [name, pin] of Object.entries(files)) {
    got[name] = await fetchFile(dir, name, pin, { fetch: opts.fetch ?? fetch, token, spec });
    opts.log?.(`${name}: ${got[name]!.bytes} bytes, sha256 ${got[name]!.sha256}`);
  }
  const manifest: LocalManifest = manifestSchemaFor(spec).parse({ repo: spec.repo, revision: spec.revision, dtype: spec.dtype, dims: spec.dims, files: got, downloadedAt: (opts.now ?? (() => new Date()))().toISOString() });
  const path = join(dir, MANIFEST_FILE);
  writeFileSync(`${path}.part`, `${JSON.stringify(manifest, null, 2)}\n`);
  renameSync(`${path}.part`, path);
  return manifest;
}
