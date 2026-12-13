// One-time download of the local free-mode embedder (Snowflake arctic-embed-m-v2.0, int8, about 330 MB) at its pinned revision.
// Writes to LOCAL_EMBED_MODEL_DIR (default agents/.models, gitignored). HF_TOKEN is optional (a read-only token; the model is public).
// No model call, no cost. Run: npm run embedder:download. After it, the server and the smoke script need no network for the model.
import { downloadLocalModel } from "../src/ledger/local-download";
import { localModelRoot } from "../src/ledger/local-embed";

const root = localModelRoot();
const t0 = Date.now();
const m = await downloadLocalModel(root, { token: process.env.HF_TOKEN, log: (l) => console.log(l) });
const bytes = Object.values(m.files).reduce((n, f) => n + f.bytes, 0);
console.log(JSON.stringify({ ok: true, root, revision: m.revision, files: Object.keys(m.files).length, bytes, downloadedAt: m.downloadedAt, ms: Date.now() - t0 }));
