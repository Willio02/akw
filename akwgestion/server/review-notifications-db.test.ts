import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { and, eq, inArray } from "drizzle-orm";
import type { SendMailOptions, Transporter } from "nodemailer";
import { appRouter } from "./routers";
import type { TrpcContext } from "./_core/context";
import { getDb } from "./db";
import { akwAudit, akwRecords } from "../drizzle/akwSchema";
import { akwAccounts, akwInstallation } from "../drizzle/authSchema";
import { akwReviewNotifications } from "../drizzle/notificationSchema";
import type {
  AccountView,
  AkwRecord,
  AkwRole,
  RecordData,
  RecordKind,
} from "../shared/akw";
import type { ReviewNotification } from "../drizzle/notificationSchema";

const smtp = vi.hoisted(() => ({
  createTransport: vi.fn(),
}));

// The SMTP provider is the only mocked boundary. Routers, review business code,
// reviewNotifications and Drizzle all run against the ephemeral MySQL database.
vi.mock("nodemailer", () => smtp);

type SmtpMode = "accepted" | "auth" | "uncertain";

type Observation = {
  recordState: unknown;
  outboxStatus: ReviewNotification["status"] | undefined;
  outboxId: string | undefined;
};

const ACTIVE = process.env.MANUS_WEBDEV_TEST_ACTIVE === "1";
const suite = ACTIVE ? describe : describe.skip;

const IDS = {
  affair: "10000000-0000-4000-8000-000000000001",
  line: "10000000-0000-4000-8000-000000000002",
  archivedLine: "10000000-0000-4000-8000-000000000007",
  clientInvoice: "10000000-0000-4000-8000-000000000003",
  supplierInvoice: "10000000-0000-4000-8000-000000000004",
  supplierCredit: "10000000-0000-4000-8000-000000000005",
  invalidInvoice: "10000000-0000-4000-8000-000000000006",
} as const;

const ACCOUNT_IDS = {
  principal: 710001,
  operations: 710002,
  finance: 710003,
} as const;

const PRINCIPAL_EMAIL = "principal-review@example.invalid";
const OPERATIONS_EMAIL = "preparateur-operations@example.invalid";
const FINANCE_EMAIL = "preparateur-finance@example.invalid";
const TEST_DATE = new Date("2026-12-14T12:00:00.000Z");
const APP_URL = "https://akw.example.invalid";

let db: NonNullable<Awaited<ReturnType<typeof getDb>>>;
let seedsAllowed = false;
let smtpMode: SmtpMode = "accepted";
let observations: Observation[] = [];
let sentMessages: SendMailOptions[] = [];

const seededRecordIds = Object.values(IDS);
const seededAccountIds = Object.values(ACCOUNT_IDS);

function account(role: AkwRole): AccountView {
  const details = {
    principal: {
      id: ACCOUNT_IDS.principal,
      name: "Administrateur principal",
      email: PRINCIPAL_EMAIL,
    },
    operations: {
      id: ACCOUNT_IDS.operations,
      name: "Préparateur opérations",
      email: OPERATIONS_EMAIL,
    },
    finance: {
      id: ACCOUNT_IDS.finance,
      name: "Préparateur finance",
      email: FINANCE_EMAIL,
    },
    lecture: {
      id: 710004,
      name: "Lecture seule",
      email: "lecture@example.invalid",
    },
  }[role];
  return {
    ...details,
    role,
    active: true,
    mustChangePassword: false,
  };
}

function context(role: AkwRole): TrpcContext {
  return {
    account: account(role),
    req: {} as TrpcContext["req"],
    res: {} as TrpcContext["res"],
    user: null,
    csrf: "test-csrf-token",
    authSession: null,
  };
}

function caller(role: AkwRole) {
  return appRouter.createCaller(context(role));
}

async function record(id: string): Promise<AkwRecord> {
  const rows = await db
    .select()
    .from(akwRecords)
    .where(eq(akwRecords.id, id))
    .limit(1);
  if (!rows[0]) throw new Error(`seed record not found: ${id}`);
  return rows[0] as AkwRecord;
}

async function notificationsFor(
  recordId: string
): Promise<ReviewNotification[]> {
  return (await db
    .select()
    .from(akwReviewNotifications)
    .where(
      eq(akwReviewNotifications.recordId, recordId)
    )) as ReviewNotification[];
}

async function submit(
  recordId: string,
  role: "operations" | "finance" | "principal" = "finance"
) {
  const current = await record(recordId);
  return caller(role).business.reviewSubmit({
    id: recordId,
    version: current.version,
  });
}

async function retryPrincipal(id: string, confirmUncertain = false) {
  return caller("principal").notifications.retry({ id, confirmUncertain });
}

