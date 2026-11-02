// Applies the SQL files in ./drizzle to the Aurora database over the RDS Data API.
// Used instead of `drizzle-kit migrate`, which exits without printing the error when this driver fails.
// Usage: DB_CLUSTER_ARN=... DB_SECRET_ARN=... [DB_NAME=wisentry] npm run db:migrate
import { RDSDataClient } from "@aws-sdk/client-rds-data";
import { drizzle } from "drizzle-orm/aws-data-api/pg";
import { migrate } from "drizzle-orm/aws-data-api/pg/migrator";

const { DB_CLUSTER_ARN, DB_SECRET_ARN, DB_NAME = "wisentry", AWS_REGION = "us-east-1" } = process.env;

const missing = ["DB_CLUSTER_ARN", "DB_SECRET_ARN"].filter((k) => !process.env[k]);
if (missing.length > 0) {
  console.error(`Missing settings: ${missing.join(", ")}. See docs/runbook-aws.md, step 5 of the first-time setup.`);
  process.exit(1);
}

const RESUME_TRIES = 8;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const root = (e) => (e?.cause ? root(e.cause) : e);

const db = drizzle({
  client: new RDSDataClient({ region: AWS_REGION }),
  database: DB_NAME,
  resourceArn: DB_CLUSTER_ARN,
  secretArn: DB_SECRET_ARN,
});

// A paused Aurora answers "DatabaseResumingException" for ~15 s; wait and retry only that.
for (let attempt = 1; ; attempt++) {
  try {
    await migrate(db, { migrationsFolder: "./drizzle" });
    console.log("Migrations are up to date.");
    break;
  } catch (e) {
    const cause = root(e);
    if (cause?.name === "DatabaseResumingException" && attempt < RESUME_TRIES) {
      console.log(`Database is waking up, retrying (${attempt}/${RESUME_TRIES})...`);
      await sleep(3000);
      continue;
    }
    console.error(`Migration failed: ${cause?.name ?? "Error"}: ${cause?.message ?? e}`);
    process.exit(1);
  }
}
