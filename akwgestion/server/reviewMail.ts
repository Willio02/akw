import {
  createTransport,
  type SendMailOptions,
  type Transporter,
} from "nodemailer";

export type ReviewMail = {
  id: string;
  kind: "affaire" | "factureClient" | "factureFournisseur";
  reference: string;
  submittedBy: string;
  submittedAt: string;
  affairId: string;
};

export type MailOutcome = {
  status: "accepted" | "failed" | "uncertain";
  errorCode: string | null;
};

type SmtpError = {
  code?: unknown;
  responseCode?: unknown;
  command?: unknown;
  name?: unknown;
};

const SMTP_HOST = "smtp.gmail.com";
const SMTP_PORT = 465;
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);
const MAX_REFERENCE_LENGTH = 160;
const MAX_AUTHOR_LENGTH = 160;
const MAX_DATE_LENGTH = 96;
const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const REVIEW_ID_PATTERN = /^[a-f0-9]{64}$/;
const EMAIL_PATTERN =
  /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/i;

function normalizedEnvironmentValue(value: string | undefined): string {
  return typeof value === "string" ? value.trim() : "";
}

type AppUrl =
  | { base: string; messageIdDomain: string; errorCode: null }
  | { errorCode: "app_url_missing" | "app_url_invalid" };

/**
 * Adresse publique de l'application, lue à chaque envoi dans APP_URL.
 * HTTPS obligatoire, sauf pour le poste local. Aucune adresse de repli.
 */
function appUrl(): AppUrl {
  const raw = normalizedEnvironmentValue(process.env.APP_URL);
  if (!raw) return { errorCode: "app_url_missing" };
  if (/[\s\u0000-\u001f\u007f-\u009f]/.test(raw))
    return { errorCode: "app_url_invalid" };
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return { errorCode: "app_url_invalid" };
  }
  const local = LOCAL_HOSTS.has(url.hostname);
  const secure =
    url.protocol === "https:" || (url.protocol === "http:" && local);
  if (!secure || url.username || url.password || url.search || url.hash)
    return { errorCode: "app_url_invalid" };
  return {
    base: `${url.origin}${url.pathname.replace(/\/+$/, "")}`,
    messageIdDomain: url.hostname,
    errorCode: null,
  };
}

function gmailUser(): string {
  return normalizedEnvironmentValue(process.env.AKW_GMAIL_USER);
}

function gmailAppPassword(): string {
  return normalizedEnvironmentValue(process.env.AKW_GMAIL_APP_PASSWORD).replace(
    /\s/g,
    ""
  );
}

function configurationErrorCode(): "config_missing" | "config_invalid" | null {
  const rawUser = normalizedEnvironmentValue(process.env.AKW_GMAIL_USER);
  const rawPassword = normalizedEnvironmentValue(
    process.env.AKW_GMAIL_APP_PASSWORD
  );
  if (!rawUser || !rawPassword) {
    return "config_missing";
  }
  return gmailConfigurationReady() ? null : "config_invalid";
}

function isValidEmail(value: string): boolean {
  return (
    value.length > 0 &&
    value.length <= 254 &&
    !/[\r\n\u0000-\u001f\u007f-\u009f]/.test(value) &&
    !/[\s,;<>()[\]]/.test(value) &&
    EMAIL_PATTERN.test(value)
  );
}

function emailComparisonValue(value: string): string {
  return value.toLowerCase();
}

function normalizeUntrustedText(value: string, maxLength: number): string {
  return value
    .normalize("NFKC")
    .replace(/[\u0000-\u001f\u007f-\u009f]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maxLength);
}

function kindLabel(kind: ReviewMail["kind"]): string {
  switch (kind) {
    case "affaire":
      return "devis";
    case "factureClient":
      return "facture client";
    case "factureFournisseur":
      return "facture fournisseur";
  }
}

function validateReviewMail(mail: ReviewMail): void {
  if (!REVIEW_ID_PATTERN.test(mail.id)) {
    throw new TypeError("invalid review id");
  }
  if (!UUID_PATTERN.test(mail.affairId)) {
    throw new TypeError("invalid affair id");
  }
  if (
    !Object.hasOwn(
      { affaire: true, factureClient: true, factureFournisseur: true },
      mail.kind
    )
  ) {
    throw new TypeError("invalid review kind");
  }
  if (!normalizeUntrustedText(mail.reference, MAX_REFERENCE_LENGTH)) {
    throw new TypeError("invalid review reference");
  }
  if (!normalizeUntrustedText(mail.submittedBy, MAX_AUTHOR_LENGTH)) {
    throw new TypeError("invalid review author");
  }
  if (!normalizeUntrustedText(mail.submittedAt, MAX_DATE_LENGTH)) {
    throw new TypeError("invalid review date");
  }
}

function validateMailbox(value: string, field: string): string {
  const normalized = normalizeUntrustedText(value, 254);
  if (normalized !== value || !isValidEmail(value)) {
    throw new TypeError(`invalid ${field}`);
  }
  return value;
}