function stripReview(data: RecordData): RecordData {
  return Object.fromEntries(
    Object.entries(data).filter(([key]) => !key.startsWith("_review"))
  );
}

function installSmtpMock() {
  smtp.createTransport.mockImplementation(() => {
    const transport: Partial<Transporter> = {
      sendMail: vi.fn(async (message: SendMailOptions) => {
        sentMessages.push(message);
        const messageId = String(message.messageId || "");
        const notificationId = /^<akw-review-([a-f0-9]{64})@/.exec(
          messageId
        )?.[1];
        const sentRecord = notificationId
          ? (
              await db
                .select()
                .from(akwReviewNotifications)
                .where(eq(akwReviewNotifications.id, notificationId))
            )[0]
          : undefined;
        const submittedRecord = sentRecord
          ? await record(sentRecord.recordId)
          : undefined;
        observations.push({
          recordState: submittedRecord?.data._reviewState,
          outboxStatus: sentRecord?.status,
          outboxId: sentRecord?.id,
        });

        if (smtpMode === "auth") {
          throw Object.assign(
            new Error("test-only SMTP authentication failure"),
            { code: "EAUTH" }
          );
        }
        if (smtpMode === "uncertain") {
          throw Object.assign(new Error("test-only ambiguous network result"), {
            code: "ETIMEDOUT",
          });
        }
        return {
          accepted: [String(message.to)],
          rejected: [],
          envelope: { from: String(message.from), to: [String(message.to)] },
          messageId: String(message.messageId),
        };
      }),
      verify: vi.fn().mockResolvedValue(true),
      close: vi.fn(),
    };
    return transport as Transporter;
  });
}

function resetSmtp(mode: SmtpMode = "accepted") {
  smtpMode = mode;
  observations = [];
  sentMessages = [];
  smtp.createTransport.mockClear();
}

async function deleteSeeds() {
  if (!ACTIVE || !seedsAllowed)
    throw new Error("Seed/nettoyage interdit hors base isolée confirmée vide.");
  await db
    .delete(akwReviewNotifications)
    .where(inArray(akwReviewNotifications.recordId, seededRecordIds));
  await db.delete(akwAudit).where(inArray(akwAudit.recordId, seededRecordIds));
  await db.delete(akwRecords).where(inArray(akwRecords.id, seededRecordIds));
  await db.delete(akwAccounts).where(inArray(akwAccounts.id, seededAccountIds));
  await db.delete(akwInstallation).where(eq(akwInstallation.id, 1));
}

