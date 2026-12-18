import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import type { SendMailOptions, Transporter } from "nodemailer";

const nodemailerMock = vi.hoisted(() => ({
  createTransport: vi.fn(),
}));

vi.mock("nodemailer", () => nodemailerMock);

import {
  buildReviewMessage,
  gmailConfigurationReady,
  sendReviewMail,
  verifyGmailConnection,
  type ReviewMail,
} from "./reviewMail";

const recipient = "principal@example.com";
const sender = "akw@example.com";
const appPassword = "abcdefghijklmnop";
const appUrl = "https://akw.example.com";
const mail: ReviewMail = {
  id: "a".repeat(64),
  kind: "factureClient",
  reference: "FC-2026-001",
  submittedBy: "opérateur@example.com",
  submittedAt: "2026-12-14T15:39:49.000Z",
  affairId: "123e4567-e89b-12d3-a456-426614174000",
};

function makeTransport(overrides: Partial<Transporter> = {}): Transporter {
  return {
    sendMail: vi
      .fn()
      .mockResolvedValue({ accepted: [recipient], rejected: [] }),
    verify: vi.fn().mockResolvedValue(true),
    close: vi.fn(),
    ...overrides,
  } as unknown as Transporter;
}

beforeEach(() => {
  process.env.AKW_GMAIL_USER = sender;
  process.env.AKW_GMAIL_APP_PASSWORD = appPassword;
  process.env.APP_URL = appUrl;
  nodemailerMock.createTransport.mockReset();
});

afterEach(() => {
  delete process.env.AKW_GMAIL_USER;
  delete process.env.AKW_GMAIL_APP_PASSWORD;
  delete process.env.APP_URL;
});

describe("gmailConfigurationReady", () => {
  it("rejects empty and malformed configuration", () => {
    delete process.env.AKW_GMAIL_USER;
    delete process.env.AKW_GMAIL_APP_PASSWORD;
    expect(gmailConfigurationReady()).toBe(false);

    process.env.AKW_GMAIL_USER = "not-an-email\n";
    process.env.AKW_GMAIL_APP_PASSWORD = "short";
    expect(gmailConfigurationReady()).toBe(false);
  });

  it("accepts a 16-character app password with display spaces", () => {
    process.env.AKW_GMAIL_APP_PASSWORD = "abcd efgh ijkl mnop";
    expect(gmailConfigurationReady()).toBe(true);
  });
});

describe("buildReviewMessage", () => {
  it("builds the minimal text-only review message and stable message id", () => {
    const message = buildReviewMessage(mail, recipient, sender);

    expect(message).toEqual({
      from: sender,
      to: recipient,
      subject: "AKW – facture client FC-2026-001 à valider",
      text: [
        "Type : facture client",
        "Référence : FC-2026-001",
        "Auteur : opérateur@example.com",
        "Date : 2026-12-14T15:39:49.000Z",
        "Lien : https://akw.example.com/affaires/123e4567-e89b-12d3-a456-426614174000",
      ].join("\n"),
      messageId: `<akw-review-${"a".repeat(64)}@akw.example.com>`,
    });
    expect(message).not.toHaveProperty("html");
    expect(message).not.toHaveProperty("attachments");
  });

  it("removes control characters and prevents header injection", () => {
    const sanitized = buildReviewMessage(
      {
        ...mail,
        reference: "REF\r\nBcc: evil@example.com",
        submittedBy: "Alice\nInternal note\t",
        submittedAt: "2026-12-14\r\nX-Header: bad",
      },
      recipient,
      sender
    );

    expect(sanitized.subject).toBe(
      "AKW – facture client REF Bcc: evil@example.com à valider"
    );
    expect(sanitized.text).toContain("Référence : REF Bcc: evil@example.com");
    expect(sanitized.text).toContain("Auteur : Alice Internal note");
    expect(sanitized.text).toContain("Date : 2026-12-14 X-Header: bad");
    expect(sanitized.subject).not.toMatch(/[\r\n]/);
    expect(sanitized.text).not.toMatch(
      /[\u0000-\u0009\u000b-\u001f\u007f-\u009f]/
    );
  });

  it("rejects invalid mailboxes, ids and non-UUID affair ids", () => {
    expect(() =>
      buildReviewMessage(mail, "a@b.com,evil@b.com", sender)
    ).toThrow();
    expect(() =>
      buildReviewMessage(mail, recipient, "sender\r\nBcc:evil@example.com")
    ).toThrow();
    expect(() =>
      buildReviewMessage({ ...mail, id: "not-a-hash" }, recipient, sender)
    ).toThrow();
    expect(() =>
      buildReviewMessage(
        { ...mail, affairId: "../../private" },
        recipient,
        sender
      )
    ).toThrow();
  });
});

