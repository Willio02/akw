import { createHash, randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import { parse as parseCookie } from "cookie";
import { and, eq, isNull, sql } from "drizzle-orm";
import type { Request, Response } from "express";
import { TRPCError } from "@trpc/server";
import { z } from "zod";
import type { AccountView, AkwRole } from "@shared/akw";
import { getDb } from "./db";
import {
  authLoginAttempts,
  authSessions,
  accounts,
  akwInstallation,
  type AkwAccount,
} from "../drizzle/authSchema";
import { publicProcedure, router } from "./_core/trpc";
import { akwAudit } from "../drizzle/akwSchema";
import { assertActivationAllowed } from "./activation";
import { visitorAddress } from "./proxy";

function scryptAsync(
  password: string,
  salt: string,
  keyLength: number,
  options: { N: number; r: number; p: number; maxmem: number }
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(password, salt, keyLength, options, (error, derived) => {
      if (error) reject(error);
      else resolve(derived as Buffer);
    });
  });
}

export const SESSION_COOKIE_NAME = "__Host-akw-session";
export const CSRF_COOKIE_NAME = "__Host-akw-csrf";
export const SESSION_TTL_MS = 24 * 60 * 60 * 1000;
export const SESSION_IDLE_MS = 2 * 60 * 60 * 1000;
export const LOGIN_LOCK_MS = 15 * 60 * 1000;
const PASSWORD_MIN_LENGTH = 12;
const PASSWORD_MAX_LENGTH = 128;
const SESSION_TOKEN_BYTES = 32;

const GENERIC_LOGIN_ERROR = "E-mail ou mot de passe incorrect.";
const CSRF_ERROR = "Requête refusée.";

export type AuthSessionContext = {
  id: number;
  accountId: number;
  tokenHash: string;
  csrfTokenHash: string;
};

type AuthenticatedContext = {
  account: AccountView | null;
  csrf: string;
  session: AuthSessionContext | null;
};

type CookieResponse = Response & {
  cookie?: (
    name: string,
    value: string,
    options: Record<string, unknown>
  ) => Response;
};

// SameSite=Lax : AKW n'est plus affichée dans l'iframe de l'aperçu Manus ;
// les cookies ne partent plus avec les requêtes d'autres sites.
const sessionCookieOptions = () => ({
  httpOnly: true,
  path: "/",
  sameSite: "lax" as const,
  secure: true,
  maxAge: SESSION_TTL_MS,
});

const csrfCookieOptions = () => ({
  httpOnly: false,
  path: "/",
  sameSite: "lax" as const,
  secure: true,
  maxAge: SESSION_TTL_MS,
});

function setCookie(
  res: Response,
  name: string,
  value: string,
  options: Record<string, unknown>
) {
  const cookieResponse = res as CookieResponse;
  if (typeof cookieResponse.cookie === "function") {
    cookieResponse.cookie(name, value, options);
  }
}

function clearCookie(
  res: Response,
  name: string,
  options: Record<string, unknown>
) {
  const clear = (
    res as Response & {
      clearCookie?: (
        cookie: string,
        options?: Record<string, unknown>
      ) => Response;
    }
  ).clearCookie;
  if (typeof clear === "function") {
    clear.call(res, name, { ...options, maxAge: -1 });
  }
}

function headerValue(req: Request, name: string): string | undefined {
  const value = req.headers[name.toLowerCase()];
  if (Array.isArray(value)) return value[0];
  return typeof value === "string" ? value : undefined;
}

function cookieValue(req: Request, name: string): string | undefined {
  const raw = req.headers.cookie;
  if (!raw) return undefined;
  const parsed = parseCookie(Array.isArray(raw) ? (raw[0] ?? "") : raw);
  return parsed[name];
}

function constantTimeTextEqual(left: string, right: string): boolean {
  const a = Buffer.from(left, "utf8");
  const b = Buffer.from(right, "utf8");
  return a.length === b.length && timingSafeEqual(a, b);
}