async function seedEphemeralScenario() {
  await deleteSeeds();
  await db.insert(akwAccounts).values([
    {
      id: ACCOUNT_IDS.principal,
      name: account("principal").name,
      email: PRINCIPAL_EMAIL,
      role: "principal",
      active: true,
      mustChangePassword: false,
      passwordHash: "test-only-password-hash-not-a-secret",
      version: 1,
      createdAt: TEST_DATE,
      updatedAt: TEST_DATE,
    },
    {
      id: ACCOUNT_IDS.operations,
      name: account("operations").name,
      email: OPERATIONS_EMAIL,
      role: "operations",
      active: true,
      mustChangePassword: false,
      passwordHash: "test-only-password-hash-not-a-secret",
      version: 1,
      createdAt: TEST_DATE,
      updatedAt: TEST_DATE,
    },
    {
      id: ACCOUNT_IDS.finance,
      name: account("finance").name,
      email: FINANCE_EMAIL,
      role: "finance",
      active: true,
      mustChangePassword: false,
      passwordHash: "test-only-password-hash-not-a-secret",
      version: 1,
      createdAt: TEST_DATE,
      updatedAt: TEST_DATE,
    },
  ]);
  await db.insert(akwInstallation).values({
    id: 1,
    principalId: ACCOUNT_IDS.principal,
    initializedAt: TEST_DATE,
    activationTokenHash: null,
    activationExpiresAt: null,
    activationUsedAt: TEST_DATE,
  });

  const records: Array<typeof akwRecords.$inferInsert> = [
    {
      id: IDS.affair,
      kind: "affaire",
      affairId: null,
      reference: "AFF-NTF-001",
      data: {
        date: "2026-12-14",
        client: "Client fictif notification",
        activity: "EPI",
        subject: "Équipements fictifs",
        stage: "Chiffrage",
        quoteReference: "DEV-NTF-001",
        quoteDate: "2026-12-14",
        quoteVatRate: 0,
      },
      version: 1,
      archived: false,
      createdBy: ACCOUNT_IDS.operations,
      updatedBy: ACCOUNT_IDS.operations,
      createdAt: TEST_DATE,
      updatedAt: TEST_DATE,
    },
    {
      id: IDS.line,
      kind: "chiffrage",
      affairId: IDS.affair,
      reference: "CH-NTF-001",
      data: {
        subject: "Article fictif",
        quantity: 2,
        unit: "pièces",
        buyPrice: 40,
        fees: 0,
        sellPrice: 100,
      },
      version: 1,
      archived: false,
      createdBy: ACCOUNT_IDS.operations,
      updatedBy: ACCOUNT_IDS.operations,
      createdAt: TEST_DATE,
      updatedAt: TEST_DATE,
    },
    {
      id: IDS.clientInvoice,
      kind: "factureClient",
      affairId: IDS.affair,
      reference: "FC-NTF-001",
      data: {
        party: "Client fictif notification",
        subject: "Équipements fictifs",
        date: "2026-12-14",
        deadline: "2026-12-30",
        type: "Facture",
        amountHT: 200,
        vatRate: 0,
      },
      version: 1,
      archived: false,
      createdBy: ACCOUNT_IDS.finance,
      updatedBy: ACCOUNT_IDS.finance,
      createdAt: TEST_DATE,
      updatedAt: TEST_DATE,
    },
    {
      id: IDS.supplierInvoice,
      kind: "factureFournisseur",
      affairId: IDS.affair,
      reference: "FF-NTF-001",
      data: {
        party: "Fournisseur fictif notification",
        date: "2026-12-14",
        deadline: "2026-12-30",
        type: "Facture",
        amountHT: 80,
        vatRate: 0,
        nonRecoverableVAT: 0,
      },
      version: 1,
      archived: false,
      createdBy: ACCOUNT_IDS.finance,
      updatedBy: ACCOUNT_IDS.finance,
      createdAt: TEST_DATE,
      updatedAt: TEST_DATE,
    },
    {
      id: IDS.supplierCredit,
      kind: "factureFournisseur",
      affairId: IDS.affair,
      reference: "AV-NTF-001",
      data: {
        party: "Fournisseur fictif notification",
        date: "2026-12-14",
        deadline: "2026-12-30",
        type: "Avoir",
        amountHT: 20,
        vatRate: 0,
        nonRecoverableVAT: 0,
      },
      version: 1,
      archived: false,
      createdBy: ACCOUNT_IDS.finance,
      updatedBy: ACCOUNT_IDS.finance,
      createdAt: TEST_DATE,
      updatedAt: TEST_DATE,
    },
    {
      id: IDS.invalidInvoice,
      kind: "factureClient",
      affairId: IDS.affair,
      reference: "FC-NTF-INVALID",
      data: {
        party: "Client fictif notification",
        subject: null,
        date: "2026-12-14",
        deadline: "2026-12-30",
        type: "Facture",
        amountHT: 200,
        vatRate: 0,
      },
      version: 1,
      archived: false,
      createdBy: ACCOUNT_IDS.finance,
      updatedBy: ACCOUNT_IDS.finance,
      createdAt: TEST_DATE,
      updatedAt: TEST_DATE,
    },
  ];
  await db.insert(akwRecords).values(records);
}

