// Live check, three calls at most: does the configured Bedrock embedding model answer with vectors of the size the ledger column expects?
// Needs AWS credentials in the environment. Synthetic text only. Run: npm run check:embedder
import { bedrockEmbedder } from "../src/ledger/embed";
import { EMBED_DIM, embedModelId } from "../src/models";

const embed = bedrockEmbedder();
const t0 = Date.now();
const docs = await embed(["Ma commande n'est toujours pas arrivée.", "My order still has not arrived."], "document");
const q = await embed(["where is my parcel"], "query");
const dims = [...docs, ...q].map((v) => v.length);
console.log(JSON.stringify({ model: embedModelId(), expected: EMBED_DIM, dims, ok: dims.every((d) => d === EMBED_DIM), ms: Date.now() - t0 }));
if (!dims.every((d) => d === EMBED_DIM)) process.exit(1);
