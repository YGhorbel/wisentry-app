import { defineConfig } from "drizzle-kit";

// Migrations run from the owner's machine over the RDS Data API (see docs/runbook-aws.md).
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
