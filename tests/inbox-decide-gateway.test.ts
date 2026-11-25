import { describe, expect, it, vi } from "vitest";
import { currentIdentity } from "@/server/agents/identity";
import { handleInbox } from "@/server/agents/inbox";

/** Queue 6 item 2 (Q16): the decide path of the inbox gateway, with identity behind one swappable function. */
const config = { baseUrl: "http://agents", token: "t".repeat(32), timeoutMs: 1000 };
const dev = { DEPLOY_ENV: "development" };
const ID = "inb_abcdefghij0123456789";
const noLimit = { hit: () => true } as never;
const post = (body: unknown) => new Request(`http://localhost/api/inbox/${ID}/decide`, { method: "POST", headers: { origin: "http://localhost" }, body: JSON.stringify(body) });
const headersOf = (f: ReturnType<typeof vi.fn>) => (f.mock.calls[0] as unknown as [string, { headers: Record<string, string> }])[1].headers;

describe("inbox decide gateway", () => {
  it("the default identity is the fixed dev session in development, and nobody elsewhere", async () => {
    expect(await currentIdentity(post({}), dev)).toEqual({ userId: "dev-user", projectId: "dev-project" });
    expect(await currentIdentity(post({}), { DEPLOY_ENV: "production" })).toBeNull();
  });
  it("sends who answers from the identity function, never from the browser", async () => {
    const fetchFn = vi.fn(async () => Response.json({ status: "approved" }));
    const identity = vi.fn(async () => ({ userId: "user-7", projectId: "proj-7" }));
    const res = await handleInbox(post({ action: "approve" }), [ID, "decide"], { env: dev, config, fetchFn, limiter: noLimit, identity });
    expect(res.status).toBe(200);
    expect(identity).toHaveBeenCalledTimes(1);
    expect(headersOf(fetchFn)).toMatchObject({ "x-wisentry-user": "user-7", "x-wisentry-project": "proj-7" });
  });
  it("no identity: nothing is forwarded", async () => {
    const fetchFn = vi.fn(async () => Response.json({ status: "approved" }));
    const res = await handleInbox(post({ action: "approve" }), [ID, "decide"], { env: dev, config, fetchFn, limiter: noLimit, identity: async () => null });
    expect(res.status).toBe(404);
    expect(fetchFn).not.toHaveBeenCalled();
  });
  it("passes only the decision status back to the browser", async () => {
    const fetchFn = vi.fn(async () => Response.json({ status: "declined", decidedBy: "dev-user", stack: "x" }));
    const res = await handleInbox(post({ action: "decline" }), [ID, "decide"], { env: dev, config, fetchFn, limiter: noLimit });
    expect(await res.json()).toEqual({ status: "declined" });
  });
  it("a malformed decision body from upstream is hidden", async () => {
    const fetchFn = vi.fn(async () => Response.json({ status: "maybe" }));
    const res = await handleInbox(post({ action: "approve" }), [ID, "decide"], { env: dev, config, fetchFn, limiter: noLimit });
    expect(res.status).toBe(502);
    expect(JSON.stringify(await res.json())).not.toContain("maybe");
  });
});
