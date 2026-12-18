// APP_URL : adresse publique de l'application dans l'e-mail de validation.
// Lue au moment de l'envoi, HTTPS obligatoire sauf localhost, domaine du
// Message-ID déduit. Absente ou invalide : rien n'est envoyé, code explicite,
// message compréhensible à l'écran. Aucune adresse de repli.
import { readFileSync } from "node:fs";
import path from "node:path";
import type { Transporter } from "nodemailer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const nodemailerMock = vi.hoisted(() => ({ createTransport: vi.fn() }));
vi.mock("nodemailer", () => nodemailerMock);

import { buildReviewMessage, sendReviewMail, type ReviewMail } from "./reviewMail";
import { notificationView } from "./reviewNotifications";
import type { ReviewNotification } from "../drizzle/notificationSchema";

const recipient = "principal@example.com";
const mail: ReviewMail = {
  id: "b".repeat(64),
  kind: "affaire",
  reference: "DEV-2026-001",
  submittedBy: "Opérations",
  submittedAt: "2026-12-18T10:00:00.000Z",
  affairId: "123e4567-e89b-12d3-a456-426614174000",
};

function acceptingTransport() {
  const transport = {
    sendMail: vi.fn().mockResolvedValue({ accepted: [recipient], rejected: [] }),
    verify: vi.fn(),
    close: vi.fn(),
  } as unknown as Transporter;
  nodemailerMock.createTransport.mockReturnValue(transport);
  return transport;
}

beforeEach(() => {
  process.env.AKW_GMAIL_USER = "akw@example.com";
  process.env.AKW_GMAIL_APP_PASSWORD = "abcdefghijklmnop";
  delete process.env.APP_URL;
  nodemailerMock.createTransport.mockReset();
});

afterEach(() => {
  delete process.env.AKW_GMAIL_USER;
  delete process.env.AKW_GMAIL_APP_PASSWORD;
  delete process.env.APP_URL;
});

describe("APP_URL valide", () => {
  it("donne le lien et le domaine du Message-ID", () => {
    process.env.APP_URL = "https://gestion.akw.example";
    const message = buildReviewMessage(mail, recipient, "akw@example.com");
    expect(String(message.text)).toContain(
      `Lien : https://gestion.akw.example/affaires/${mail.affairId}`
    );
    expect(message.messageId).toBe(`<akw-review-${mail.id}@gestion.akw.example>`);
  });

  it("est lue au moment de l'envoi, pas au chargement du module", () => {
    process.env.APP_URL = "https://un.akw.example/";
    const first = buildReviewMessage(mail, recipient, "akw@example.com");
    process.env.APP_URL = "https://deux.akw.example";
    const second = buildReviewMessage(mail, recipient, "akw@example.com");
    expect(String(first.text)).toContain("https://un.akw.example/affaires/");
    expect(String(second.text)).toContain("https://deux.akw.example/affaires/");
    expect(second.messageId).toContain("@deux.akw.example>");
  });

  it.each(["http://localhost:3000", "http://127.0.0.1:3000"])(
    "admet HTTP pour le poste local : %s",
    async url => {
      process.env.APP_URL = url;
      const transport = acceptingTransport();
      await expect(sendReviewMail(mail, recipient)).resolves.toEqual({
        status: "accepted",
        errorCode: null,
      });
      expect(vi.mocked(transport.sendMail)).toHaveBeenCalledTimes(1);
    }
  );
});

describe("APP_URL absente ou invalide : rien n'est envoyé", () => {
  it("absente : app_url_missing", async () => {
    acceptingTransport();
    await expect(sendReviewMail(mail, recipient)).resolves.toEqual({
      status: "failed",
      errorCode: "app_url_missing",
    });
    expect(nodemailerMock.createTransport).not.toHaveBeenCalled();
  });

  it("vide : app_url_missing", async () => {
    process.env.APP_URL = "   ";
    await expect(sendReviewMail(mail, recipient)).resolves.toEqual({
      status: "failed",
      errorCode: "app_url_missing",
    });
    expect(nodemailerMock.createTransport).not.toHaveBeenCalled();
  });

  it.each([
    "http://gestion.akw.example",
    "gestion.akw.example",
    "ftp://gestion.akw.example",
    "https://user:secret@gestion.akw.example",
    "https://gestion.akw.example/?x=1",
    "https://gestion.akw.example/#ancre",
    "pas une adresse",
  ])("invalide : %s", async url => {
    process.env.APP_URL = url;
    acceptingTransport();
    await expect(sendReviewMail(mail, recipient)).resolves.toEqual({
      status: "failed",
      errorCode: "app_url_invalid",
    });
    expect(nodemailerMock.createTransport).not.toHaveBeenCalled();
  });

  it("aucune adresse de repli dans le code d'envoi", () => {
    const source = readFileSync(path.join(import.meta.dirname, "reviewMail.ts"), "utf8");
    expect(source).not.toMatch(/manus\.space/i);
    expect(source).toContain("process.env.APP_URL");
  });
});

describe("message à l'écran", () => {
  const row = (errorCode: string): ReviewNotification =>
    ({
      id: mail.id,
      status: "failed",
      errorCode,
      attempts: 1,
      acceptedAt: null,
      updatedAt: new Date(),
    }) as unknown as ReviewNotification;

  it.each(["app_url_missing", "app_url_invalid"])(
    "%s : message explicite, notification reprenable",
    code => {
      const view = notificationView(row(code));
      expect(view.status).toBe("failed");
      expect(view.canRetry).toBe(true);
      expect(view.message).toContain("APP_URL");
      expect(view.message).toContain("reste soumis");
      expect(view.message).toContain("reprendre");
    }
  );

  it("contrôle : un code inconnu garde le message générique", () => {
    expect(notificationView(row("inconnu")).message).not.toContain("APP_URL");
  });
});
