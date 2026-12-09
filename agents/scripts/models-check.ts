// Live check of the free model chains: one call per id with the fixed prompt "Reply with OK.", free models only. Run: npm run models:check [-- --all]
// Default: each chain's first model. --all: every member (about 17 calls, which is a third of OpenRouter's 50 free requests a day).
// Needs MODEL_PROVIDER_MODE=free and the provider keys in the environment. Prints ids and a status only, never a key or a reply.
import { z } from "zod";
import { isFreeMode } from "../src/free-models";
import { checkModels, idsToCheck, routerProbe } from "../src/models-check";

const args = z.array(z.enum(["--all"])).parse(process.argv.slice(2));
if (!isFreeMode()) {
  console.error("models:check runs in free mode only (MODEL_PROVIDER_MODE=free); Bedrock is never called here.");
  process.exit(2);
}
const results = await checkModels({ ids: idsToCheck(process.env, { all: args.includes("--all") }), probe: routerProbe });
const dead = results.filter((r) => r.status === "dead").map((r) => r.id);
console.log(JSON.stringify({ msg: "models.check summary", alive: results.filter((r) => r.status === "alive").length, total: results.length, dead }));
if (dead.length) process.exit(1);
