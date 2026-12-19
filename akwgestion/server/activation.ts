import { createHash, timingSafeEqual } from "node:crypto";
import { eq } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import { getDb } from "./db";
import { akwAccounts, akwInstallation } from "../drizzle/authSchema";
import { OperatorRefusal } from "./operatorRefusal";

export const ACTIVATION_TTL_MS = 30 * 60 * 1000;
export const PRINCIPAL_ALREADY_INITIALIZED =
  "Le principal est déjà initialisé. Aucune nouvelle invitation autorisée.";
export type ActivationSlot = {
  principalId: number | null;
  activationTokenHash: string | null;
  activationExpiresAt: Date | null;
  activationUsedAt: Date | null;
};

export function assertActivationAllowed(
  slot: ActivationSlot | undefined,
  principalExists: boolean,
  token: string,
  now = new Date()
) {
  const denied = () =>
    new TRPCError({
      code: "FORBIDDEN",
      message:
        "Invitation d’activation invalide, expirée ou déjà utilisée. Demandez une nouvelle préparation.",
    });
  if (
    !/^[A-Za-z0-9_-]{43}$/.test(token) ||
    !slot ||
    principalExists ||
    slot.principalId ||
    slot.activationUsedAt ||
    !slot.activationTokenHash ||
    !slot.activationExpiresAt ||
    slot.activationExpiresAt.getTime() <= now.getTime()
  )
    throw denied();
  const received = createHash("sha256").update(token, "utf8").digest();
  const expected = Buffer.from(slot.activationTokenHash, "hex");
  if (expected.length !== 32 || !timingSafeEqual(received, expected))
    throw denied();
}

// Operator-only library: deliberately not registered in any public HTTP/tRPC router.
// The browser holds the raw invitation token; this operation receives only its digest.
export async function authorizeActivationDigest(digest: string) {
  if (!/^[a-f0-9]{64}$/.test(digest))
    throw new Error("Condensat d’invitation invalide.");
  const db = await getDb();
  if (!db) throw new Error("Base de données indisponible.");
  return db.transaction(async tx => {
    await tx
      .insert(akwInstallation)
      .values({ id: 1 })
      .onDuplicateKeyUpdate({ set: { id: 1 } });
    const [slot] = await tx
      .select()
      .from(akwInstallation)
      .where(eq(akwInstallation.id, 1))
      .for("update");
    const [principal] = await tx
      .select()
      .from(akwAccounts)
      .where(eq(akwAccounts.role, "principal"))
      .limit(1);
    if (principal || slot.principalId)
      throw new OperatorRefusal(PRINCIPAL_ALREADY_INITIALIZED);
    const expiresAt = new Date(Date.now() + ACTIVATION_TTL_MS);
    await tx
      .update(akwInstallation)
      .set({
        activationTokenHash: digest,
        activationExpiresAt: expiresAt,
        activationUsedAt: null,
      })
      .where(eq(akwInstallation.id, 1));
    return { authorized: true, expiresAt: expiresAt.toISOString() };
  });
}
