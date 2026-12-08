// Is Search Console connected? Signs in with the key in GSC_KEY_FILE (read-only scope) and runs one Search Analytics query, no paging, no database.
//   GSC_KEY_FILE=/path/to/key.json npm run gsc:status -- [--site sc-domain:wisentry.us] [--days 28]
//   In compose: docker compose exec agents npm run gsc:status
// Prints the status and a row count only: never the key, its path, the account email, a token, the site or a query. It calls Google, so run it only when you mean to.
import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { DEFAULT_GSC_SITE, fetchTransport, loadGscConfig } from "../src/seo/gsc/auth";
import { checkGscConnection } from "../src/seo/gsc/status";

const { values } = parseArgs({ options: { site: { type: "string", default: DEFAULT_GSC_SITE }, days: { type: "string", default: "28" } } });
const days = Number(values.days);
if (!Number.isInteger(days) || days < 1 || days > 480) {
  console.error("usage: gsc:status [--site <property>] [--days 1..480]");
  process.exit(2);
}

const config = loadGscConfig(process.env, (p) => readFileSync(p, "utf8"));
const out = await checkGscConnection({ config, transport: fetchTransport, siteUrl: values.site as string, days });
console.log(`gsc-status: ${JSON.stringify(out)}`);
if (out.status === "error" || out.status === "property_not_accessible") process.exitCode = 1;
