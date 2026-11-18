import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { claimDumpName, claimTextRecord, writeClaimDump } from "../src/insights/claim-dump";

const claim = { claimType: "segment", evidenceIds: ["evd_a", "evd_b"], text: "Parents of toddlers want a quieter nightlight.", strength: "strong" as const, kind: "observed" as const, status: "downgraded", reasons: ["low_overlap"] };

describe("insight eval claim text dump", () => {
  it("keeps the claim text with its niche, status and evidence ids", () => {
    const r = claimTextRecord("pets", claim, "unsupported");
    expect(r).toMatchObject({ niche: "pets", text: claim.text, status: "downgraded", evidenceIds: ["evd_a", "evd_b"], reasons: ["low_overlap"], groundedness: "unsupported" });
  });

  it("marks groundedness null when the judge gave no verdict", () => {
    expect(claimTextRecord("pets", claim, undefined).groundedness).toBeNull();
  });

  it("writes one file holding the text, named apart from the summary", () => {
    const dir = mkdtempSync(join(tmpdir(), "claimdump-"));
    try {
      const path = writeClaimDump(dir, "abc1", [claimTextRecord("pets", claim, "supported")]);
      expect(path).toBe(join(dir, claimDumpName("abc1")));
      expect(claimDumpName("abc1")).not.toBe("eval-insights-abc1.json");
      expect(readdirSync(dir)).toEqual([claimDumpName("abc1")]);
      const file = JSON.parse(readFileSync(path, "utf8"));
      expect(file.stamp).toBe("abc1");
      expect(file.claims[0].text).toBe(claim.text);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  it("drops fields it does not know, so nothing else leaks into the file", () => {
    const r = claimTextRecord("pets", { ...claim, secret: "x" } as never, undefined);
    expect(Object.keys(r)).not.toContain("secret");
  });
});