describe("sendReviewMail", () => {
  it("configures Gmail TLS, certificate verification and bounded timeouts", async () => {
    const transport = makeTransport();
    nodemailerMock.createTransport.mockReturnValue(transport);

    const result = await sendReviewMail(mail, recipient);

    expect(result).toEqual({ status: "accepted", errorCode: null });
    expect(nodemailerMock.createTransport).toHaveBeenCalledWith({
      host: "smtp.gmail.com",
      port: 465,
      secure: true,
      auth: { user: sender, pass: appPassword },
      tls: { rejectUnauthorized: true },
      connectionTimeout: 5_000,
      greetingTimeout: 5_000,
      socketTimeout: 10_000,
      logger: false,
      debug: false,
    });
    expect(transport.close).toHaveBeenCalledOnce();
  });

  it("accepts only when the target is accepted and nothing is rejected", async () => {
    const transport = makeTransport({
      sendMail: vi
        .fn()
        .mockResolvedValue({ accepted: [recipient], rejected: [] }),
    });
    nodemailerMock.createTransport.mockReturnValue(transport);

    await expect(sendReviewMail(mail, recipient)).resolves.toEqual({
      status: "accepted",
      errorCode: null,
    });

    const rejectedTransport = makeTransport({
      sendMail: vi
        .fn()
        .mockResolvedValue({
          accepted: [recipient],
          rejected: ["other@example.com"],
        }),
    });
    nodemailerMock.createTransport.mockReturnValue(rejectedTransport);
    await expect(sendReviewMail(mail, recipient)).resolves.toEqual({
      status: "failed",
      errorCode: "smtp_rejected",
    });
  });

  it("returns safe failed or uncertain outcomes for SMTP errors", async () => {
    const authTransport = makeTransport({
      sendMail: vi
        .fn()
        .mockRejectedValue(
          Object.assign(new Error("secret credential"), { code: "EAUTH" })
        ),
    });
    nodemailerMock.createTransport.mockReturnValue(authTransport);
    await expect(sendReviewMail(mail, recipient)).resolves.toEqual({
      status: "failed",
      errorCode: "smtp_auth",
    });

    const timeoutTransport = makeTransport({
      sendMail: vi
        .fn()
        .mockRejectedValue(
          Object.assign(new Error("recipient@example.com"), {
            code: "ETIMEDOUT",
          })
        ),
    });
    nodemailerMock.createTransport.mockReturnValue(timeoutTransport);
    await expect(sendReviewMail(mail, recipient)).resolves.toEqual({
      status: "uncertain",
      errorCode: "smtp_timeout",
    });

    const responseTransport = makeTransport({
      sendMail: vi
        .fn()
        .mockRejectedValue({
          responseCode: 550,
          response: "private server detail",
        }),
    });
    nodemailerMock.createTransport.mockReturnValue(responseTransport);
    await expect(sendReviewMail(mail, recipient)).resolves.toEqual({
      status: "failed",
      errorCode: "smtp_response_5xx",
    });
  });

  it("does not send or create a transport with missing configuration", async () => {
    delete process.env.AKW_GMAIL_USER;
    const result = await sendReviewMail(mail, recipient);

    expect(result).toEqual({ status: "failed", errorCode: "config_missing" });
    expect(nodemailerMock.createTransport).not.toHaveBeenCalled();
  });

  it("does not expose credentials in the message passed to Nodemailer", async () => {
    const transport = makeTransport();
    nodemailerMock.createTransport.mockReturnValue(transport);

    await sendReviewMail(mail, recipient);
    const message = vi.mocked(transport.sendMail).mock
      .calls[0]?.[0] as SendMailOptions;

    expect(JSON.stringify(message)).not.toContain(appPassword);
    expect(JSON.stringify(message)).not.toContain("secret");
    expect(message.to).toBe(recipient);
  });
});

describe("verifyGmailConnection", () => {
  it("verifies without calling sendMail and closes the transport", async () => {
    const transport = makeTransport();
    nodemailerMock.createTransport.mockReturnValue(transport);

    await expect(verifyGmailConnection()).resolves.toEqual({
      ok: true,
      errorCode: null,
    });
    expect(transport.verify).toHaveBeenCalledOnce();
    expect(transport.sendMail).not.toHaveBeenCalled();
    expect(transport.close).toHaveBeenCalledOnce();
  });

  it("returns a safe code and no raw SMTP details", async () => {
    const transport = makeTransport({
      verify: vi
        .fn()
        .mockRejectedValue(
          Object.assign(new Error("user@example.com password"), {
            code: "EAUTH",
          })
        ),
    });
    nodemailerMock.createTransport.mockReturnValue(transport);

    await expect(verifyGmailConnection()).resolves.toEqual({
      ok: false,
      errorCode: "smtp_auth",
    });
    expect(transport.close).toHaveBeenCalledOnce();
  });
});
