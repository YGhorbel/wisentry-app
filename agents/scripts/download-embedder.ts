// One-time download of the local free-mode embedder chosen by LOCAL_EMBED_MODEL (default arctic: Snowflake arctic-embed-m-v2.0, int8, about
// 330 MB; qwen3: Qwen3-Embedding-0.6B q8, about 614 MB, refused until its files are pinned) at its pinned revision.
// Writes to LOCAL_EMBED_MODEL_DIR (default agents/.models, gitignored). HF_TOKEN is optional (a read-only token; the models are public).
// No model call, no cost. Run: npm run embedder:download. After it, the server and the smoke script need no network for the model.
import { downloadLocalModel } from "../src/ledger/local-download";
import { localEmbedSpec, localModelRoot } from "../src/ledger/local-embed";

const spec = localEmbedSpec();
const root = localModelRoot();
const t0 = Date.now();
const m = await downloadLocalModel(root, { spec, token: process.env.HF_TOKEN, log: (l) => console.log(l) });
const bytes = Object.values(m.files).reduce((n, f) => n + f.bytes, 0);
console.log(JSON.stringify({ ok: true, model: spec.key, root, revision: m.revision, files: Object.keys(m.files).length, bytes, downloadedAt: m.downloadedAt, ms: Date.now() - t0 }));
