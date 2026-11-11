// Validates hand-written expected Briefs: schema, and every quote must be on the saved page.
// Usage: npm run check:expected [-- id1 id2 ...]
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { cleanHtml, cleanRendered } from "../src/brief/clean";
import { verifyQuotes } from "../src/brief/pipeline";
import { ExtractionSchema } from "../src/brief/schema";

const dir = new URL("../fixtures/real-sites/", import.meta.url);
const ids = process.argv.slice(2).filter((a) => !a.startsWith("-"));
const targets = ids.length ? ids : readdirSync(new URL("expected/", dir)).filter((f) => f.endsWith(".json")).map((f) => f.replace(".json", ""));
let bad = 0;
for (const id of targets) {
  const snap = new URL(`snapshots/${id}.json`, dir);
  const exp = new URL(`expected/${id}.json`, dir);
  if (!existsSync(snap) || !existsSync(exp)) { console.log(`${id}: MISSING file`); bad++; continue; }
  // A JS-shell site is judged on the rendered text when a rendered snapshot exists.
  const renderedFile = new URL(`snapshots/${id}.rendered.json`, dir);
  const plain = cleanHtml(JSON.parse(readFileSync(snap, "utf8")).html);
  const text = plain.jsShell && existsSync(renderedFile) ? (({ html, visibleText }) => cleanRendered(html, visibleText).text)(JSON.parse(readFileSync(renderedFile, "utf8"))) : plain.text;
  const parsed = ExtractionSchema.safeParse(JSON.parse(readFileSync(exp, "utf8")).fields);
  if (!parsed.success) { console.log(`${id}: SCHEMA ${parsed.error.issues.map((i) => i.path.join(".") + " " + i.message).join("; ")}`); bad++; continue; }
  const v = verifyQuotes(parsed.data, text);
  const observed = Object.values(parsed.data).filter((f) => f.status === "observed").length;
  if (v.invented.length) { console.log(`${id}: QUOTE NOT ON PAGE for ${v.invented.join(", ")}`); bad++; } else console.log(`${id}: ok (${observed}/7 observed)`);
}
process.exit(bad ? 1 : 0);
