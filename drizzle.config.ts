import { defineConfig } from "drizzle-kit";

// Only `npm run db:generate` uses this file. Migrations are applied by scripts/migrate.mjs (see docs/runbook-aws.md):
// `drizzle-kit migrate` fails silently with the RDS Data API driver.
export default defineConfig({
  dialect: "postgresql",
  schema: "./src/server/db/schema.ts",
  out: "./drizzle",
  driver: "aws-data-api",
  dbCredentials: {
    database: process.env.DB_NAME ?? "wisentry",
    resourceArn: process.env.DB_CLUSTER_ARN ?? "",
    secretArn: process.env.DB_SECRET_ARN ?? "",
  },
});
