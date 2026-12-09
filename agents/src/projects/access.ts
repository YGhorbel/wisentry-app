import { registerApiRoute } from "@mastra/core/server";
import { logFailure } from "../brief/log";
import { hasValidToken, resolveTrustedIdentity, resolveTrustedUser } from "../auth";
import { SIGNIN_USER_ID } from "../signin/store";
import type { ProjectStore } from "./store";

/** The privacy terms version a founder must accept before a run starts. The text itself is a placeholder until the founder writes it. */
export const CONSENT_VERSION = "2026-11-16";
export const CONSENT_TEXT = "[PLACEHOLDER: privacy terms]";

/**
 * The project's owner accepted the current terms (and has not withdrawn): the same store read as the START_ROUTES gate below, keyed by the
 * owner, whom the gate has already matched to the caller. Read-only. A consent for an older version reads as missing. The first run uses it
 * for the kick, the class confirm and its status read.
 */
export const ownerConsented = (store: Pick<ProjectStore, "owner" | "hasConsent">) => async (projectId: string): Promise<boolean> => {
  const owner = await store.owner(projectId);
  return !!owner && store.hasConsent(owner, "privacy", CONSENT_VERSION);
};

/** Routes that start work and so need consent. Everything else (reads, consent, data requests) works without it. */
export const START_ROUTES: Array<{ method: string; path: RegExp }> = [
  { method: "POST", path: /^\/onboarding\/turn$/ },
  { method: "POST", path: /^\/reports$/ },
  { method: "POST", path: /^\/visibility\/run$/ },
  { method: "POST", path: /^\/insights\/explore$/ },
  { method: "POST", path: /^\/visibility\/seed$/ },
  { method: "POST", path: /^\/monitor\/run$/ },
  { method: "POST", path: /^\/seo\/gsc\/pull$/ }, // a lease, a Google call and a write
  { method: "POST", path: /^\/seo\/prompt-research\/refresh$/ }, // writes match rows (and candidates when enabled) for the project
  { method: "POST", path: /^\/seo\/gsc\/match$/ }, // writes match rows for the project, under a lease
  { method: "POST", path: /^\/seo\/prompt-candidates$/ }, // writes disabled candidate prompts for the project, under a lease
  { method: "POST", path: /^\/seo\/crawl$/ }, // a lease and live requests to the project's own site
  { method: "PUT", path: /^\/projects\/site$/ }, // writes the site settings; a property is checked against Google
  { method: "POST", path: /^\/projects\/class$/ }, // C4: opens a class change approval
  { method: "POST", path: /^\/projects\/first-run\/class$/ }, // A3 x C4: sets the class (or, on {retry: true}, keeps it) and starts the first run
  { method: "POST", path: /^\/inbox\/[^/]+\/decide$/ }, // approving resumes a paid run
];

/** The only Mastra built-in routes the Next gateway calls (the development hello agent). */
export const GATEWAY_API: Array<{ method: string; path: RegExp }> = [{ method: "POST", path: /^\/api\/agents\/hello\/generate$/ }];

export type AccessDeps = {
  store: ProjectStore; internalToken: string;
  /** Development only: an unknown project is created for the first user who names it. Production projects are created by sign-up. */
  autoCreate: boolean;
  /** Called after a founder accepts the terms, with their project id: scheduled work (Listener, visibility, monitor) is created here. */
  onConsented?: (projectId: string) => Promise<void>;
  /** Development only: the fixed dev user has already accepted the terms. */
  devConsentUser?: string;
  /** Studio (development) may use Mastra's own routes. */
  studio: boolean;
  now?: () => Date;
};

type C = { req: { url: string; method: string; header(n: string): string | undefined }; json(b: unknown, s?: number): Response };

/**
 * One middleware for every route: ownership (a user only reaches a project they own, and a project they do not own looks like it does not exist),
 * consent (run-starting routes), and a closed door on Mastra's built-in workflow routes, which take the project id from the request body (finding 67a).
 * It never sees a body, so identity can only come from the gateway's headers.
 */
