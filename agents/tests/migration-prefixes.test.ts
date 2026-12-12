import { readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";

// agents/scripts/migrate.ts applies every .sql file once, in sorted filename order, keyed by the full filename.
// Two files sharing a number prefix still apply, but their order then depends on the rest of the name, which is
// easy to get wrong. The two pairs below already shipped and are recorded in app.schema_migrations by full name,
// so renaming them would re-run them. They stay; any new duplicate fails this test (research report #260).
const KNOWN_DUPLICATES: Record<string, readonly string[]> = {
  "0040": ["0040_embed_space.sql", "0040_signin.sql"],
  "0046": ["0046_crawl_page_cap.sql", "0046_eval_free_label.sql"],
};

const files = readdirSync(new URL("../migrations/", import.meta.url)).filter((n) => n.endsWith(".sql")).sort();

describe("migration filenames", () => {
  it("every file starts with a four-digit number and an underscore", () => {
    expect(files.filter((f) => !/^\d{4}_[a-z0-9_]+\.sql$/.test(f))).toEqual([]);
  });

  it("no new duplicate number prefix (the two known pairs stay as they are)", () => {
    const byPrefix = new Map<string, string[]>();
    for (const f of files) byPrefix.set(f.slice(0, 4), [...(byPrefix.get(f.slice(0, 4)) ?? []), f]);
    const dupes = [...byPrefix].filter(([, names]) => names.length > 1);
    expect(Object.fromEntries(dupes)).toEqual(KNOWN_DUPLICATES);
  });
});
