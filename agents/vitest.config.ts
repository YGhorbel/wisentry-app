import { readdirSync, readFileSync } from "node:fs";
import { defineConfig } from "vitest/config";

// The default 5 s limit is too tight for the first test of a file that imports a heavy module
// while the whole suite runs in parallel (seen locally and likely on CI runners).
const ALL = ["tests/**/*.test.ts"];
const base = { environment: "node" as const, testTimeout: 20_000, hookTimeout: 30_000 };

// Files whose Postgres half is gated on DATABASE_URL share one database. Run in parallel they deadlock on each other's rows and DDL
// (project deletes, the 0040 rollback test), so when a database is set they run one file at a time, after the rest of the suite.
const dbFiles = (): string[] =>
  readdirSync(new URL("./tests/", import.meta.url), { recursive: true, encoding: "utf8" })
    .filter((f) => f.endsWith(".test.ts") && readFileSync(new URL(`./tests/${f}`, import.meta.url), "utf8").includes("process.env.DATABASE_URL"))
    .map((f) => `tests/${f.replaceAll("\\", "/")}`)
    .sort();

const db = process.env.DATABASE_URL?.trim() ? dbFiles() : [];

export default defineConfig({
  test: db.length
    ? {
        ...base,
        projects: [
          { extends: true, test: { name: "unit", include: ALL, exclude: db } },
          { extends: true, test: { name: "pg", include: db, fileParallelism: false, sequence: { groupOrder: 1 } } },
        ],
      }
    : { ...base, include: ALL },
});
