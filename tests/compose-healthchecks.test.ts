// @vitest-environment node
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * A9: the agents healthcheck called `wget`, but the agents run image is node:22-bookworm-slim (no wget, no curl), so the check never
 * passed and `docker compose up` never started web. Healthchecks must use a tool every image has: node, or the image's own tool (pg_isready).
 */
const compose = readFileSync(new URL("../compose.yaml", import.meta.url), "utf8");
const service = (name: string, next: string) => compose.slice(compose.indexOf(`\n  ${name}:`), compose.indexOf(`\n  ${next}:`));
const healthTest = (block: string) => block.match(/healthcheck:\s*\n\s+test:\s*(.+)/)?.[1] ?? "";

describe("compose healthchecks (A9)", () => {
  it("the agents run image is a slim Debian image, which has no wget or curl", () => {
    const dockerfile = readFileSync(new URL("../agents/Dockerfile", import.meta.url), "utf8");
    expect(dockerfile).toMatch(/^FROM node:22-bookworm-slim AS run$/m);
  });
  it("no healthcheck calls wget or curl", () => {
    expect(compose).not.toMatch(/healthcheck:\s*\n\s+test:[^\n]*\b(wget|curl)\b/);
  });
  it("agents checks /health with node and fails when the answer is not ok", () => {
    const t = healthTest(service("agents", "fetcher"));
    expect(t).toMatch(/^\["CMD", "node", "-e", /);
    expect(t).toContain("fetch('http://127.0.0.1:4111/health')");
    expect(t).toContain("process.exit(r.ok?0:1)");
    expect(t).toContain(".catch(()=>process.exit(1))");
  });
  it("web waits for a healthy agents service", () => {
    expect(service("web", "mailpit")).toMatch(/agents: \{ condition: service_healthy \}/);
  });
});
