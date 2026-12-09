import { describe, expect, it } from "vitest";
import { InMemoryStore } from "@mastra/core/storage";
import { createHonoServer } from "@mastra/deployer/server";
import { buildMastra } from "../src/mastra/factory";
import { assertRegistry, type RegistryEntry } from "../src/registry";
import { mockModel } from "./helpers/mock-model";

/**
 * H23: `@mastra/mcp` is installed for a later MCP client only. Mastra serves its built-in MCP server at `/api/mcp` once that package
 * is installed (under `mastra dev`, and in production whenever `server.auth` is set, which ours is), so the factory sets
 * `server.mcp.enabled: false`. Connecting any MCP server needs another founder yes. No network: the Hono app answers in process.
 */
const TOKEN = "t".repeat(32);
const authed = { authorization: `Bearer ${TOKEN}`, "x-wisentry-user": "founder-1" };
const MCP_PATHS = [
  "/api/mcp",
  "/api/mcp/builtin",
  "/api/mcp/v0/servers",
  "/api/mcp/any-id/mcp",
  "/api/mcp/any-id/sse",
  "/api/mcp/any-id/tools",
  "/api/mcp/any-id/tools/t/execute",
  // Stored MCP client configs (the editor): a POST here would save a server to connect to.
  "/api/stored/mcp-clients",
  "/api/stored/mcp-clients/any-id",
  "/api/stored/mcp-clients/any-id/versions",
];

const mastra = () => buildMastra({ storage: new InMemoryStore() as never, model: mockModel("ok").model, internalToken: TOKEN });

describe("MCP is off (H23)", () => {
  it("the server config switches the built-in MCP server off", () => {
    expect(mastra().getServer()?.mcp?.enabled).toBe(false);
  });

  it("registers no MCP server on the Mastra instance", () => {
    expect(Object.keys(mastra().listMCPServers() ?? {})).toEqual([]);
  });

  for (const isDev of [false, true]) {
    it(`every MCP route answers 404 with a valid token (${isDev ? "dev" : "production"} server)`, async () => {
      const app = await createHonoServer(mastra(), { tools: {}, isDev, studio: false });
      for (const path of MCP_PATHS) {
        for (const method of ["GET", "POST"]) {
          const res = await app.request(path, { method, headers: { ...authed, "content-type": "application/json", accept: "application/json, text/event-stream" }, ...(method === "POST" ? { body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }) } : {}) });
          expect(res.status, `${method} ${path}`).toBe(404);
        }
      }
    });
  }

  it("the health route still answers, so the 404s above are not a dead server", async () => {
    const app = await createHonoServer(mastra(), { tools: {}, isDev: false, studio: false });
    expect((await app.request("/health")).status).toBe(200);
  });

  it("the registry still refuses an mcp_server entry that is switched on", () => {
    const mcp: RegistryEntry = {
      id: "some-mcp", kind: "mcp_server", name: "Some MCP", description: "an MCP server", risk: ["read_public"], terms: "needs_review",
      envNames: [], hosts: [], access: "read", runTypes: ["internal_test"], classes: "all", enabled: () => true,
    };
    expect(() => assertRegistry([mcp], {})).toThrow(/mcp_server switched on/);
    expect(() => assertRegistry([{ ...mcp, enabled: () => false }], {}, [])).not.toThrow();
  });
});