export function hashLookupKey(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function isValidEmail(email: string): boolean {
  return email.length <= 320 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

export function isValidPasswordLength(password: string): boolean {
  return (
    password.length >= PASSWORD_MIN_LENGTH &&
    password.length <= PASSWORD_MAX_LENGTH
  );
}

export async function hashPassword(password: string): Promise<string> {
  if (!isValidPasswordLength(password)) {
    throw new Error("Password length is invalid");
  }
  const salt = randomBytes(16).toString("base64url");
  const derived = (await scryptAsync(password, salt, 64, {
    N: 32768,
    r: 8,
    p: 1,
    maxmem: 64 * 1024 * 1024,
  })) as Buffer;
  return `scrypt$N=32768,r=8,p=1$${salt}$${derived.toString("base64url")}`;
}

export async function verifyPassword(
  password: string,
  encoded: string
): Promise<boolean> {
  const match = /^scrypt\$N=(\d+),r=(\d+),p=(\d+)\$([^$]+)\$([^$]+)$/.exec(
    encoded
  );
  if (!match) return false;
  const [, nText, rText, pText, salt, expectedText] = match;
  const N = Number(nText);
  const r = Number(rText);
  const p = Number(pText);
  if (N !== 32768 || r !== 8 || p !== 1 || !salt || !expectedText) return false;

  try {
    const expected = Buffer.from(expectedText, "base64url");
    const derived = (await scryptAsync(password, salt, expected.length, {
      N,
      r,
      p,
      maxmem: 64 * 1024 * 1024,
    })) as Buffer;
    return (
      derived.length === expected.length && timingSafeEqual(derived, expected)
    );
  } catch {
    return false;
  }
}

function viewOf(account: AkwAccount): AccountView {
  return {
    id: account.id,
    name: account.name,
    email: account.email,
    role: account.role as AkwRole,
    active: Number(account.active) !== 0,
    mustChangePassword: Number(account.mustChangePassword) !== 0,
  };
}

function genericLoginError(): TRPCError {
  return new TRPCError({ code: "UNAUTHORIZED", message: GENERIC_LOGIN_ERROR });
}

let dummyPasswordHash: Promise<string> | undefined;
function unavailableAccountHash() {
  dummyPasswordHash ??= hashPassword(randomBytes(48).toString("base64url"));
  return dummyPasswordHash;
}

async function databaseOrThrow() {
  const db = await getDb();
  if (!db) {
    throw new TRPCError({
      code: "INTERNAL_SERVER_ERROR",
      message: "Base de données indisponible.",
    });
  }
  return db;
}

async function findAccountByEmail(email: string) {
  const db = await databaseOrThrow();
  const rows = await db
    .select()
    .from(accounts)
    .where(eq(accounts.email, email))
    .limit(1);
  return rows[0];
}

async function findAccountById(id: number) {
  const db = await databaseOrThrow();
  const rows = await db
    .select()
    .from(accounts)
    .where(eq(accounts.id, id))
    .limit(1);
  return rows[0];
}

async function findPrincipal() {
  const db = await getDb();
  if (!db) return undefined;
  try {
    const rows = await db
      .select()
      .from(accounts)
      .where(eq(accounts.role, "principal"))
      .limit(1);
    return rows[0];
  } catch {
    return undefined;
  }
}

export type InitializationResult = { ready: boolean; message: string };

export async function initializePrincipal(): Promise<InitializationResult> {
  // A restart never creates or resets a principal from environment credentials.
  const principal = await findPrincipal();
  return principal
    ? { ready: true, message: "Compte principal déjà initialisé." }
    : {
        ready: false,
        message: "Activation initiale requise par invitation autorisée.",
      };
}

async function installationReady(): Promise<boolean> {
  return Boolean(await findPrincipal());
}

function reliableRemoteAddress(req: Request): string {
  // x-forwarded-for n'est lu qu'à travers TRUST_PROXY_HOPS (server/proxy.ts).
  return visitorAddress(req);
}

async function loadAttempt(emailHash: string, ipHash: string) {
  const db = await databaseOrThrow();
  const rows = await db
    .select()
    .from(authLoginAttempts)
    .where(
      and(
        eq(authLoginAttempts.emailHash, emailHash),
        eq(authLoginAttempts.ipHash, ipHash)
      )
    )
    .limit(1);
  return rows[0];
}

async function recordLoginFailure(emailHash: string, ipHash: string) {
  const db = await databaseOrThrow();
  const now = new Date();
  const cutoff = new Date(now.getTime() - LOGIN_LOCK_MS);
  const count = sql`CASE WHEN ${authLoginAttempts.updatedAt} < ${cutoff} THEN 1 ELSE ${authLoginAttempts.failureCount} + 1 END`;
  await db
    .insert(authLoginAttempts)
    .values({
      emailHash,
      ipHash,
      failureCount: 1,
      lockedUntil: null,
      updatedAt: now,
    })
    .onDuplicateKeyUpdate({
      set: {
        lockedUntil: sql`CASE WHEN ${count} >= 5 THEN ${new Date(now.getTime() + LOGIN_LOCK_MS)} ELSE NULL END`,
        failureCount: count,
        updatedAt: now,
      },
    });
}

async function resetLoginFailures(emailHash: string, ipHash: string) {
  const db = await databaseOrThrow();
  const current = await loadAttempt(emailHash, ipHash);
  if (!current) return;
  await db
    .update(authLoginAttempts)
    .set({ failureCount: 0, lockedUntil: null, updatedAt: new Date() })
    .where(eq(authLoginAttempts.id, current.id));
}

async function createSession(accountId: number, executor?: AuthExecutor) {
  const db = executor ?? (await databaseOrThrow());
  const token = randomBytes(SESSION_TOKEN_BYTES).toString("base64url");
  const csrf = randomBytes(SESSION_TOKEN_BYTES).toString("base64url");
  const now = new Date();
  await db.insert(authSessions).values({
    accountId,
    tokenHash: hashLookupKey(token),
    csrfTokenHash: hashLookupKey(csrf),
    createdAt: now,
    lastSeenAt: now,
    expiresAt: new Date(now.getTime() + SESSION_TTL_MS),
    revokedAt: null,
  });
  return { token, csrf };
}

async function revokeSession(db: AuthExecutor, tokenHash: string) {
  await db
    .update(authSessions)
    .set({ revokedAt: new Date() })
    .where(
      and(eq(authSessions.tokenHash, tokenHash), isNull(authSessions.revokedAt))
    );
}

async function revokeAccountSessions(db: AuthExecutor, accountId: number) {
  await db
    .update(authSessions)
    .set({ revokedAt: new Date() })
    .where(
      and(eq(authSessions.accountId, accountId), isNull(authSessions.revokedAt))
    );
}

function setAuthenticatedCookies(res: Response, token: string, csrf: string) {
  setCookie(res, SESSION_COOKIE_NAME, token, sessionCookieOptions());
  setCookie(res, CSRF_COOKIE_NAME, csrf, csrfCookieOptions());
}

function clearAuthenticatedCookies(res: Response) {
  clearCookie(res, SESSION_COOKIE_NAME, sessionCookieOptions());
  clearCookie(res, CSRF_COOKIE_NAME, csrfCookieOptions());
}

async function sessionFromRequest(req: Request) {
  const token = cookieValue(req, SESSION_COOKIE_NAME);
  if (!token) return null;
  const db = await getDb();
  if (!db) return null;

  try {
    const tokenHash = hashLookupKey(token);
    const rows = await db
      .select()
      .from(authSessions)
      .where(eq(authSessions.tokenHash, tokenHash))
      .limit(1);
    const session = rows[0];
    if (!session || session.revokedAt) return null;
    const now = Date.now();
    if (
      session.expiresAt.getTime() <= now ||
      session.lastSeenAt.getTime() + SESSION_IDLE_MS <= now
    )
      return null;

    const accountRows = await db
      .select()
      .from(accounts)
      .where(eq(accounts.id, session.accountId))
      .limit(1);
    const account = accountRows[0];
    if (!account) return null;

    await db
      .update(authSessions)
      .set({ lastSeenAt: new Date(now) })
      .where(eq(authSessions.id, session.id));
    return {
      account: viewOf(account),
      session: {
        id: session.id,
        accountId: session.accountId,
        tokenHash,
        csrfTokenHash: session.csrfTokenHash,
      } satisfies AuthSessionContext,
    };
  } catch {
    return null;
  }
}

function csrfMatches(req: Request, expectedSessionHash?: string): boolean {
  const cookie = cookieValue(req, CSRF_COOKIE_NAME);
  const header = headerValue(req, "x-akw-csrf");
  if (!cookie || !header || !constantTimeTextEqual(cookie, header))
    return false;
  if (
    expectedSessionHash &&
    !constantTimeTextEqual(hashLookupKey(cookie), expectedSessionHash)
  )
    return false;
  return true;
}

export async function authenticateContext(
  req: Request,
  res: Response
): Promise<AuthenticatedContext> {
  let csrf = cookieValue(req, CSRF_COOKIE_NAME);
  if (!csrf) {
    csrf = randomBytes(SESSION_TOKEN_BYTES).toString("base64url");
    setCookie(res, CSRF_COOKIE_NAME, csrf, csrfCookieOptions());
  }

  const sessionState = await sessionFromRequest(req);
  const isPost = String(req.method || "GET").toUpperCase() === "POST";
  if (isPost && !csrfMatches(req, sessionState?.session.csrfTokenHash)) {
    throw new TRPCError({ code: "FORBIDDEN", message: CSRF_ERROR });
  }

  return {
    account: sessionState?.account ?? null,
    csrf,
    session: sessionState?.session ?? null,
  };
}

function authenticatedAccount(account: AccountView | null): AccountView {
  if (!account) {
    throw new TRPCError({
      code: "UNAUTHORIZED",
      message: "Authentification requise.",
    });
  }
  return account;
}

export function requireAccount(
  account: AccountView | null,
  area: "operations" | "finance" | "team" | "all",
  write: boolean
): AccountView {
  const current = authenticatedAccount(account);
  if (!current.active) {
    throw new TRPCError({ code: "FORBIDDEN", message: "Compte suspendu." });
  }
  if (current.mustChangePassword) {
    throw new TRPCError({
      code: "FORBIDDEN",
      message: "Changement de mot de passe requis.",
    });
  }
  if (current.role === "principal") return current;
  if (area === "team") {
    throw new TRPCError({
      code: "FORBIDDEN",
      message: "Droit principal requis.",
    });
  }
  if (!write && current.role === "lecture") return current;
  if (write) {
    if (area === "operations" && current.role === "operations") return current;
    if (area === "finance" && current.role === "finance") return current;
    throw new TRPCError({
      code: "FORBIDDEN",
      message: "Droit de modification insuffisant.",
    });
  }
  if (area === "all") return current;
  if (
    area === "operations" &&
    (current.role === "operations" || current.role === "finance")
  )
    return current;
  if (area === "finance" && current.role === "finance") return current;
  throw new TRPCError({
    code: "FORBIDDEN",
    message: "Droit de consultation insuffisant.",
  });
}

type AuthDb = NonNullable<Awaited<ReturnType<typeof getDb>>>;
type AuthTx = Parameters<Parameters<AuthDb["transaction"]>[0]>[0];
type AuthExecutor = AuthDb | AuthTx;
async function logAccountChange(
  tx: AuthExecutor,
  actor: AccountView,
  action: string,
  target: AkwAccount,
  before: AkwAccount | null
) {
  const metadata = (a: AkwAccount) => ({
    role: a.role,
    active: Boolean(a.active),
    mustChangePassword: Boolean(a.mustChangePassword),
    name: a.name,
  });
  await tx.insert(akwAudit).values({
    actorId: actor.id,
    actorName: actor.name.slice(0, 150),
    action,
    kind: "compte",
    reference: `COMPTE-${target.id}`,
    recordId: String(target.id),
    affairId: null,
    beforeData: before ? metadata(before) : null,
    afterData: metadata(target),
  });
}

const emailInput = z.string().trim().max(320).email();
const passwordInput = z
  .string()
  .min(PASSWORD_MIN_LENGTH)
  .max(PASSWORD_MAX_LENGTH);
const memberRoleInput = z.enum(["operations", "finance", "lecture"]);

async function refreshAccountView(id: number) {
  const account = await findAccountById(id);
  return account ? viewOf(account) : null;
}

export const authRouter = router({
  me: publicProcedure.query(async ({ ctx }) => ({
    account: ctx.account,
    csrf: ctx.csrf,
    ready: await installationReady(),
  })),

  activatePrincipal: publicProcedure
    .input(
      z.object({
        token: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
        name: z.string().trim().min(1).max(200),
        email: emailInput,
        password: passwordInput,
      })
    )
    .mutation(async ({ ctx, input }) => {
      const db = await databaseOrThrow();
      const activated = await db.transaction(async tx => {
        // This same row serializes every attempt and the operator's invitation preparation.
        const [slot] = await tx
          .select()
          .from(akwInstallation)
          .where(eq(akwInstallation.id, 1))
          .for("update");
        const [principal] = await tx
          .select()
          .from(accounts)
          .where(eq(accounts.role, "principal"))
          .limit(1);
        const now = new Date();
        assertActivationAllowed(slot, Boolean(principal), input.token, now);
        const email = normalizeEmail(input.email);
        const [existing] = await tx
          .select()
          .from(accounts)
          .where(eq(accounts.email, email))
          .limit(1);
        if (existing)
          throw new TRPCError({
            code: "CONFLICT",
            message: "Cette adresse e-mail est déjà utilisée.",
          });
        // Derive the password only after checking the authorized invitation.
        const passwordHash = await hashPassword(input.password);
        const [{ id }] = await tx
          .insert(accounts)
          .values({
            name: input.name,
            email,
            role: "principal",
            active: true,
            mustChangePassword: false,
            passwordHash,
            version: 1,
          })
          .$returningId();
        await tx
          .update(akwInstallation)
          .set({
            principalId: id,
            initializedAt: now,
            activationUsedAt: now,
            activationTokenHash: null,
            activationExpiresAt: null,
          })
          .where(eq(akwInstallation.id, 1));
        const [account] = await tx
          .select()
          .from(accounts)
          .where(eq(accounts.id, id))
          .limit(1);
        await tx
          .insert(akwAudit)
          .values({
            actorId: id,
            actorName: input.name.slice(0, 150),
            action: "Activation principal",
            kind: "compte",
            reference: "PRINCIPAL",
            recordId: String(id),
            affairId: null,
            afterData: { role: "principal", active: true },
          });
        const session = await createSession(id, tx);
        return { account: viewOf(account), session };
      });
      setAuthenticatedCookies(
        ctx.res,
        activated.session.token,
        activated.session.csrf
      );
      return { account: activated.account };
    }),

  login: publicProcedure
    .input(z.object({ email: emailInput, password: passwordInput }))
    .mutation(async ({ ctx, input }) => {
      const email = normalizeEmail(input.email);
      const emailHash = hashLookupKey(email);
      const ipHash = hashLookupKey(reliableRemoteAddress(ctx.req));
      const attempt = await loadAttempt(emailHash, ipHash);
      if (attempt?.lockedUntil && attempt.lockedUntil.getTime() > Date.now()) {
        throw genericLoginError();
      }

      const account = await findAccountByEmail(email);
      const matched = await verifyPassword(
        input.password,
        account?.passwordHash ?? (await unavailableAccountHash())
      );
      const valid = Boolean(account && Number(account.active) !== 0 && matched);
      if (!valid) {
        await recordLoginFailure(emailHash, ipHash);
        throw genericLoginError();
      }

      await resetLoginFailures(emailHash, ipHash);
      if (ctx.authSession)
        await revokeSession(await databaseOrThrow(), ctx.authSession.tokenHash);
      const session = await createSession(account.id);
      setAuthenticatedCookies(ctx.res, session.token, session.csrf);
      return { account: viewOf(account) };
    }),

  logout: publicProcedure.mutation(async ({ ctx }) => {
    if (ctx.authSession) {
      const db = await databaseOrThrow();
      await revokeSession(db, ctx.authSession.tokenHash);
    }
    clearAuthenticatedCookies(ctx.res);
    return { success: true } as const;
  }),

  changePassword: publicProcedure
    .input(
      z.object({ currentPassword: passwordInput, newPassword: passwordInput })
    )
    .mutation(async ({ ctx, input }) => {
      const current = authenticatedAccount(ctx.account),
        db = await databaseOrThrow();
      const passwordHash = await hashPassword(input.newPassword);
      const updated = await db.transaction(async tx => {
        const existing = (
          await tx
            .select()
            .from(accounts)
            .where(eq(accounts.id, current.id))
            .limit(1)
            .for("update")
        )[0];
        if (
          !existing ||
          !existing.active ||
          !(await verifyPassword(input.currentPassword, existing.passwordHash))
        )
          throw new TRPCError({
            code: "UNAUTHORIZED",
            message: "Mot de passe actuel incorrect.",
          });
        if (await verifyPassword(input.newPassword, existing.passwordHash))
          throw new TRPCError({
            code: "BAD_REQUEST",
            message:
              "Choisissez un mot de passe différent du mot de passe actuel.",
          });
        await tx
          .update(accounts)
          .set({
            passwordHash,
            mustChangePassword: false,
            version: existing.version + 1,
            updatedAt: new Date(),
          })
          .where(eq(accounts.id, existing.id));
        await revokeAccountSessions(tx, existing.id);
        const next = {
          ...existing,
          passwordHash,
          mustChangePassword: false,
          version: existing.version + 1,
        };
        await logAccountChange(
          tx,
          current,
          "Changement mot de passe",
          next,
          existing
        );
        return next;
      });
      const session = await createSession(updated.id);
      setAuthenticatedCookies(ctx.res, session.token, session.csrf);
      return { account: viewOf(updated) };
    }),
  teamList: publicProcedure.query(async ({ ctx }) => {
    requireAccount(ctx.account, "team", false);
    const db = await databaseOrThrow();
    return (await db.select().from(accounts)).map(a => ({
      ...viewOf(a),
      version: a.version,
      createdAt: a.createdAt,
    }));
  }),
  teamCreate: publicProcedure
    .input(
      z.object({
        name: z.string().trim().min(1).max(200),
        email: emailInput,
        temporaryPassword: passwordInput,
        role: memberRoleInput,
      })
    )
    .mutation(async ({ ctx, input }) => {
      const actor = requireAccount(ctx.account, "team", true),
        db = await databaseOrThrow(),
        email = normalizeEmail(input.email);
      const passwordHash = await hashPassword(input.temporaryPassword);
      try {
        return await db.transaction(async tx => {
          if (
            (
              await tx
                .select()
                .from(accounts)
                .where(eq(accounts.email, email))
                .limit(1)
            )[0]
          )
            throw new TRPCError({
              code: "CONFLICT",
              message: "Cette adresse e-mail est déjà utilisée.",
            });
          const [{ id }] = await tx
            .insert(accounts)
            .values({
              name: input.name,
              email,
              role: input.role,
              active: true,
              mustChangePassword: true,
              passwordHash,
              version: 1,
            })
            .$returningId();
          const created = (
            await tx.select().from(accounts).where(eq(accounts.id, id)).limit(1)
          )[0];
          await logAccountChange(tx, actor, "Création compte", created, null);
          return {
            ...viewOf(created),
            version: created.version,
            createdAt: created.createdAt,
          };
        });
      } catch (error) {
        if (error instanceof TRPCError) throw error;
        const code =
          (error as { code?: string; cause?: { code?: string } }).cause?.code ??
          (error as { code?: string }).code;
        if (code === "ER_DUP_ENTRY")
          throw new TRPCError({
            code: "CONFLICT",
            message: "Cette adresse e-mail est déjà utilisée.",
          });
        throw new TRPCError({
          code: "INTERNAL_SERVER_ERROR",
          message: "Le compte n’a pas pu être créé.",
        });
      }
    }),
  teamUpdate: publicProcedure
    .input(
      z.object({
        id: z.number().int().positive(),
        version: z.number().int().positive(),
        role: memberRoleInput,
        active: z.boolean(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      const actor = requireAccount(ctx.account, "team", true),
        db = await databaseOrThrow();
      return db.transaction(async tx => {
        const old = (
          await tx
            .select()
            .from(accounts)
            .where(eq(accounts.id, input.id))
            .limit(1)
            .for("update")
        )[0];
        if (!old || old.role === "principal")
          throw new TRPCError({
            code: "FORBIDDEN",
            message: "Compte d’équipe introuvable.",
          });
        if (old.version !== input.version)
          throw new TRPCError({
            code: "CONFLICT",
            message: "La fiche a été modifiée. Rechargez-la.",
          });
        const [result] = await tx
          .update(accounts)
          .set({
            role: input.role,
            active: input.active,
            version: old.version + 1,
            updatedAt: new Date(),
          })
          .where(
            and(eq(accounts.id, old.id), eq(accounts.version, old.version))
          );
        if (result.affectedRows !== 1)
          throw new TRPCError({
            code: "CONFLICT",
            message: "La fiche a été modifiée. Rechargez-la.",
          });
        if (!input.active || input.role !== old.role)
          await revokeAccountSessions(tx, old.id);
        const next = {
          ...old,
          role: input.role,
          active: input.active,
          version: old.version + 1,
        };
        await logAccountChange(tx, actor, "Modification droits", next, old);
        return {
          ...viewOf(next),
          version: next.version,
          createdAt: next.createdAt,
        };
      });
    }),
  teamReset: publicProcedure
    .input(
      z.object({
        id: z.number().int().positive(),
        temporaryPassword: passwordInput,
      })
    )
    .mutation(async ({ ctx, input }) => {
      const actor = requireAccount(ctx.account, "team", true),
        db = await databaseOrThrow();
      const passwordHash = await hashPassword(input.temporaryPassword);
      return db.transaction(async tx => {
        const old = (
          await tx
            .select()
            .from(accounts)
            .where(eq(accounts.id, input.id))
            .limit(1)
            .for("update")
        )[0];
        if (!old || old.role === "principal")
          throw new TRPCError({
            code: "FORBIDDEN",
            message: "Compte d’équipe introuvable.",
          });
        await tx
          .update(accounts)
          .set({
            passwordHash,
            mustChangePassword: true,
            version: old.version + 1,
            updatedAt: new Date(),
          })
          .where(eq(accounts.id, old.id));
        await revokeAccountSessions(tx, old.id);
        const next = {
          ...old,
          passwordHash,
          mustChangePassword: true,
          version: old.version + 1,
        };
        await logAccountChange(tx, actor, "Réinitialisation compte", next, old);
        return {
          ...viewOf(next),
          version: next.version,
          createdAt: next.createdAt,
        };
      });
    }),
});
