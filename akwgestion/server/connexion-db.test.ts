// Sécurité de la connexion, sur le vrai serveur et une vraie base MySQL.
// Le client de test joue le rôle du proxy : il se connecte depuis 127.0.0.1
// et transmet l'adresse du visiteur dans x-forwarded-for.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { inArray } from "drizzle-orm";
import superjson from "superjson";
import { getDb } from "./db";
import { hashPassword } from "./accounts";
import {
  akwAccounts,
  akwLoginAttempts,
  akwSessions,
} from "../drizzle/authSchema";
import { startRealServer } from "../tests/support/real-server";

const ACTIVE = process.env.MANUS_WEBDEV_TEST_ACTIVE === "1";
const suite = ACTIVE ? describe : describe.skip;

const PRINCIPAL_ID = 740001;
const EMAIL = "principal-connexion@example.invalid";
const PASSWORD = "mot-de-passe-de-test-correct";
const WRONG = "mot-de-passe-de-test-faux";
const VISITOR_A = "203.0.113.10";
const VISITOR_B = "198.51.100.20";
const CSRF = "jeton-csrf-de-test-0123456789abcdef";

let db: NonNullable<Awaited<ReturnType<typeof getDb>>>;
let seeded = false;

type Running = { url: string; stop: () => Promise<void> };

async function start(hops: string): Promise<Running> {
  const result = await startRealServer({ TRUST_PROXY_HOPS: hops });
  if (result.kind !== "listening")
    throw new Error(`serveur non démarré :\n${result.output}`);
  return result;
}

async function login(
  server: Running,
  password: string,
  forwardedFor?: string
) {
  const response = await fetch(`${server.url}/api/trpc/auth.login`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      cookie: `__Host-akw-csrf=${CSRF}`,
      "x-akw-csrf": CSRF,
      ...(forwardedFor ? { "x-forwarded-for": forwardedFor } : {}),
    },
    body: JSON.stringify(superjson.serialize({ email: EMAIL, password })),
  });
  await response.text();
  return response.status;
}

async function failFiveTimes(server: Running, forwardedFor?: string) {
  for (let i = 0; i < 5; i++)
    expect(await login(server, WRONG, forwardedFor)).toBe(401);
}

