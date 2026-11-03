/** Fixed choices from docs/superpowers/specs/2026-11-02-waitlist-backend-design.md. */
export const SETTINGS = {
  domain: "wisentry.us",
  region: "us-east-1",
  // GitHub puts permanent IDs in the sign-in token's subject for this repo (not just the name), so a renamed or
  // re-created repo cannot take over the role. Find yours: gh api repos/Wisentry/wisentry-app/actions/oidc/customization/sub
  githubSubjectPrefix: "repo:Wisentry@347864243/wisentry-app@1437614038",
  sesFrom: "Wisentry <hello@wisentry.us>",
  sesReplyTo: "yassineghorbel877@gmail.com",
  dbName: "wisentry",
  appSecretName: "wisentry/app",
} as const;