suite("Notifications de soumission review — intégration SQL éphémère", () => {
  beforeAll(async () => {
    if (!process.env.DATABASE_URL) {
      throw new Error(
        "MANUS_WEBDEV_TEST_ACTIVE=1 exige DATABASE_URL fourni par la base éphémère."
      );
    }
    db = (await getDb())!;
    if (!db) throw new Error("La base éphémère n’est pas disponible.");

    const [records, accounts, installation, notifications, audits] =
      await Promise.all([
        db.select().from(akwRecords),
        db.select().from(akwAccounts),
        db.select().from(akwInstallation),
        db.select().from(akwReviewNotifications),
        db.select().from(akwAudit),
      ]);
    if (
      records.length ||
      accounts.length ||
      installation.length ||
      notifications.length ||
      audits.length
    ) {
      throw new Error(
        "Garde de sécurité: la base de test n’est pas vide; aucun seed n’a été écrit."
      );
    }
    seedsAllowed = true;

    vi.stubEnv("AKW_GMAIL_USER", "sender@example.invalid");
    vi.stubEnv("AKW_GMAIL_APP_PASSWORD", "abcdefghijklmnop");
    vi.stubEnv("APP_URL", APP_URL);
    installSmtpMock();
  });

  beforeEach(async () => {
    await seedEphemeralScenario();
    resetSmtp();
  });

  afterEach(async () => {
    if (!db || !seedsAllowed) return;
    await db.delete(akwReviewNotifications);
    await db.delete(akwAudit);
    await db.delete(akwRecords);
    await db
      .delete(akwAccounts)
      .where(inArray(akwAccounts.id, seededAccountIds));
    await db.delete(akwInstallation).where(eq(akwInstallation.id, 1));
  });

  afterAll(async () => {
    if (!db) return;
    if (seedsAllowed) await deleteSeeds();
    const client = (db as unknown as { $client?: { end?: () => unknown } })
      .$client;
    if (client?.end) await client.end();
    vi.unstubAllEnvs();
  });

  it("crée une seule commande client après confirmations concurrentes et la conserve après nouvelle validation du devis", async () => {
    await submit(IDS.affair, "operations");
    const pending = await record(IDS.affair);
    const decision = {
      id: IDS.affair,
      version: pending.version,
      decision: "approved" as const,
    };
    const outcomes = await Promise.allSettled([
      caller("principal").business.reviewDecide(decision),
      caller("principal").business.reviewDecide(decision),
    ]);
    expect(
      outcomes.filter(result => result.status === "fulfilled")
    ).toHaveLength(1);
    const orders = await db
      .select()
      .from(akwRecords)
      .where(
        and(
          eq(akwRecords.kind, "commande"),
          eq(akwRecords.affairId, IDS.affair)
        )
      );
    expect(orders).toHaveLength(1);
    const order = orders[0];
    expect(order.data).toMatchObject({
      type: "Client",
      party: "Client fictif notification",
      source: "DEV-NTF-001",
      amountHT: 200,
      status: "À confirmer",
      _quoteOriginAffairId: IDS.affair,
    });
    expect(order.createdBy).toBe(ACCOUNT_IDS.principal);
    expect((await record(IDS.affair)).data).toMatchObject({
      _reviewState: "approved",
      _reviewCommandId: order.id,
      _reviewCommandCreated: true,
    });
    const line = await record(IDS.line);
    await caller("operations").business.save({
      id: line.id,
      kind: "chiffrage",
      affairId: IDS.affair,
      reference: line.reference,
      version: line.version,
      data: { ...stripReview(line.data), sellPrice: 120 },
    });
    await submit(IDS.affair, "operations");
    const revised = await record(IDS.affair);
    await caller("principal").business.reviewDecide({
      id: revised.id,
      version: revised.version,
      decision: "approved",
    });
    const after = await db
      .select()
      .from(akwRecords)
      .where(
        and(
          eq(akwRecords.kind, "commande"),
          eq(akwRecords.affairId, IDS.affair)
        )
      );
    expect(after).toEqual(orders);
    expect((await record(IDS.affair)).data._reviewCommandCreated).toBe(false);
  });

  it("ajoute trois articles sans écraser l’existant, calcule le HT serveur et journalise une seule version d’affaire", async () => {
    const beforeAffair = await record(IDS.affair);
    const beforeLine = await record(IDS.line);
    await db.insert(akwRecords).values({
      id: IDS.archivedLine,
      kind: "chiffrage",
      affairId: IDS.affair,
      reference: "DEV-NTF-001-L0001",
      data: {
        subject: "Article archivé",
        quantity: 1,
        unit: "pièce",
        buyPrice: 1,
        fees: 0,
        sellPrice: 2,
      },
      version: 2,
      archived: true,
      createdBy: ACCOUNT_IDS.operations,
      updatedBy: ACCOUNT_IDS.operations,
      createdAt: TEST_DATE,
      updatedAt: TEST_DATE,
    });

    const lines = [
      {
        subject: "Article ajouté A",
        quantity: 1.5,
        unit: "lot",
        buyPrice: 110,
        fees: 7,
        sellPrice: 1001,
      },
      {
        subject: "Article ajouté B",
        quantity: 3,
        unit: "pièces",
        buyPrice: 220,
        fees: 8,
        sellPrice: 2002,
      },
      {
        subject: "Prestation ajoutée C",
        quantity: 2.25,
        unit: "heure",
        buyPrice: 330,
        fees: 9,
        sellPrice: 3003,
      },
    ];
    const result = await caller("operations").business.addQuoteLines({
      affairId: IDS.affair,
      version: beforeAffair.version,
      lines,
    });

    const expectedAddedHT = lines.reduce(
      (total, line) => total + Math.round(line.quantity * line.sellPrice),
      0
    );
    expect(result.quoteHT).toBe(200 + expectedAddedHT);
    expect(result.added).toHaveLength(3);
    expect(new Set(result.added.map(line => line.reference)).size).toBe(3);
    expect(
      result.added.every(
        line =>
          line.reference.length <= 100 &&
          line.reference !== "DEV-NTF-001-L0001" &&
          line.reference.startsWith("DEV-NTF-001-L000")
      )
    ).toBe(true);

    const currentAffair = await record(IDS.affair);
    expect(currentAffair.version).toBe(beforeAffair.version + 1);
    expect(currentAffair.data._reviewState).toBe("draft");
    expect(await record(IDS.line)).toEqual(beforeLine);

    const activeLines = (
      await db
        .select()
        .from(akwRecords)
        .where(
          and(
            eq(akwRecords.kind, "chiffrage"),
            eq(akwRecords.affairId, IDS.affair)
          )
        )
    ).filter(line => !line.archived);
    expect(activeLines).toHaveLength(4);
    expect(
      activeLines.reduce(
        (total, line) =>
          total +
          Math.round(Number(line.data.quantity) * Number(line.data.sellPrice)),
        0
      )
    ).toBe(result.quoteHT);

    const audits = await db
      .select()
      .from(akwAudit)
      .where(eq(akwAudit.affairId, IDS.affair));
    expect(
      audits.filter(audit => audit.action === "Création article devis")
    ).toHaveLength(3);
    expect(
      audits.filter(audit => audit.action === "Ajout groupé articles devis")
    ).toHaveLength(1);
    expect(audits.every(audit => audit.affairId === IDS.affair)).toBe(true);
    expect(await notificationsFor(IDS.affair)).toHaveLength(0);
  });

  it("annule entièrement les ajouts invalides et refuse une version périmée sans créer de ligne", async () => {
    const beforeAffair = await record(IDS.affair);
    const beforeRecords = await db.select().from(akwRecords);
    const beforeAudits = await db.select().from(akwAudit);
    const validLine = {
      subject: "Ne doit pas être créée",
      quantity: 1,
      unit: "pièce",
      buyPrice: 10,
      fees: 0,
      sellPrice: 20,
    };

    await expect(
      caller("operations").business.addQuoteLines({
        affairId: IDS.affair,
        version: beforeAffair.version,
        lines: [validLine, { ...validLine, subject: "", quantity: 2 }],
      })
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(
      caller("operations").business.addQuoteLines({
        affairId: IDS.affair,
        version: beforeAffair.version,
        lines: [{ ...validLine, quantity: 0 }],
      })
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(
      caller("operations").business.addQuoteLines({
        affairId: IDS.affair,
        version: beforeAffair.version,
        lines: [{ ...validLine, sellPrice: 20.5 }],
      })
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(
      caller("operations").business.addQuoteLines({
        affairId: IDS.affair,
        version: beforeAffair.version + 1,
        lines: [validLine],
      })
    ).rejects.toMatchObject({ code: "CONFLICT" });

    expect(await record(IDS.affair)).toEqual(beforeAffair);
    expect(await db.select().from(akwRecords)).toHaveLength(
      beforeRecords.length
    );
    expect(await db.select().from(akwAudit)).toHaveLength(beforeAudits.length);
    expect(await notificationsFor(IDS.affair)).toHaveLength(0);
  });

  it("autorise le principal et Opérations, mais interdit Finance, Lecture seule et l’anonyme", async () => {
    let affair = await record(IDS.affair);
    const line = {
      subject: "Ajout autorisé",
      quantity: 1,
      unit: "pièce",
      buyPrice: 10,
      fees: 1,
      sellPrice: 20,
    };
    await caller("principal").business.addQuoteLines({
      affairId: IDS.affair,
      version: affair.version,
      lines: [line],
    });
    affair = await record(IDS.affair);
    await caller("operations").business.addQuoteLines({
      affairId: IDS.affair,
      version: affair.version,
      lines: [{ ...line, subject: "Deuxième ajout autorisé" }],
    });
    affair = await record(IDS.affair);

    for (const role of ["finance", "lecture"] as const) {
      await expect(
        caller(role).business.addQuoteLines({
          affairId: IDS.affair,
          version: affair.version,
          lines: [line],
        })
      ).rejects.toMatchObject({ code: "FORBIDDEN" });
    }
    await expect(
      appRouter
        .createCaller({ ...context("operations"), account: null })
        .business.addQuoteLines({
          affairId: IDS.affair,
          version: affair.version,
          lines: [line],
        })
    ).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    expect((await record(IDS.affair)).version).toBe(affair.version);
  });

  it("verrouille la version : deux ajouts concurrents produisent un seul groupe", async () => {
    const affair = await record(IDS.affair);
    const lines = [
      {
        subject: "Concurrent A",
        quantity: 1,
        unit: "pièce",
        buyPrice: 10,
        fees: 0,
        sellPrice: 20,
      },
      {
        subject: "Concurrent B",
        quantity: 2,
        unit: "pièces",
        buyPrice: 15,
        fees: 1,
        sellPrice: 30,
      },
    ];
    const results = await Promise.allSettled([
      caller("operations").business.addQuoteLines({
        affairId: IDS.affair,
        version: affair.version,
        lines,
      }),
      caller("operations").business.addQuoteLines({
        affairId: IDS.affair,
        version: affair.version,
        lines,
      }),
    ]);
    expect(
      results.filter(result => result.status === "fulfilled")
    ).toHaveLength(1);
    expect(results.filter(result => result.status === "rejected")).toHaveLength(
      1
    );
    expect(results.find(result => result.status === "rejected")).toMatchObject({
      reason: { code: "CONFLICT" },
    });

    const activeLines = (
      await db
        .select()
        .from(akwRecords)
        .where(
          and(
            eq(akwRecords.kind, "chiffrage"),
            eq(akwRecords.affairId, IDS.affair)
          )
        )
    ).filter(line => !line.archived);
    expect(activeLines).toHaveLength(3);
    const audits = await db
      .select()
      .from(akwAudit)
      .where(eq(akwAudit.affairId, IDS.affair));
    expect(
      audits.filter(audit => audit.action === "Ajout groupé articles devis")
    ).toHaveLength(1);
    expect(await record(IDS.affair)).toMatchObject({
      version: affair.version + 1,
    });
  });

  it("réinitialise un devis approuvé, impose une nouvelle soumission et imprime ensuite tous les articles sans coûts internes", async () => {
    const initial = await record(IDS.affair);
    await caller("operations").business.addQuoteLines({
      affairId: IDS.affair,
      version: initial.version,
      lines: [
        {
          subject: "Article imprimable A",
          quantity: 1.5,
          unit: "lot",
          buyPrice: 123,
          fees: 7,
          sellPrice: 1001,
        },
        {
          subject: "Article imprimable B",
          quantity: 2,
          unit: "pièces",
          buyPrice: 456,
          fees: 8,
          sellPrice: 2002,
        },
      ],
    });
    await expect(
      caller("operations").documents.printable({
        type: "devis",
        id: IDS.affair,
      })
    ).rejects.toMatchObject({ code: "FORBIDDEN" });

    await submit(IDS.affair, "operations");
    const submitted = await record(IDS.affair);
    expect(await notificationsFor(IDS.affair)).toHaveLength(1);
    await caller("principal").business.reviewDecide({
      id: IDS.affair,
      version: submitted.version,
      decision: "approved",
    });
    const approved = await record(IDS.affair);
    const printed = await caller("principal").documents.printable({
      type: "devis",
      id: IDS.affair,
    });
    expect(printed.lines).toHaveLength(3);
    expect(printed.totals?.ht).toBe(200 + 1502 + 4004);
    expect(JSON.stringify(printed)).not.toContain("buyPrice");
    expect(JSON.stringify(printed)).not.toContain("fees");

    await caller("operations").business.addQuoteLines({
      affairId: IDS.affair,
      version: approved.version,
      lines: [
        {
          subject: "Article après approbation",
          quantity: 1,
          unit: "pièce",
          buyPrice: 999,
          fees: 11,
          sellPrice: 3003,
        },
      ],
    });
    const draft = await record(IDS.affair);
    expect(draft.version).toBe(approved.version + 1);
    expect(draft.data._reviewState).toBe("draft");
    await expect(
      caller("principal").documents.printable({
        type: "devis",
        id: IDS.affair,
      })
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(await notificationsFor(IDS.affair)).toHaveLength(1);

    await submit(IDS.affair, "operations");
    const resubmitted = await record(IDS.affair);
    const notifications = await notificationsFor(IDS.affair);
    expect(notifications).toHaveLength(2);
    expect(
      notifications.find(row => row.submissionVersion === resubmitted.version)
    ).toMatchObject({
      recordId: IDS.affair,
      submissionVersion: resubmitted.version,
      status: "accepted",
    });
    await caller("principal").business.reviewDecide({
      id: IDS.affair,
      version: resubmitted.version,
      decision: "approved",
    });
    const finalPrint = await caller("principal").documents.printable({
      type: "devis",
      id: IDS.affair,
    });
    expect(finalPrint.lines).toHaveLength(4);
    expect(finalPrint.lines.map(line => line.description)).toEqual([
      "Article fictif",
      "Article imprimable A",
      "Article imprimable B",
      "Article après approbation",
    ]);
    expect(finalPrint.totals?.ht).toBe(200 + 1502 + 4004 + 3003);
    expect(JSON.stringify(finalPrint)).not.toContain("123");
    expect(JSON.stringify(finalPrint)).not.toContain("buyPrice");
    expect(JSON.stringify(finalPrint)).not.toContain("fees");
  });

  it("soumet devis, facture client et fournisseur/avoir, avec une seule outbox par version et le principal comme destinataire", async () => {
    const submissions = [
      { id: IDS.affair, role: "operations" as const, reference: "DEV-NTF-001" },
      {
        id: IDS.clientInvoice,
        role: "finance" as const,
        reference: "FC-NTF-001",
      },
      {
        id: IDS.supplierCredit,
        role: "finance" as const,
        reference: "AV-NTF-001",
      },
    ];

    for (const submission of submissions) {
      const previous = await record(submission.id);
      await submit(submission.id, submission.role);
      const current = await record(submission.id);
      expect(current.version).toBe(previous.version + 1);
      expect(current.data._reviewState).toBe("pending");

      const rows = await notificationsFor(submission.id);
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        recordId: submission.id,
        submissionVersion: current.version,
        reference: submission.reference,
        status: "accepted",
        attempts: 1,
      });
      expect(observations.at(-1)).toMatchObject({
        recordState: "pending",
        outboxStatus: "sending",
        outboxId: rows[0].id,
      });
      const lastMessage = sentMessages.at(-1)!;
      expect(lastMessage.to).toBe(PRINCIPAL_EMAIL);
      expect(lastMessage.to).not.toBe(OPERATIONS_EMAIL);
      expect(lastMessage.to).not.toBe(FINANCE_EMAIL);
      expect(String(lastMessage.text)).not.toContain("200");
      expect(String(lastMessage.text)).not.toContain("marge");

      await expect(
        submit(submission.id, submission.role)
      ).rejects.toMatchObject({ code: "CONFLICT" });
      expect(await notificationsFor(submission.id)).toHaveLength(1);
    }
    expect(smtp.createTransport).toHaveBeenCalledTimes(3);
    expect(sentMessages).toHaveLength(3);
  });

  it("n’envoie rien et ne crée aucune outbox si la validation est manquante, la version périmée ou l’accès interdit", async () => {
    await expect(submit(IDS.invalidInvoice, "finance")).rejects.toMatchObject({
      code: "BAD_REQUEST",
    });
    await expect(submit(IDS.clientInvoice, "operations")).rejects.toMatchObject(
      { code: "FORBIDDEN" }
    );
    const current = await record(IDS.supplierInvoice);
    await expect(
      caller("finance").business.reviewSubmit({
        id: IDS.supplierInvoice,
        version: current.version + 1,
      })
    ).rejects.toMatchObject({ code: "CONFLICT" });

    expect(smtp.createTransport).not.toHaveBeenCalled();
    expect(await db.select().from(akwReviewNotifications)).toHaveLength(0);
    expect(
      (await record(IDS.invalidInvoice)).data._reviewState
    ).toBeUndefined();
  });

  it("conserve pending après EAUTH et permet la reprise explicite du principal", async () => {
    resetSmtp("auth");
    await submit(IDS.clientInvoice, "finance");
    const [row] = await notificationsFor(IDS.clientInvoice);
    expect(row).toMatchObject({
      status: "failed",
      errorCode: "smtp_auth",
      attempts: 1,
    });
    expect((await record(IDS.clientInvoice)).data._reviewState).toBe("pending");

    await expect(
      caller("operations").notifications.retry({
        id: row.id,
        confirmUncertain: false,
      })
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(
      caller("finance").notifications.retry({
        id: row.id,
        confirmUncertain: false,
      })
    ).rejects.toMatchObject({ code: "FORBIDDEN" });

    resetSmtp("accepted");
    const result = await retryPrincipal(row.id);
    expect(result).toMatchObject({ status: "accepted", attempts: 2 });
    expect((await notificationsFor(IDS.clientInvoice))[0]).toMatchObject({
      status: "accepted",
      attempts: 2,
    });
    expect(sentMessages).toHaveLength(1);
    expect(sentMessages[0].to).toBe(PRINCIPAL_EMAIL);
  });

  it("APP_URL absente : soumission conservée, échec explicite affiché, puis reprise par le principal", async () => {
    vi.stubEnv("APP_URL", "");
    try {
      await submit(IDS.clientInvoice, "finance");
      const [row] = await notificationsFor(IDS.clientInvoice);
      expect(row).toMatchObject({
        status: "failed",
        errorCode: "app_url_missing",
        attempts: 1,
      });
      expect((await record(IDS.clientInvoice)).data._reviewState).toBe(
        "pending"
      );
      expect(smtp.createTransport).not.toHaveBeenCalled();

      const view = await caller("principal").notifications.status({
        recordId: IDS.clientInvoice,
      });
      expect(view).toMatchObject({ status: "failed", canRetry: true });
      expect(view?.message).toContain("APP_URL");

      vi.stubEnv("APP_URL", APP_URL);
      const result = await retryPrincipal(row.id);
      expect(result).toMatchObject({ status: "accepted", attempts: 2 });
      expect(sentMessages).toHaveLength(1);
      expect(String(sentMessages[0].text)).toContain(
        `Lien : ${APP_URL}/affaires/`
      );
      expect(sentMessages[0].messageId).toContain("@akw.example.invalid>");
    } finally {
      vi.stubEnv("APP_URL", APP_URL);
    }
  });

  it("contrôle les droits de configuration/status et refuse la reprise d’une notification acceptée", async () => {
    await submit(IDS.supplierInvoice, "finance");
    const [row] = await notificationsFor(IDS.supplierInvoice);

    await expect(
      caller("operations").notifications.configuration()
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(
      caller("operations").notifications.status({
        recordId: IDS.supplierInvoice,
      })
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(
      caller("operations").notifications.retry({
        id: row.id,
        confirmUncertain: false,
      })
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(
      caller("principal").notifications.configuration()
    ).resolves.toEqual({
      configured: true,
      provider: "Gmail / Google Workspace",
    });
    await expect(
      caller("finance").notifications.status({ recordId: IDS.supplierInvoice })
    ).resolves.toMatchObject({ status: "accepted" });
    await expect(
      caller("principal").notifications.retry({
        id: row.id,
        confirmUncertain: false,
      })
    ).rejects.toMatchObject({ code: "CONFLICT" });
  });

  it("interdit une seconde soumission pending, puis rend l’ancienne reprise obsolete après refus ou modification", async () => {
    resetSmtp("auth");
    await submit(IDS.clientInvoice, "finance");
    const firstRow = (await notificationsFor(IDS.clientInvoice))[0];
    await expect(submit(IDS.clientInvoice, "finance")).rejects.toMatchObject({
      code: "CONFLICT",
    });

    await caller("principal").business.reviewDecide({
      id: IDS.clientInvoice,
      version: (await record(IDS.clientInvoice)).version,
      decision: "rejected",
      reason: "Montant fictif à revoir",
    });
    await expect(retryPrincipal(firstRow.id)).resolves.toMatchObject({
      status: "obsolete",
    });
    expect(smtp.createTransport).toHaveBeenCalledTimes(1);

    resetSmtp("accepted");
    await submit(IDS.clientInvoice, "finance");
    const secondRow = (await notificationsFor(IDS.clientInvoice)).find(
      row => row.id !== firstRow.id
    )!;
    expect(secondRow.submissionVersion).toBeGreaterThan(
      firstRow.submissionVersion
    );

    resetSmtp("auth");
    await submit(IDS.supplierInvoice, "finance");
    const modifiedRow = (await notificationsFor(IDS.supplierInvoice))[0];
    const supplier = await record(IDS.supplierInvoice);
    await caller("finance").business.save({
      id: supplier.id,
      version: supplier.version,
      kind: supplier.kind,
      reference: supplier.reference,
      affairId: supplier.affairId!,
      data: stripReview(supplier.data),
    });
    expect((await record(IDS.supplierInvoice)).data._reviewState).toBe("draft");
    await expect(retryPrincipal(modifiedRow.id)).resolves.toMatchObject({
      status: "obsolete",
    });
    expect((await notificationsFor(IDS.supplierInvoice))[0].status).toBe(
      "obsolete"
    );
  });

  it("ne reprend pas un résultat réseau ambigu sans confirmation, puis accepte la reprise confirmée", async () => {
    resetSmtp("uncertain");
    await submit(IDS.clientInvoice, "finance");
    const [row] = await notificationsFor(IDS.clientInvoice);
    expect(row).toMatchObject({
      status: "uncertain",
      errorCode: "smtp_timeout",
      attempts: 1,
    });

    await expect(retryPrincipal(row.id)).rejects.toMatchObject({
      code: "BAD_REQUEST",
    });
    expect(smtp.createTransport).toHaveBeenCalledTimes(1);
    resetSmtp("accepted");
    await expect(retryPrincipal(row.id, true)).resolves.toMatchObject({
      status: "accepted",
      attempts: 2,
    });
    expect(smtp.createTransport).toHaveBeenCalledTimes(1);
  });

  it("utilise le CAS pour que deux reprises concurrentes ne produisent qu’un SMTP", async () => {
    for (let cycle = 0; cycle < 20; cycle++) {
      if (cycle) await seedEphemeralScenario();
      resetSmtp("auth");
      await submit(IDS.clientInvoice, "finance");
      const [row] = await notificationsFor(IDS.clientInvoice);
      resetSmtp("accepted");

      const results = await Promise.allSettled([
        retryPrincipal(row.id),
        retryPrincipal(row.id),
      ]);
      const fulfilled = results.filter(result => result.status === "fulfilled");
      const rejected = results.filter(result => result.status === "rejected");
      expect(fulfilled).toHaveLength(1);
      expect(rejected).toHaveLength(1);
      expect(
        (fulfilled[0] as PromiseFulfilledResult<unknown>).value
      ).toMatchObject({ status: "accepted", attempts: 2 });
      expect((rejected[0] as PromiseRejectedResult).reason).toMatchObject({
        code: "CONFLICT",
      });
      expect(smtp.createTransport).toHaveBeenCalledTimes(1);
      expect((await notificationsFor(IDS.clientInvoice))[0]).toMatchObject({
        status: "accepted",
        attempts: 2,
      });
    }
  });
});
