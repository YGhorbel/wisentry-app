import type pg from "pg";

/** A magic-link user id (app.users.id): `u_` and 22 base64url characters. Only POST /auth/redeem creates a project for one. */
export const SIGNIN_USER_ID = /^u_[A-Za-z0-9_-]{22}$/;

/**
 * D3 sign-in storage: users by email and one-time login tokens, kept as a sha256 hash only.
 * Every method takes `now` so expiry is testable; nothing here logs.
 */
export interface SigninStore {
  /** Drops this email's spent and expired tokens, then stores the hash unless `maxOpen` open tokens already exist. False when over the cap. */
  addToken(t: { email: string; hash: string; expiresAt: Date; now: Date; maxOpen: number }): Promise<boolean>;
  /** Spends an open, unexpired token in one step and returns its email; null for an unknown, spent or expired token. */
  spend(hash: string, now: Date): Promise<string | null>;
  /** Spends every open token for this email (after a sign-in, older links stop working). */
  spendAll(email: string, now: Date): Promise<void>;
  /** The user id for this email, created as `newId` when there is none yet. The first id wins a race. */
  userFor(email: string, newId: string): Promise<string>;
  /** True while this user id has an app.users row (project deletion removes it, D3b). */
  hasUser(userId: string): Promise<boolean>;
  /** The account email of this user id, set only by a redeemed magic link (so it is verified); undefined for an unknown id. A8 digest only. */
  emailOf(userId: string): Promise<string | undefined>;
}

type Row = { email: string; expiresAt: Date; usedAt?: Date };

export function memorySigninStore(): SigninStore & { dump(): unknown } {
  const tokens = new Map<string, Row>();
  const users = new Map<string, string>();
  const open = (r: Row, now: Date) => !r.usedAt && r.expiresAt > now;
  return {
    async addToken({ email, hash, expiresAt, now, maxOpen }) {
      for (const [h, r] of tokens) if (r.email === email && !open(r, now)) tokens.delete(h);
      if ([...tokens.values()].filter((r) => r.email === email && open(r, now)).length >= maxOpen) return false;
      tokens.set(hash, { email, expiresAt });
      return true;
    },
    async spend(hash, now) {
      const r = tokens.get(hash);
      if (!r || !open(r, now)) return null;
      r.usedAt = now;
      return r.email;
    },
    async spendAll(email, now) { for (const r of tokens.values()) if (r.email === email && !r.usedAt) r.usedAt = now; },
    async userFor(email, newId) { if (!users.has(email)) users.set(email, newId); return users.get(email)!; },
    async hasUser(userId) { return [...users.values()].includes(userId); },
    async emailOf(userId) { for (const [e, id] of users) if (id === userId) return e; return undefined; },
    dump: () => ({ tokens: [...tokens.entries()], users: [...users.entries()] }),
  };
}

export function pgSigninStore(pool: pg.Pool): SigninStore {
  return {
    async addToken({ email, hash, expiresAt, now, maxOpen }) {
      await pool.query("DELETE FROM app.login_tokens WHERE email = $1 AND (used_at IS NOT NULL OR expires_at <= $2)", [email, now]);
      await pool.query("DELETE FROM app.login_tokens WHERE expires_at < $1::timestamptz - interval '1 day'", [now]); // old rows of anyone, cheap on the index
      const r = await pool.query(
        `INSERT INTO app.login_tokens (token_hash, email, expires_at, created_at) SELECT $1, $2, $3, $4
         WHERE (SELECT count(*) FROM app.login_tokens WHERE email = $2 AND used_at IS NULL AND expires_at > $4) < $5`,
        [hash, email, expiresAt, now, maxOpen],
      );
      return (r.rowCount ?? 0) === 1;
    },
    async spend(hash, now) {
      const r = await pool.query("UPDATE app.login_tokens SET used_at = $2 WHERE token_hash = $1 AND used_at IS NULL AND expires_at > $2 RETURNING email", [hash, now]);
      return r.rows[0]?.email ?? null;
    },
    async spendAll(email, now) { await pool.query("UPDATE app.login_tokens SET used_at = $2 WHERE email = $1 AND used_at IS NULL", [email, now]); },
    async userFor(email, newId) {
      await pool.query("INSERT INTO app.users (id, email) VALUES ($1, $2) ON CONFLICT (email) DO NOTHING", [newId, email]);
      return (await pool.query("SELECT id FROM app.users WHERE email = $1", [email])).rows[0].id;
    },
    async hasUser(userId) { return (await pool.query("SELECT 1 FROM app.users WHERE id = $1", [userId])).rowCount === 1; },
    async emailOf(userId) { return (await pool.query("SELECT email FROM app.users WHERE id = $1", [userId])).rows[0]?.email; },
  };
}
