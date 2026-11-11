export type Session = { userId: string; projectId: string };

/**
 * Fixed development session. Real sign-in is undecided (decision D3), so this runs only in
 * development (allowlist) rather than let every visitor act as the same user.
 */
export function getSession(env: Record<string, string | undefined>): Session {
  const dev = env.DEPLOY_ENV === "development" || (!env.DEPLOY_ENV && env.NODE_ENV === "development");
  if (!dev) throw new Error("The agents gateway has no auth yet and only runs when DEPLOY_ENV=development");
  return { userId: "dev-user", projectId: "dev-project" };
}