suite("connexion derrière un proxy (TRUST_PROXY_HOPS)", () => {
  let oneHop: Running;
  let noHop: Running;

  beforeAll(async () => {
    const found = await getDb();
    if (!found) throw new Error("DATABASE_URL requis pour ce test de base");
    db = found;
    const existing = await db.select().from(akwAccounts).limit(1);
    const attempts = await db.select().from(akwLoginAttempts).limit(1);
    if (existing.length || attempts.length)
      throw new Error(
        "Garde de sécurité : la base de test n’est pas vide ; aucun seed n’a été écrit."
      );
    seeded = true;
    await db.insert(akwAccounts).values({
      id: PRINCIPAL_ID,
      name: "Principal connexion",
      email: EMAIL,
      role: "principal",
      active: true,
      mustChangePassword: false,
      passwordHash: await hashPassword(PASSWORD),
      version: 1,
    });
    [oneHop, noHop] = await Promise.all([start("1"), start("0")]);
  }, 60_000);

  beforeEach(async () => {
    await db.delete(akwLoginAttempts);
  });

  afterAll(async () => {
    await Promise.all([oneHop?.stop(), noHop?.stop()]);
    if (db && seeded) {
      await db.delete(akwLoginAttempts);
      await db.delete(akwSessions).where(inArray(akwSessions.accountId, [PRINCIPAL_ID]));
      await db.delete(akwAccounts).where(inArray(akwAccounts.id, [PRINCIPAL_ID]));
    }
    const client = (db as unknown as { $client?: { end?: () => unknown } })?.$client;
    if (client?.end) await client.end();
  });

  it("N=1 : cinq échecs depuis A ne bloquent pas B sur le même compte", async () => {
    await failFiveTimes(oneHop, VISITOR_A);
    expect(await login(oneHop, PASSWORD, VISITOR_B)).toBe(200);
  });

  it("N=1 : A reste bloquée, même en ajoutant de fausses adresses au début", async () => {
    await failFiveTimes(oneHop, VISITOR_A);
    expect(await login(oneHop, PASSWORD, VISITOR_A)).toBe(401);
    expect(await login(oneHop, PASSWORD, `${VISITOR_B}, ${VISITOR_A}`)).toBe(401);
    expect(
      await login(oneHop, PASSWORD, `10.0.0.1, ${VISITOR_B}, ${VISITOR_A}`)
    ).toBe(401);
  });

  it("N=0 : changer x-forwarded-for ne contourne pas le blocage", async () => {
    await failFiveTimes(noHop, VISITOR_A);
    expect(await login(noHop, PASSWORD, VISITOR_B)).toBe(401);
    expect(await login(noHop, PASSWORD)).toBe(401);
  });

  it("contrôle : sans échec préalable, le bon mot de passe passe (N=0 et N=1)", async () => {
    expect(await login(noHop, PASSWORD)).toBe(200);
    expect(await login(oneHop, PASSWORD, VISITOR_A)).toBe(200);
  });

  describe("cookies de session et CSRF", () => {
    type Cookie = { name: string; value: string; attributes: string[] };

    function parseSetCookie(header: string): Cookie {
      const [pair, ...attributes] = header.split(";").map(part => part.trim());
      const index = pair.indexOf("=");
      return {
        name: pair.slice(0, index),
        value: pair.slice(index + 1),
        attributes: attributes.map(a => a.toLowerCase()),
      };
    }

    function cookiesOf(response: Response) {
      return Object.fromEntries(
        response.headers
          .getSetCookie()
          .map(parseSetCookie)
          .map(cookie => [cookie.name, cookie])
      ) as Record<string, Cookie>;
    }

    async function loginResponse() {
      return fetch(`${noHop.url}/api/trpc/auth.login`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          cookie: `__Host-akw-csrf=${CSRF}`,
          "x-akw-csrf": CSRF,
        },
        body: JSON.stringify(
          superjson.serialize({ email: EMAIL, password: PASSWORD })
        ),
      });
    }

    async function me(cookie: string) {
      const response = await fetch(`${noHop.url}/api/trpc/auth.me`, {
        headers: { cookie },
      });
      const body = await response.json();
      return superjson.deserialize<{ account: { email: string } | null }>(
        body.result.data
      );
    }

    async function logout(cookie: string, csrf: string | null) {
      return fetch(`${noHop.url}/api/trpc/auth.logout`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          cookie,
          ...(csrf === null ? {} : { "x-akw-csrf": csrf }),
        },
        body: JSON.stringify(superjson.serialize(undefined)),
      });
    }

    function expectAkwCookie(cookie: Cookie | undefined, httpOnly: boolean) {
      expect(cookie).toBeDefined();
      expect(cookie!.name.startsWith("__Host-")).toBe(true);
      expect(cookie!.attributes).toContain("samesite=lax");
      expect(cookie!.attributes).not.toContain("samesite=none");
      expect(cookie!.attributes).toContain("secure");
      expect(cookie!.attributes).toContain("path=/");
      expect(cookie!.attributes.some(a => a.startsWith("domain="))).toBe(false);
      expect(cookie!.attributes.includes("httponly")).toBe(httpOnly);
    }

    it("premier passage : le cookie CSRF anonyme est SameSite=Lax", async () => {
      const response = await fetch(`${noHop.url}/api/trpc/auth.me`);
      expectAkwCookie(cookiesOf(response)["__Host-akw-csrf"], false);
    });

    it("connexion : session HttpOnly et CSRF, Lax, Secure, __Host-", async () => {
      const response = await loginResponse();
      expect(response.status).toBe(200);
      const cookies = cookiesOf(response);
      expectAkwCookie(cookies["__Host-akw-session"], true);
      expectAkwCookie(cookies["__Host-akw-csrf"], false);
    });

    it("la session ouvre le compte ; la déconnexion la ferme et efface les cookies Lax", async () => {
      const cookies = cookiesOf(await loginResponse());
      const session = cookies["__Host-akw-session"].value;
      const csrf = cookies["__Host-akw-csrf"].value;
      const jar = `__Host-akw-session=${session}; __Host-akw-csrf=${csrf}`;
      expect((await me(jar)).account?.email).toBe(EMAIL);

      const response = await logout(jar, csrf);
      expect(response.status).toBe(200);
      const cleared = cookiesOf(response);
      for (const name of ["__Host-akw-session", "__Host-akw-csrf"]) {
        expect(cleared[name].value).toBe("");
        expect(cleared[name].attributes).toContain("samesite=lax");
        expect(cleared[name].attributes.some(a => a.startsWith("expires="))).toBe(true);
      }
      expect((await me(jar)).account).toBeNull();
    });

    it("protection CSRF : une requête POST sans jeton ou avec un faux jeton est refusée", async () => {
      const cookies = cookiesOf(await loginResponse());
      const session = cookies["__Host-akw-session"].value;
      const csrf = cookies["__Host-akw-csrf"].value;
      const jar = `__Host-akw-session=${session}; __Host-akw-csrf=${csrf}`;

      expect((await logout(jar, null)).status).toBe(403);
      expect((await logout(jar, "faux-jeton")).status).toBe(403);
      // Jeton cohérent mais étranger à la session.
      expect(
        (await logout(`__Host-akw-session=${session}; __Host-akw-csrf=${CSRF}`, CSRF))
          .status
      ).toBe(403);
      expect((await me(jar)).account?.email).toBe(EMAIL);
      expect((await logout(jar, csrf)).status).toBe(200);
    });
  });
});
