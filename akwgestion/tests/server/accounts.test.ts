import { describe, expect, it } from "vitest";
import {
  authenticateContext,
  CSRF_COOKIE_NAME,
  hashPassword,
  requireAccount,
  SESSION_COOKIE_NAME,
  verifyPassword,
} from "../../server/accounts";
import type { AccountView } from "@shared/akw";

function account(overrides: Partial<AccountView> = {}): AccountView {
  return {
    id: 1,
    name: "Membre",
    email: "member@example.com",
    role: "operations",
    active: true,
    mustChangePassword: false,
    ...overrides,
  };
}

function request(overrides: Record<string, unknown> = {}) {
  return {
    method: "GET",
    headers: {},
    socket: { remoteAddress: "127.0.0.1" },
    connection: { remoteAddress: "127.0.0.1" },
    ...overrides,
  } as never;
}

function response() {
  const cookies: Array<{
    name: string;
    value: string;
    options: Record<string, unknown>;
  }> = [];
  const cleared: Array<{ name: string; options: Record<string, unknown> }> = [];
  return {
    cookies,
    cleared,
    res: {
      cookie(name: string, value: string, options: Record<string, unknown>) {
        cookies.push({ name, value, options });
        return this;
      },
      clearCookie(name: string, options: Record<string, unknown>) {
        cleared.push({ name, options });
        return this;
      },
    } as never,
  };
}

describe("AKW password primitives", () => {
  it("uses a salted scrypt record and verifies only the original password", async () => {
    const first = await hashPassword("mot-de-passe-test-1");
    const second = await hashPassword("mot-de-passe-test-1");

    expect(first).toMatch(/^scrypt\$N=32768,r=8,p=1\$[^$]+\$[^$]+$/);
    expect(second).not.toBe(first);
    await expect(verifyPassword("mot-de-passe-test-1", first)).resolves.toBe(
      true
    );
    await expect(verifyPassword("mot-de-passe-test-2", first)).resolves.toBe(
      false
    );
    await expect(
      verifyPassword("mot-de-passe-test-1", "invalid-hash")
    ).resolves.toBe(false);
  });

  it("rejects passwords outside the contractual length range", async () => {
    await expect(hashPassword("trop-court")).rejects.toThrow();
    await expect(hashPassword("x".repeat(129))).rejects.toThrow();
  });
});

describe("AKW authorization", () => {
  it("allows principal everywhere and applies read/write role boundaries", () => {
    const principal = account({ role: "principal" });
    expect(requireAccount(principal, "team", true)).toEqual(principal);
    expect(
      requireAccount(account({ role: "operations" }), "operations", true).role
    ).toBe("operations");
    expect(() =>
      requireAccount(account({ role: "operations" }), "finance", true)
    ).toThrow();
    expect(
      requireAccount(account({ role: "finance" }), "operations", false).role
    ).toBe("finance");
    expect(
      requireAccount(account({ role: "lecture" }), "all", false).role
    ).toBe("lecture");
    expect(() =>
      requireAccount(account({ role: "lecture" }), "all", true)
    ).toThrow();
  });

  it("blocks suspended and first-login accounts on protected procedures", () => {
    expect(() =>
      requireAccount(account({ active: false }), "all", false)
    ).toThrow("suspendu");
    expect(() =>
      requireAccount(account({ mustChangePassword: true }), "all", false)
    ).toThrow("Changement");
    expect(() => requireAccount(null, "all", false)).toThrow(
      "Authentification"
    );
  });
});

describe("AKW context cookies", () => {
  it("creates a secure double-submit CSRF cookie while logged out", async () => {
    const captured = response();
    const context = await authenticateContext(request(), captured.res);

    expect(context.account).toBeNull();
    expect(context.session).toBeNull();
    expect(context.csrf).toBeTruthy();
    expect(captured.cookies).toHaveLength(1);
    expect(captured.cookies[0]?.name).toBe(CSRF_COOKIE_NAME);
    expect(captured.cookies[0]?.options).toMatchObject({
      secure: true,
      sameSite: "none",
      httpOnly: false,
    });
  });

  it("does not accept a platform OAuth cookie as an AKW session", async () => {
    const captured = response();
    const context = await authenticateContext(
      request({ headers: { cookie: `webdev_app_session=not-an-akw-token` } }),
      captured.res
    );

    expect(context.account).toBeNull();
    expect(SESSION_COOKIE_NAME).not.toBe("webdev_app_session");
  });
});
