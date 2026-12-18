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
});