export function createAccessMiddleware(deps: AccessDeps) {
  return async (c: C, next: () => Promise<void>): Promise<Response | void> => {
    const path = new URL(c.req.url).pathname;
    if (path === "/health") return next();
    // The router decodes %xx before it matches, so "/api/%77orkflows" would reach a route this check never saw. No route of ours has an encoded path or an empty segment.
    if (path.includes("%") || path.includes("//")) return c.json({ error: "Invalid request" }, 400);
    const auth = c.req.header("authorization");
    if (path.startsWith("/api/")) {
      // Mastra's own routes (workflows, agents, tools, traces, logs, memory, scores, a2a, chat) take their project from a request body or read every project's data.
      // The gateway uses exactly one of them; everything else is for Studio in development.
      if (hasValidToken(auth, deps.internalToken) && !deps.studio && !GATEWAY_API.some((r) => r.method === c.req.method && r.path.test(path))) return c.json({ error: "Forbidden" }, 403);
      return next();
    }
    const user = resolveTrustedUser(auth, c.req.header("x-wisentry-user"), deps.internalToken);
    if (!user || path === "/consent") return next(); // no identity: the route answers 403 itself
    if (deps.devConsentUser && user === deps.devConsentUser && !(await deps.store.hasConsent(user, "privacy", CONSENT_VERSION))) await deps.store.grantConsent(user, "privacy", CONSENT_VERSION, (deps.now ?? (() => new Date()))());
    const id = resolveTrustedIdentity(auth, c.req.header("x-wisentry-user"), c.req.header("x-wisentry-project"), deps.internalToken);
    if (!id) return next();
    let owner = await deps.store.owner(id.projectId);
    // A magic-link user's project is made only by sign-in (/auth/redeem): an old session of a deleted founder must not bring it back (D3b).
    if (!owner && deps.autoCreate && !SIGNIN_USER_ID.test(id.userId)) owner = await deps.store.claim(id.projectId, id.userId);
    if (owner !== id.userId) return c.json({ error: "Not found" }, 404);
    if (START_ROUTES.some((r) => r.method === c.req.method && r.path.test(path)) && !(await deps.store.hasConsent(id.userId, "privacy", CONSENT_VERSION))) return c.json({ error: "consent_required", version: CONSENT_VERSION }, 403);
    return next();
  };
}

/**
 * POST /projects/ensure: the founder's one project in v1, `proj-<user id>`, created for them if it does not exist (sign-up in production, where nothing else
 * creates a project). The gateway calls it once, after a successful sign-in. A project that exists under another owner is never handed out.
 */
export function createProjectRoutes(deps: Pick<AccessDeps, "store" | "internalToken">) {
  return [registerApiRoute("/projects/ensure", { method: "POST", handler: async (c) => {
    const user = resolveTrustedUser(c.req.header("authorization"), c.req.header("x-wisentry-user"), deps.internalToken);
    if (!user) return c.json({ error: "Forbidden" }, 403);
    const projectId = `proj-${user}`;
    if (projectId.length > 64) return c.json({ error: "Invalid request" }, 400); // a project id must fit the identity header rule
    // Sign-in (/auth/redeem) makes a magic-link user's project; here it is only found, so a deleted founder cannot bring it back (D3b).
    const owner = SIGNIN_USER_ID.test(user) ? await deps.store.owner(projectId) : await deps.store.claim(projectId, user);
    return owner === user ? c.json({ projectId }) : c.json({ error: "Not found" }, 404);
  } })];
}

/** GET /consent shows the terms and whether this user accepted; POST accepts the current version; DELETE withdraws. */
export function createConsentRoutes(deps: Pick<AccessDeps, "store" | "internalToken" | "now" | "onConsented">) {
  const user = (c: C) => resolveTrustedUser(c.req.header("authorization"), c.req.header("x-wisentry-user"), deps.internalToken);
  const now = () => (deps.now ?? (() => new Date()))();
  return [
    registerApiRoute("/consent", { method: "GET", handler: async (c) => {
      const u = user(c as unknown as C); if (!u) return c.json({ error: "Forbidden" }, 403);
      return c.json({ kind: "privacy", version: CONSENT_VERSION, text: CONSENT_TEXT, accepted: await deps.store.hasConsent(u, "privacy", CONSENT_VERSION) });
    } }),
    registerApiRoute("/consent", { method: "POST", handler: async (c) => {
      const u = user(c as unknown as C); if (!u) return c.json({ error: "Forbidden" }, 403);
      const body = (await c.req.json().catch(() => null)) as { version?: unknown } | null;
      if (body?.version !== CONSENT_VERSION) return c.json({ error: "Invalid request" }, 400); // accepting an old version is refused
      await deps.store.grantConsent(u, "privacy", CONSENT_VERSION, now());
      if (deps.onConsented) await deps.onConsented(`proj-${u}`).catch((e) => logFailure("consent.onConsented", e));
      return c.json({ accepted: true, version: CONSENT_VERSION });
    } }),
    registerApiRoute("/consent", { method: "DELETE", handler: async (c) => {
      const u = user(c as unknown as C); if (!u) return c.json({ error: "Forbidden" }, 403);
      await deps.store.withdrawConsent(u, "privacy", now());
      return c.json({ accepted: false });
    } }),
  ];
}
