import { generateKeyPairSync, createVerify } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { GSC_SCOPE, getAccessToken, loadGscConfig, signJwt, type GscTransport } from "../src/seo/gsc/auth";

const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const pem = privateKey.export({ type: "pkcs8", format: "pem" }).toString();
const keyJson = JSON.stringify({ type: "service_account", client_email: "svc@proj.iam.gserviceaccount.com", private_key: pem, token_uri: "https://oauth2.googleapis.com/token" });
const b64 = (s: string) => Buffer.from(s, "base64url").toString("utf8");
const key = { clientEmail: "svc@proj.iam.gserviceaccount.com", privateKey: pem, tokenUri: "https://oauth2.googleapis.com/token" };

describe("gsc config", () => {
  it("reports not configured when the env var is missing or empty", () => {
    expect(loadGscConfig({}, () => keyJson)).toEqual({ configured: false, reason: "GSC_KEY_FILE is not set" });
    expect(loadGscConfig({ GSC_KEY_FILE: "  " }, () => keyJson).configured).toBe(false);
  });
  it("reports not configured, without throwing, when the file is unreadable or malformed", () => {
    const missing = loadGscConfig({ GSC_KEY_FILE: "/x/key.json" }, () => { throw new Error("ENOENT secret-path"); });
    expect(missing).toMatchObject({ configured: false });
    const bad = loadGscConfig({ GSC_KEY_FILE: "/x/key.json" }, () => '{"client_email":"a"}');
    expect(bad).toMatchObject({ configured: false });
    expect(JSON.stringify([missing, bad])).not.toContain("secret-path");
  });
  it("reports not configured with the real file reader when compose mounts the folder but the key file is not there yet", () => {
    // compose.yaml mounts ~/.config/wisentry at /run/secrets/wisentry and sets GSC_KEY_FILE to gsc-key.json inside it; the founder adds the file later.
    const dir = mkdtempSync(join(tmpdir(), "gsc-mount-"));
    const read = (p: string) => readFileSync(p, "utf8");
    const missing = loadGscConfig({ GSC_KEY_FILE: join(dir, "gsc-key.json") }, read);
    expect(missing).toEqual({ configured: false, reason: "GSC_KEY_FILE does not point to a readable JSON file" });
    mkdirSync(join(dir, "as-dir.json")); // a folder where the file should be (EISDIR)
    expect(loadGscConfig({ GSC_KEY_FILE: join(dir, "as-dir.json") }, read)).toMatchObject({ configured: false });
    expect(JSON.stringify(missing)).not.toContain(dir);
  });
  it("loads a valid key", () => {
    const c = loadGscConfig({ GSC_KEY_FILE: "/x/key.json" }, () => keyJson);
    expect(c).toMatchObject({ configured: true, key: { clientEmail: "svc@proj.iam.gserviceaccount.com" } });
  });
});

describe("gsc jwt and token", () => {
  it("signs an RS256 JWT with the readonly scope that verifies against the public key", () => {
    const jwt = signJwt(key, 1_700_000_000);
    const [h, c, s] = jwt.split(".");
    expect(JSON.parse(b64(h))).toEqual({ alg: "RS256", typ: "JWT" });
    expect(JSON.parse(b64(c))).toEqual({ iss: key.clientEmail, scope: GSC_SCOPE, aud: key.tokenUri, iat: 1_700_000_000, exp: 1_700_003_600 });
    expect(createVerify("RSA-SHA256").update(`${h}.${c}`).verify(publicKey, Buffer.from(s, "base64url"))).toBe(true);
  });
  it("exchanges the JWT for a token through the transport", async () => {
    const calls: { url: string; body?: string }[] = [];
    const t: GscTransport = async (r) => { calls.push(r); return { status: 200, body: JSON.stringify({ access_token: "tok", expires_in: 3599 }) }; };
    expect(await getAccessToken(key, t, 1_700_000_000)).toBe("tok");
    expect(calls[0].url).toBe(key.tokenUri);
    expect(calls[0].body).toContain("grant_type=urn%3Aietf%3Aparams%3Aoauth%3Agrant-type%3Ajwt-bearer");
  });
  it("fails with a status-only message that holds no token or key", async () => {
    const t: GscTransport = async () => ({ status: 400, body: JSON.stringify({ error: "invalid_grant", error_description: "leak-me" }) });
    const err = await getAccessToken(key, t, 1).then(() => new Error("did not reject"), (e: Error) => e);
    expect(err).toBeInstanceOf(Error);
    expect(err.message).toContain("400");
    expect(err.message).not.toContain("leak-me");
    expect(err.message).not.toContain("PRIVATE KEY");
  });
});