function classifySmtpError(error: unknown): string {
  const smtpError = (
    typeof error === "object" && error !== null ? error : {}
  ) as SmtpError;
  const code =
    typeof smtpError.code === "string" ? smtpError.code.toUpperCase() : "";
  const responseCode =
    typeof smtpError.responseCode === "number"
      ? smtpError.responseCode
      : undefined;

  if (code === "EAUTH") {
    return "smtp_auth";
  }
  if (responseCode !== undefined && responseCode >= 500) {
    return "smtp_response_5xx";
  }
  if (responseCode !== undefined && responseCode >= 400) {
    return "smtp_response_4xx";
  }
  if (
    code === "ETIMEDOUT" ||
    code.includes("TIMEOUT") ||
    code.includes("TIMEDOUT")
  ) {
    return "smtp_timeout";
  }
  if (
    [
      "ECONNECTION",
      "ECONNREFUSED",
      "ECONNRESET",
      "EHOSTUNREACH",
      "ENETUNREACH",
      "ENOTFOUND",
      "EPIPE",
      "ESOCKET",
      "ETLS",
    ].includes(code)
  ) {
    return "smtp_network";
  }
  return "smtp_unknown";
}

function transportOptions() {
  const user = gmailUser();
  const pass = gmailAppPassword();
  return {
    host: SMTP_HOST,
    port: SMTP_PORT,
    secure: true,
    auth: { user, pass },
    tls: { rejectUnauthorized: true },
    connectionTimeout: 5_000,
    greetingTimeout: 5_000,
    socketTimeout: 10_000,
    logger: false,
    debug: false,
  } as const;
}

function closeTransport(transport: Transporter): void {
  try {
    transport.close();
  } catch {
    // Closing is best effort; never replace the safe outcome with a transport error.
  }
}

export function gmailConfigurationReady(): boolean {
  const user = gmailUser();
  const password = gmailAppPassword();
  return isValidEmail(user) && /^[a-z0-9]{16}$/i.test(password);
}

export function buildReviewMessage(
  mail: ReviewMail,
  recipient: string,
  sender: string
): SendMailOptions {
  validateReviewMail(mail);
  const safeRecipient = validateMailbox(recipient, "recipient");
  const safeSender = validateMailbox(sender, "sender");
  const reference = normalizeUntrustedText(
    mail.reference,
    MAX_REFERENCE_LENGTH
  );
  const submittedBy = normalizeUntrustedText(
    mail.submittedBy,
    MAX_AUTHOR_LENGTH
  );
  const submittedAt = normalizeUntrustedText(mail.submittedAt, MAX_DATE_LENGTH);
  const label = kindLabel(mail.kind);
  const app = appUrl();
  if (app.errorCode !== null) {
    throw new TypeError("invalid app url");
  }
  const link = `${app.base}/affaires/${mail.affairId}`;

  return {
    from: safeSender,
    to: safeRecipient,
    subject: `AKW – ${label} ${reference} à valider`,
    text: [
      `Type : ${label}`,
      `Référence : ${reference}`,
      `Auteur : ${submittedBy}`,
      `Date : ${submittedAt}`,
      `Lien : ${link}`,
    ].join("\n"),
    messageId: `<akw-review-${mail.id}@${app.messageIdDomain}>`,
  };
}

export async function sendReviewMail(
  mail: ReviewMail,
  recipient: string
): Promise<MailOutcome> {
  // Sans adresse publique valide, aucun lien fiable : rien n'est envoyé.
  const app = appUrl();
  if (app.errorCode !== null) {
    return { status: "failed", errorCode: app.errorCode };
  }

  const configurationError = configurationErrorCode();
  if (configurationError) {
    return { status: "failed", errorCode: configurationError };
  }

  let safeRecipient: string;
  try {
    safeRecipient = validateMailbox(recipient, "recipient");
  } catch {
    return { status: "failed", errorCode: "recipient_invalid" };
  }

  let message: SendMailOptions;
  try {
    message = buildReviewMessage(mail, safeRecipient, gmailUser());
  } catch {
    return { status: "failed", errorCode: "message_invalid" };
  }

  let transport: Transporter | undefined;
  try {
    transport = createTransport(transportOptions());
    const result = await transport.sendMail(message);
    const accepted = Array.isArray(result.accepted) ? result.accepted : [];
    const rejected = Array.isArray(result.rejected) ? result.rejected : [];
    const target = emailComparisonValue(safeRecipient);
    const targetAccepted = accepted.some(
      address =>
        typeof address === "string" && emailComparisonValue(address) === target
    );
    const hasRejection = rejected.length > 0;

    if (targetAccepted && !hasRejection) {
      return { status: "accepted", errorCode: null };
    }
    return { status: "failed", errorCode: "smtp_rejected" };
  } catch (error) {
    const errorCode = classifySmtpError(error);
    return {
      status:
        errorCode === "smtp_auth" || errorCode.startsWith("smtp_response_")
          ? "failed"
          : "uncertain",
      errorCode,
    };
  } finally {
    if (transport) {
      closeTransport(transport);
    }
  }
}

export async function verifyGmailConnection(): Promise<{
  ok: boolean;
  errorCode: string | null;
}> {
  const configurationError = configurationErrorCode();
  if (configurationError) {
    return { ok: false, errorCode: configurationError };
  }

  let transport: Transporter | undefined;
  try {
    transport = createTransport(transportOptions());
    await transport.verify();
    return { ok: true, errorCode: null };
  } catch (error) {
    return { ok: false, errorCode: classifySmtpError(error) };
  } finally {
    if (transport) {
      closeTransport(transport);
    }
  }
}
