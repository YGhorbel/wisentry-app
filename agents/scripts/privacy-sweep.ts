// One expiry pass over traces, logs and scores older than 30 days. Run: npm run privacy:sweep (DATABASE_URL required). Prints counts only.
import { createStorage } from "../src/mastra/storage";
import { sweepExpired } from "../src/privacy/retention";

const url = process.env.DATABASE_URL?.trim();
if (!url) throw new Error("DATABASE_URL is required");
console.log(JSON.stringify(await sweepExpired(createStorage(url))));
process.exit(0);
