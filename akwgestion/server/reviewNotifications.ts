import { createHash } from "node:crypto";
import { and, desc, eq, sql } from "drizzle-orm";
import {
  akwReviewNotifications,
  type ReviewNotification,
} from "../drizzle/notificationSchema";
import { akwRecords } from "../drizzle/akwSchema";
import { akwAccounts, akwInstallation } from "../drizzle/authSchema";
import type { AkwRecord } from "../shared/akw";
import type { NotificationView } from "../shared/notifications";
import { getDb } from "./db";
import { sendReviewMail } from "./reviewMail";

type Db = NonNullable<Awaited<ReturnType<typeof getDb>>>;
type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
const STALE_SEND_MS = 60_000;

export function reviewNotificationId(
  recordId: string,
  submissionVersion: number
) {
  return createHash("sha256")
    .update(`${recordId}:${submissionVersion}`)
    .digest("hex");
}

// Must be called in the same transaction as the successful review submission.
export async function enqueueReviewNotification(tx: Tx, record: AkwRecord) {
  if (!["affaire", "factureClient", "factureFournisseur"].includes(record.kind))
    throw new Error("Unsupported review notification kind");
  const id = reviewNotificationId(record.id, record.version);
  await tx.insert(akwReviewNotifications).values({
    id,
    recordId: record.id,
    affairId: record.kind === "affaire" ? record.id : record.affairId!,
    submissionVersion: record.version,
    kind: record.kind as ReviewNotification["kind"],
    reference: String(
      record.kind === "affaire" ? record.data.quoteReference : record.reference
    ).slice(0, 200),
    submittedBy: String(record.data._reviewSubmittedBy).slice(0, 200),
    submittedAt: String(record.data._reviewSubmittedDate),
    status: "queued",
    attempts: 0,
    createdAt: new Date(),
    updatedAt: new Date(),
  });
  return id;
}

export function notificationView(
  row: ReviewNotification,
  now = Date.now()
): NotificationView {
  const stale =
    row.status === "sending" && now - row.updatedAt.getTime() >= STALE_SEND_MS;
  const status = stale ? "uncertain" : row.status;
  const messages: Record<string, string> = {
    config_missing:
      "La connexion Gmail doit être configurée sur cet environnement.",
    config_invalid:
      "L’adresse expéditrice ou le mot de passe d’application Google est au format invalide. Corrigez les paramètres par saisie protégée.",
    smtp_auth:
      "Google a refusé l’authentification. Vérifiez le mot de passe d’application et les règles de votre messagerie.",
    recipient_invalid:
      "L’adresse du compte administrateur principal est au format invalide.",
    principal_unavailable:
      "Le compte administrateur principal actif est introuvable.",
    app_url_missing:
      "L’adresse publique de l’application (APP_URL) n’est pas définie sur cet environnement : l’e-mail n’a pas été envoyé. Le document reste soumis ; le principal pourra reprendre la notification une fois l’adresse définie.",
    app_url_invalid:
      "L’adresse publique de l’application (APP_URL) est invalide : elle doit commencer par https:// (http:// n’est admis qu’en local). L’e-mail n’a pas été envoyé ; le document reste soumis et le principal pourra reprendre la notification une fois l’adresse corrigée.",
  };
  return {
    id: row.id,
    status,
    attempts: row.attempts,
    acceptedAt: row.acceptedAt,
    message:
      status === "accepted"
        ? "Gmail a accepté l’e-mail. Sa réception dans la boîte du destinataire n’est pas confirmée."
        : status === "uncertain"
          ? "L’e-mail a peut-être été accepté. Une reprise peut créer un doublon."
          : status === "failed"
            ? messages[row.errorCode || ""] ||
              "L’envoi n’a pas abouti. Le document reste soumis ; le principal peut reprendre la notification."
            : null,
    canRetry: ["queued", "failed", "uncertain"].includes(status),
  };
}

export async function findReviewNotification(
  db: Db,
  recordId: string,
  submittedAt: string
) {
  return (
    await db
      .select()
      .from(akwReviewNotifications)
      .where(
        and(
          eq(akwReviewNotifications.recordId, recordId),
          eq(akwReviewNotifications.submittedAt, submittedAt)
        )
      )
      .orderBy(desc(akwReviewNotifications.submissionVersion))
      .limit(1)
  )[0];
}

// One bounded attempt, owned by the submission or an explicit principal retry.
// SMTP has no exactly-once guarantee: ambiguous outcomes are never automatically retried.
export async function attemptReviewNotification(
  db: Db,
  id: string,
  allowUncertainRetry = false
): Promise<NotificationView | null> {
  const row = (
    await db
      .select()
      .from(akwReviewNotifications)
      .where(eq(akwReviewNotifications.id, id))
      .limit(1)
  )[0];
  if (!row) return null;
  const view = notificationView(row);
  if (!view.canRetry || (view.status === "uncertain" && !allowUncertainRetry))
    return null;

  const claimed = await db
    .update(akwReviewNotifications)
    .set({
      status: "sending",
      attempts: sql`${akwReviewNotifications.attempts} + 1`,
      errorCode: null,
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(akwReviewNotifications.id, row.id),
        eq(akwReviewNotifications.status, row.status),
        eq(akwReviewNotifications.attempts, row.attempts),
        eq(akwReviewNotifications.updatedAt, row.updatedAt)
      )
    );
  if (claimed[0].affectedRows !== 1) return null;
  const finish = async (
    status: ReviewNotification["status"],
    errorCode: string | null = null
  ) => {
    const acceptedAt = status === "accepted" ? new Date() : null;
    const updatedAt = new Date();
    await db
      .update(akwReviewNotifications)
      .set({ status, errorCode, acceptedAt, updatedAt })
      .where(
        and(
          eq(akwReviewNotifications.id, id),
          eq(akwReviewNotifications.status, "sending"),
          eq(akwReviewNotifications.attempts, row.attempts + 1)
        )
      );
    return notificationView({
      ...row,
      status,
      errorCode,
      acceptedAt,
      updatedAt,
      attempts: row.attempts + 1,
    });
  };
  const record = (
    await db
      .select()
      .from(akwRecords)
      .where(eq(akwRecords.id, row.recordId))
      .limit(1)
  )[0];
  if (
    !record ||
    record.archived ||
    record.data._reviewState !== "pending" ||
    record.data._reviewSubmittedDate !== row.submittedAt
  )
    return finish("obsolete");
  const installation = (
    await db
      .select()
      .from(akwInstallation)
      .where(eq(akwInstallation.id, 1))
      .limit(1)
  )[0];
  const principal = installation?.principalId
    ? (
        await db
          .select()
          .from(akwAccounts)
          .where(
            and(
              eq(akwAccounts.id, installation.principalId),
              eq(akwAccounts.role, "principal"),
              eq(akwAccounts.active, true)
            )
          )
          .limit(1)
      )[0]
    : null;
  if (!principal) return finish("failed", "principal_unavailable");
  // sendReviewMail returns only safe outcome codes; no provider response is persisted.
  const result = await sendReviewMail(
    {
      id: row.id,
      kind: row.kind,
      reference: row.reference,
      submittedBy: row.submittedBy,
      submittedAt: row.submittedAt,
      affairId: row.affairId,
    },
    principal.email
  );
  return finish(result.status, result.errorCode);
}
