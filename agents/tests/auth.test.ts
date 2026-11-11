import { describe, expect, it } from "vitest";
import { resolveTrustedUser } from "../src/auth";

const token = "t".repeat(32);

describe("resolveTrustedUser", () => {
  it("trusts the user header only with the right bearer token", () => {
    expect(resolveTrustedUser(`Bearer ${token}`, "user-1", token)).toBe("user-1");
  });
  it("ignores the header without a token", () => {
    expect(resolveTrustedUser(undefined, "user-1", token)).toBeNull();
  });
  it("ignores the header with a wrong token", () => {
    expect(resolveTrustedUser(`Bearer ${"z".repeat(32)}`, "user-1", token)).toBeNull();
    expect(resolveTrustedUser("Bearer short", "user-1", token)).toBeNull();
  });
  it("rejects a missing or malformed user id", () => {
    expect(resolveTrustedUser(`Bearer ${token}`, undefined, token)).toBeNull();
    expect(resolveTrustedUser(`Bearer ${token}`, "a b\nc", token)).toBeNull();
    expect(resolveTrustedUser(`Bearer ${token}`, "x".repeat(200), token)).toBeNull();
  });
});

import { hasValidToken } from "../src/auth";
describe("hasValidToken", () => {
  it("accepts only the exact bearer token", () => {
    expect(hasValidToken(`Bearer ${token}`, token)).toBe(true);
    expect(hasValidToken("Bearer nope", token)).toBe(false);
    expect(hasValidToken(undefined, token)).toBe(false);
  });
});

import { resolveTrustedIdentity } from "../src/auth";
describe("resolveTrustedIdentity", () => {
  const token = "t".repeat(32);
  it("needs the token, a valid user and a valid project", () => {
    expect(resolveTrustedIdentity(`Bearer ${token}`, "dev-user", "dev-project", token)).toEqual({ userId: "dev-user", projectId: "dev-project" });
    expect(resolveTrustedIdentity(undefined, "dev-user", "dev-project", token)).toBeNull();
    expect(resolveTrustedIdentity("Bearer wrong", "dev-user", "dev-project", token)).toBeNull();
    expect(resolveTrustedIdentity(`Bearer ${token}`, "dev-user", undefined, token)).toBeNull();
    expect(resolveTrustedIdentity(`Bearer ${token}`, "dev-user", "../etc", token)).toBeNull();
    expect(resolveTrustedIdentity(`Bearer ${token}`, "bad user!", "dev-project", token)).toBeNull();
  });
});
