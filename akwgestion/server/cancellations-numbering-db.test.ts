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
import { and, eq } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import type { SendMailOptions, Transporter } from "nodemailer";
import { appRouter } from "./routers";
import type { TrpcContext } from "./_core/context";
import { getDb } from "./db";
import { akwAudit, akwRecords } from "../drizzle/akwSchema";
import { akwAccounts, akwInstallation } from "../drizzle/authSchema";
import { akwReviewNotifications } from "../drizzle/notificationSchema";
import { akwDocumentSequences } from "../drizzle/numberingSchema";
import { akwClients, akwSuppliers } from "../drizzle/partySchema";
import { akwArticles } from "../drizzle/catalogSchema";
import type {
  AccountView,
  AkwRecord,
  AkwRole,
  RecordData,
  RecordKind,
} from "../shared/akw";

const smtp = vi.hoisted(() => ({
  createTransport: vi.fn(),
}));

// SMTP is the only external boundary mocked here. Router, business layer and
// Drizzle still execute against the ephemeral SQL database.
vi.mock("nodemailer", () => smtp);

const ACTIVE = process.env.MANUS_WEBDEV_TEST_ACTIVE === "1";
const suite = ACTIVE ? describe : describe.skip;
const TEST_DATE = new Date("2026-12-14T12:00:00.000Z");

const ACCOUNT_IDS = {
  principal: 760001,
  operations: 760002,
  finance: 760003,
} as const;

const LEGACY_IDS = {
  affair: "60000000-0000-4000-8000-000000000001",
  line: "60000000-0000-4000-8000-000000000002",
  command: "60000000-0000-4000-8000-000000000003",
} as const;

let db: NonNullable<Awaited<ReturnType<typeof getDb>>>;
let seedsAllowed = false;

function account(role: AkwRole): AccountView {
  const details = {
    principal: {
      id: ACCOUNT_IDS.principal,
      name: "Administrateur annulations",
      email: "principal-cancellations@example.invalid",
    },
    operations: {
      id: ACCOUNT_IDS.operations,
      name: "Opérations annulations",
      email: "operations-cancellations@example.invalid",
    },
    finance: {
      id: ACCOUNT_IDS.finance,
      name: "Finance annulations",
      email: "finance-cancellations@example.invalid",
    },
    lecture: {
      id: 760004,
      name: "Lecture annulations",
      email: "lecture-cancellations@example.invalid",
    },
  }[role];
  return { ...details, role, active: true, mustChangePassword: false };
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

function anonymousCaller(role: AkwRole = "operations") {
  return appRouter.createCaller({ ...context(role), account: null });
}

async function record(id: string): Promise<AkwRecord> {
  const rows = await db
    .select()
    .from(akwRecords)
    .where(eq(akwRecords.id, id))
    .limit(1);
  if (!rows[0]) throw new Error(`record not found: ${id}`);
  return rows[0] as AkwRecord;
}

async function auditsFor(recordId: string) {
  return db.select().from(akwAudit).where(eq(akwAudit.recordId, recordId));
}

function configureSmtp() {
  smtp.createTransport.mockImplementation(() => {
    const transport: Partial<Transporter> = {
      sendMail: vi.fn(async (message: SendMailOptions) => ({
        accepted: [String(message.to)],
        rejected: [],
        envelope: { from: String(message.from), to: [String(message.to)] },
        messageId: String(message.messageId || "<test-mail@example.invalid>"),
      })),
      verify: vi.fn().mockResolvedValue(true),
      close: vi.fn(),
    };
    return transport as Transporter;
  });
}

function resetMocks() {
  smtp.createTransport.mockClear();
  configureSmtp();
}

async function cleanIsolatedDatabase() {
  if (!ACTIVE || !seedsAllowed)
    throw new Error("Nettoyage interdit hors base isolée confirmée vide.");
  await db.delete(akwReviewNotifications);
  await db.delete(akwAudit);
  await db.delete(akwRecords);
  await db.delete(akwDocumentSequences);
  await db.delete(akwClients);
  await db.delete(akwSuppliers);
  await db.delete(akwArticles);
  await db.delete(akwAccounts);
  await db.delete(akwInstallation);
}

async function seedAccounts() {
  await cleanIsolatedDatabase();
  await db.insert(akwAccounts).values(
    (Object.keys(ACCOUNT_IDS) as Array<keyof typeof ACCOUNT_IDS>).map(role => ({
      id: ACCOUNT_IDS[role],
      name: account(role).name,
      email: account(role).email,
      role,
      active: true,
      mustChangePassword: false,
      passwordHash: "test-only-password-hash-not-a-secret",
      version: 1,
      createdAt: TEST_DATE,
      updatedAt: TEST_DATE,
    }))
  );
  await db.insert(akwInstallation).values({
    id: 1,
    principalId: ACCOUNT_IDS.principal,
    initializedAt: TEST_DATE,
    activationTokenHash: null,
    activationExpiresAt: null,
    activationUsedAt: TEST_DATE,
  });
}

function affairData(extra: RecordData = {}): RecordData {
  return {
    date: "2026-12-14",
    client: "Client annulations",
    activity: "EPI",
    subject: "Contrat de test",
    stage: "Chiffrage",
    quoteDate: "2026-12-14",
    quoteVatRate: 0,
    ...extra,
  };
}

function lineData(extra: RecordData = {}): RecordData {
  return {
    subject: "Article de test",
    quantity: 1,
    unit: "pièce",
    buyPrice: 100,
    fees: 0,
    sellPrice: 200,
    ...extra,
  };
}

function commandData(affairId: string, extra: RecordData = {}): RecordData {
  return {
    date: "2026-12-14",
    type: "Client",
    party: "Client annulations",
    subject: "Commande de test",
    amountHT: 200,
    status: "À confirmer",
    ...extra,
  };
}

function clientInvoiceData(extra: RecordData = {}): RecordData {
  return {
    party: "Client annulations",
    subject: "Facture client de test",
    date: "2026-12-14",
    deadline: "2026-12-30",
    type: "Facture",
    amountHT: 200,
    vatRate: 0,
    ...extra,
  };
}

function supplierInvoiceData(extra: RecordData = {}): RecordData {
  return {
    party: "Fournisseur annulations",
    date: "2026-12-14",
    deadline: "2026-12-30",
    type: "Facture",
    amountHT: 100,
    vatRate: 0,
    nonRecoverableVAT: 0,
    ...extra,
  };
}

function deliveryData(commandId: string, extra: RecordData = {}): RecordData {
  return {
    commandId,
    flow: "Livraison client",
    subject: "Livraison de test",
    quantity: 1,
    status: "Prévu",
    ...extra,
  };
}

function feeData(extra: RecordData = {}): RecordData {
  return {
    date: "2026-12-14",
    subject: "Frais de transport",
    party: "Prestataire annulations",
    cost: 100,
    amountDue: 100,
    source: "JUST-FRAIS-001",
    ...extra,
  };
}

function commissionData(extra: RecordData = {}): RecordData {
  return {
    party: "Apporteur annulations",
    mode: "Fixe",
    rate: null,
    fixed: 50,
    condition: "Après encaissement client",
    agreement: "ACC-COM-001",
    ...extra,
  };
}

function paymentData(documentId: string, extra: RecordData = {}): RecordData {
  return {
    date: "2026-12-14",
    nature: "Frais",
    documentId,
    party: "Prestataire annulations",
    amount: 100,
    method: "Virement",
    transaction: "TX-PAI-001",
    ...extra,
  };
}

async function save(
  role: AkwRole,
  input: Record<string, unknown>
): Promise<AkwRecord> {
  return (await (
    caller(role).business.save as unknown as (
      value: unknown
    ) => Promise<AkwRecord>
  )(input)) as AkwRecord;
}

async function addLine(role: AkwRole, affairId: string, version: number) {
  return caller(role).business.addQuoteLines({
    affairId,
    version,
    lines: [lineData() as never],
  });
}

async function createLine(
  role: AkwRole,
  affairId: string,
  reference: string,
  extra: RecordData = {}
) {
  return save(role, {
    kind: "chiffrage",
    affairId,
    reference,
    data: lineData(extra),
  });
}

async function createCotation(
  role: AkwRole,
  affairId: string,
  reference: string,
  extra: RecordData = {}
) {
  return save(role, {
    kind: "cotation",
    affairId,
    reference,
    data: {
      date: "2026-12-14",
      supplier: "Fournisseur test",
      subject: "Offre test",
      quantity: 1,
      status: "Demandé",
      ...extra,
    },
  });
}

async function cancellationCheck(
  role: AkwRole,
  input: Record<string, unknown>
): Promise<any> {
  return (await (
    caller(role).business.cancellationCheck as unknown as (
      value: unknown
    ) => Promise<unknown>
  )(input)) as any;
}

async function cancel(
  role: AkwRole,
  input: Record<string, unknown>
): Promise<any> {
  return (await (
    caller(role).business.cancel as unknown as (
      value: unknown
    ) => Promise<unknown>
  )(input)) as any;
}

type CancellationEntry = {
  key: string;
  target: "commande" | "devis" | "affaire";
  reference: string;
  record: AkwRecord;
  affairId: string;
  affairReference: string;
  party: string | null;
  subject: string | null;
  reason: string | null;
  actor: string | null;
  date: string | null;
};

async function cancellationEntries(
  role: AkwRole
): Promise<CancellationEntry[]> {
  return (await caller(role).business.cancellations()) as CancellationEntry[];
}

async function archive(role: AkwRole, id: string, version: number) {
  return caller(role).business.archive({ id, version });
}

async function insertLegacyRows() {
  const affair = {
    id: LEGACY_IDS.affair,
    kind: "affaire",
    affairId: null,
    reference: "AFF-LEGACY-001",
    data: affairData({
      client: "Client legacy",
      subject: "Ancien dossier",
      quoteReference: "DEV-LEGACY-001",
    }),
    version: 1,
    archived: false,
    createdBy: ACCOUNT_IDS.operations,
    updatedBy: ACCOUNT_IDS.operations,
    createdAt: TEST_DATE,
    updatedAt: TEST_DATE,
  };
  const line = {
    id: LEGACY_IDS.line,
    kind: "chiffrage",
    affairId: LEGACY_IDS.affair,
    reference: "DEV-LEGACY-001-L0001",
    data: lineData(),
    version: 1,
    archived: false,
    createdBy: ACCOUNT_IDS.operations,
    updatedBy: ACCOUNT_IDS.operations,
    createdAt: TEST_DATE,
    updatedAt: TEST_DATE,
  };
  const command = {
    id: LEGACY_IDS.command,
    kind: "commande",
    affairId: LEGACY_IDS.affair,
    reference: "CMD-MANUAL-001",
    data: commandData(LEGACY_IDS.affair),
    version: 1,
    archived: false,
    createdBy: ACCOUNT_IDS.operations,
    updatedBy: ACCOUNT_IDS.operations,
    createdAt: TEST_DATE,
    updatedAt: TEST_DATE,
  };
  await db.insert(akwRecords).values([affair, line, command]);
}

suite("Annulations et numérotation — intégration SQL éphémère", () => {
  beforeAll(async () => {
    if (!process.env.DATABASE_URL)
      throw new Error(
        "MANUS_WEBDEV_TEST_ACTIVE=1 exige DATABASE_URL fourni par la base éphémère."
      );
    db = (await getDb())!;
    if (!db) throw new Error("La base éphémère est indisponible.");

    const [
      records,
      audits,
      accounts,
      installation,
      notifications,
      sequences,
      clients,
      suppliers,
      articles,
    ] = await Promise.all([
      db.select().from(akwRecords),
      db.select().from(akwAudit),
      db.select().from(akwAccounts),
      db.select().from(akwInstallation),
      db.select().from(akwReviewNotifications),
      db.select().from(akwDocumentSequences),
      db.select().from(akwClients),
      db.select().from(akwSuppliers),
      db.select().from(akwArticles),
    ]);
    if (
      records.length ||
      audits.length ||
      accounts.length ||
      installation.length ||
      notifications.length ||
      sequences.length ||
      clients.length ||
      suppliers.length ||
      articles.length
    )
      throw new Error(
        "Garde de sécurité: la base métier n’est pas vide; aucun seed n’a été écrit."
      );
    seedsAllowed = true;
    vi.stubEnv("AKW_GMAIL_USER", "sender@example.invalid");
    vi.stubEnv("AKW_GMAIL_APP_PASSWORD", "abcdefghijklmnop");
    // Sans APP_URL, aucun e-mail n'est envoyé (app_url_missing).
    vi.stubEnv("APP_URL", "https://akw.example.invalid");
    configureSmtp();
  });

  beforeEach(async () => {
    await seedAccounts();
    resetMocks();
  });

  afterEach(async () => {
    if (!db || !seedsAllowed) return;
    await cleanIsolatedDatabase();
  });

  afterAll(async () => {
    if (db && seedsAllowed) await cleanIsolatedDatabase();
    const client = (db as unknown as { $client?: { end?: () => unknown } })
      .$client;
    if (client?.end) await client.end();
    vi.unstubAllEnvs();
  });

  it("alloue les références serveur AFF/DEV/CMD/FAC/BDL et partage FAC entre client et fournisseur", async () => {
    const affair = await save("operations", {
      kind: "affaire",
      data: affairData(),
    });
    expect(affair.reference).toBe("AFF-AKW-2026-0001");
    expect(affair.data.quoteReference).toBe("DEV-AKW-2026-0001");

    const command = await save("operations", {
      kind: "commande",
      affairId: affair.id,
      data: commandData(affair.id),
    });
    const clientInvoice = await save("finance", {
      kind: "factureClient",
      affairId: affair.id,
      data: clientInvoiceData(),
    });
    const supplierInvoice = await save("finance", {
      kind: "factureFournisseur",
      affairId: affair.id,
      data: supplierInvoiceData(),
    });
    const delivery = await save("operations", {
      kind: "livraison",
      affairId: affair.id,
      data: deliveryData(command.id),
    });

    expect(command.reference).toBe("CMD-AKW-2026-0001");
    expect(clientInvoice.reference).toBe("FAC-AKW-2026-0001");
    expect(supplierInvoice.reference).toBe("FAC-AKW-2026-0002");
    expect(delivery.reference).toBe("BDL-AKW-2026-0001");
    expect(delivery.data.receipt).toBe("BDL-AKW-2026-0001");

    const sequences = await db.select().from(akwDocumentSequences);
    expect(sequences.find(row => row.id === "FAC-2026")?.value).toBe(2);
    expect(sequences.find(row => row.id === "CMD-2026")?.value).toBe(1);
    expect(sequences.find(row => row.id === "BDL-2026")?.value).toBe(1);
  });

  it("alloue FRA/PAI/COM malgré une référence saisie, sans brûler PAI après un paiement refusé", async () => {
    const affair = await save("operations", {
      kind: "affaire",
      reference: "AFF-MANUAL-FINANCE",
      data: affairData({ introducer: true }),
    });
    const fee = await save("finance", {
      kind: "frais",
      affairId: affair.id,
      reference: "FRA-MANUAL-001",
      data: feeData(),
    });
    const commission = await save("finance", {
      kind: "commission",
      affairId: affair.id,
      reference: "COM-MANUAL-001",
      data: commissionData(),
    });

    await expect(
      save("finance", {
        kind: "paiement",
        affairId: affair.id,
        reference: "PAI-MANUAL-FAILED",
        data: paymentData(fee.id, { amount: 101 }),
      })
    ).rejects.toBeTruthy();
    const payment = await save("finance", {
      kind: "paiement",
      affairId: affair.id,
      reference: "PAI-MANUAL-001",
      data: paymentData(fee.id),
    });

    expect(fee.reference).toBe("FRA-AKW-2026-0001");
    expect(payment.reference).toBe("PAI-AKW-2026-0001");
    expect(commission.reference).toBe("COM-AKW-2026-0001");
    expect(
      new Set([fee.reference, payment.reference, commission.reference])
    ).toHaveLength(3);

    await expect(
      save("finance", {
        id: fee.id,
        kind: "frais",
        affairId: affair.id,
        reference: "FRA-MODIFIED-001",
        version: fee.version,
        data: feeData(),
      })
    ).rejects.toMatchObject({ code: "CONFLICT" });
    await expect(
      save("finance", {
        id: payment.id,
        kind: "paiement",
        affairId: affair.id,
        reference: "PAI-MODIFIED-001",
        version: payment.version,
        data: paymentData(fee.id),
      })
    ).rejects.toMatchObject({ code: "CONFLICT" });
    await expect(
      save("finance", {
        id: commission.id,
        kind: "commission",
        affairId: affair.id,
        reference: "COM-MODIFIED-001",
        version: commission.version,
        data: commissionData(),
      })
    ).rejects.toMatchObject({ code: "CONFLICT" });

    const sequences = await db.select().from(akwDocumentSequences);
    expect(sequences.find(row => row.id === "FRA-2026")?.value).toBe(1);
    expect(sequences.find(row => row.id === "PAI-2026")?.value).toBe(1);
    expect(sequences.find(row => row.id === "COM-2026")?.value).toBe(1);
  });

  it("sérialise deux frais de la même année sur des affaires différentes", async () => {
    const [first, second] = await Promise.all([
      save("operations", {
        kind: "affaire",
        data: affairData({ client: "Client frais A" }),
      }),
      save("operations", {
        kind: "affaire",
        data: affairData({ client: "Client frais B" }),
      }),
    ]);
    const fees = await Promise.all([
      save("finance", {
        kind: "frais",
        affairId: first.id,
        reference: "FRA-CONCURRENT-A",
        data: feeData({ source: "JUST-FRAIS-A" }),
      }),
      save("finance", {
        kind: "frais",
        affairId: second.id,
        reference: "FRA-CONCURRENT-B",
        data: feeData({ source: "JUST-FRAIS-B" }),
      }),
    ]);
    expect(new Set(fees.map(fee => fee.reference))).toEqual(
      new Set(["FRA-AKW-2026-0001", "FRA-AKW-2026-0002"])
    );
    expect(
      (await db.select().from(akwDocumentSequences)).find(
        row => row.id === "FRA-2026"
      )?.value
    ).toBe(2);
  });

  it("sérialise deux commandes concurrentes sur des affaires différentes et conserve une référence manuelle legacy", async () => {
    await insertLegacyRows();
    const first = await save("operations", {
      kind: "affaire",
      data: affairData({ client: "Client A" }),
    });
    const second = await save("operations", {
      kind: "affaire",
      data: affairData({ client: "Client B" }),
    });

    const results = await Promise.all([
      save("operations", {
        kind: "commande",
        affairId: first.id,
        data: commandData(first.id, { party: "Client A" }),
      }),
      save("operations", {
        kind: "commande",
        affairId: second.id,
        data: commandData(second.id, { party: "Client B" }),
      }),
    ]);
    expect(new Set(results.map(result => result.reference))).toEqual(
      new Set(["CMD-AKW-2026-0001", "CMD-AKW-2026-0002"])
    );
    expect((await record(LEGACY_IDS.command)).reference).toBe("CMD-MANUAL-001");

    const sequences = await db.select().from(akwDocumentSequences);
    expect(sequences.find(row => row.id === "CMD-2026")?.value).toBe(2);
  });

  it("bootstrappe CMD-2026 depuis une commande archivée sans la réécrire", async () => {
    const affair = await save("operations", {
      kind: "affaire",
      data: affairData(),
    });
    await db.insert(akwRecords).values({
      id: LEGACY_IDS.command,
      kind: "commande",
      affairId: affair.id,
      reference: "CMD-AKW-2026-0012",
      data: commandData(affair.id, { subject: "Commande archivée historique" }),
      version: 1,
      archived: true,
      createdBy: ACCOUNT_IDS.operations,
      updatedBy: ACCOUNT_IDS.operations,
      createdAt: TEST_DATE,
      updatedAt: TEST_DATE,
    });
    const archivedBefore = await record(LEGACY_IDS.command);

    const next = await save("operations", {
      kind: "commande",
      affairId: affair.id,
      data: commandData(affair.id, { subject: "Commande suivante" }),
    });

    expect(next.reference).toBe("CMD-AKW-2026-0013");
    expect(await record(LEGACY_IDS.command)).toEqual(archivedBefore);
    expect(
      (await db.select().from(akwDocumentSequences)).find(
        row => row.id === "CMD-2026"
      )?.value
    ).toBe(13);
  });

  it("ouvre une nouvelle série en 2027 et conserve le numéro d’une commande éditée", async () => {
    const affair = await save("operations", {
      kind: "affaire",
      data: affairData(),
    });
    const command = await save("operations", {
      kind: "commande",
      affairId: affair.id,
      data: commandData(affair.id),
    });

    const edited = await save("operations", {
      id: command.id,
      kind: "commande",
      affairId: affair.id,
      reference: command.reference,
      version: command.version,
      data: commandData(affair.id, {
        date: "2027-01-02",
        subject: "Commande éditée en 2027",
      }),
    });
    expect(edited.reference).toBe("CMD-AKW-2026-0001");
    expect(edited.data.date).toBe("2027-01-02");

    const next = await save("operations", {
      kind: "commande",
      affairId: affair.id,
      data: commandData(affair.id, {
        date: "2027-01-03",
        subject: "Première commande 2027",
      }),
    });
    expect(next.reference).toBe("CMD-AKW-2027-0001");

    const sequences = await db.select().from(akwDocumentSequences);
    expect(sequences.find(row => row.id === "CMD-2026")?.value).toBe(1);
    expect(sequences.find(row => row.id === "CMD-2027")?.value).toBe(1);
  });

  it("refuse une modification de référence gérée et conserve les anciennes références", async () => {
    await insertLegacyRows();
    const legacy = await record(LEGACY_IDS.affair);
    await expect(
      save("operations", {
        id: legacy.id,
        kind: legacy.kind,
        affairId: undefined,
        reference: "AFF-MODIFIED-001",
        version: legacy.version,
        data: { ...legacy.data, notes: "Note conservée" },
      })
    ).rejects.toMatchObject({ code: "CONFLICT" });
    expect(await record(legacy.id)).toMatchObject({
      reference: "AFF-LEGACY-001",
      version: 1,
    });

    const command = await record(LEGACY_IDS.command);
    await expect(
      save("operations", {
        id: command.id,
        kind: command.kind,
        affairId: command.affairId,
        reference: "CMD-MODIFIED-001",
        version: command.version,
        data: command.data,
      })
    ).rejects.toMatchObject({ code: "CONFLICT" });
    expect((await record(command.id)).reference).toBe("CMD-MANUAL-001");
  });

  it("annule une commande avec CAS, motif/audit et métadonnées serveur", async () => {
    const affair = await save("operations", {
      kind: "affaire",
      data: affairData(),
    });
    const command = await save("operations", {
      kind: "commande",
      affairId: affair.id,
      data: commandData(affair.id),
    });
    const check = await cancellationCheck("principal", {
      id: command.id,
      version: command.version,
      target: "commande",
    });
    expect(check).toMatchObject({
      allowed: true,
      reference: command.reference,
    });
    expect(check.blockers).toEqual([]);

    await expect(
      cancel("principal", {
        id: command.id,
        version: command.version,
        target: "commande",
        reason: "Client a renoncé",
        confirmationReference: command.reference,
      })
    ).resolves.toMatchObject({ success: true });

    const cancelled = await record(command.id);
    expect(cancelled).toMatchObject({
      archived: true,
      version: command.version + 1,
    });
    expect(cancelled.data).toMatchObject({
      status: "Annulée",
      _cancellationReason: "Client a renoncé",
      _cancellationBy: account("principal").name,
      _cancellationActorId: ACCOUNT_IDS.principal,
    });
    expect(typeof cancelled.data._cancellationDate).toBe("string");
    expect(
      (await auditsFor(command.id)).filter(a => a.action.includes("Annulation"))
    ).toHaveLength(1);
  });

  it("bloque l’annulation d’une commande avec facture ou livraison active liée", async () => {
    const affair = await save("operations", {
      kind: "affaire",
      data: affairData(),
    });
    const command = await save("operations", {
      kind: "commande",
      affairId: affair.id,
      data: commandData(affair.id),
    });
    await save("finance", {
      kind: "factureClient",
      affairId: affair.id,
      data: clientInvoiceData({ commandId: command.id }),
    });
    await save("operations", {
      kind: "livraison",
      affairId: affair.id,
      data: deliveryData(command.id),
    });

    const check = await cancellationCheck("principal", {
      id: command.id,
      version: command.version,
      target: "commande",
    });
    expect(check.allowed).toBe(false);
    expect(check.blockers.length).toBeGreaterThan(0);
    await expect(
      cancel("principal", {
        id: command.id,
        version: command.version,
        target: "commande",
        reason: "Commande abandonnée",
        confirmationReference: command.reference,
      })
    ).rejects.toBeTruthy();
    expect((await record(command.id)).archived).toBe(false);
  });

  it("préserve une affaire et ses liens lorsqu’un enfant actif empêche son annulation", async () => {
    const affair = await save("operations", {
      kind: "affaire",
      data: affairData(),
    });
    const command = await save("operations", {
      kind: "commande",
      affairId: affair.id,
      data: commandData(affair.id),
    });
    const check = await cancellationCheck("principal", {
      id: affair.id,
      version: affair.version,
      target: "affaire",
    });
    expect(check.allowed).toBe(false);
    expect(check.blockers.length).toBeGreaterThan(0);
    await expect(
      cancel("principal", {
        id: affair.id,
        version: affair.version,
        target: "affaire",
        reason: "Dossier annulé",
        confirmationReference: affair.reference,
      })
    ).rejects.toBeTruthy();
    expect(await record(affair.id)).toMatchObject({
      archived: false,
      version: affair.version,
    });
    expect(await record(command.id)).toMatchObject({ archived: false });
  });

  it("annule une affaire sans lien bloquant, archive chiffrage/cotation et trace le motif", async () => {
    const affair = await save("operations", {
      kind: "affaire",
      data: affairData(),
    });
    const line = await createLine(
      "operations",
      affair.id,
      "DEV-CANCEL-AFFAIR-L0001"
    );
    const quotation = await createCotation(
      "operations",
      affair.id,
      "COT-CANCEL-AFFAIR-0001"
    );
    const reason = "Projet abandonné";
    const result = await cancel("principal", {
      id: affair.id,
      version: affair.version + 1,
      target: "affaire",
      reason,
      confirmationReference: affair.reference,
    });
    expect(result).toMatchObject({ success: true });

    expect(await record(affair.id)).toMatchObject({ archived: true });
    expect((await record(affair.id)).data).toMatchObject({
      stage: "Annulé",
      _cancellationReason: reason,
      _cancellationBy: account("principal").name,
      _cancellationActorId: ACCOUNT_IDS.principal,
    });
    expect((await record(line.id)).archived).toBe(true);
    expect((await record(quotation.id)).archived).toBe(true);

    const rows = await db.select().from(akwAudit);
    expect(
      rows.filter(
        row =>
          [affair.id, line.id, quotation.id].includes(row.recordId) &&
          row.action.includes("Annulation")
      )
    ).toHaveLength(3);
    const detail = (await caller("principal").business.detail({
      id: affair.id,
      view: "cancellations",
    })) as unknown as {
      audit: Array<Record<string, unknown>>;
    };
    expect(detail.audit.some(row => row.reason === reason)).toBe(true);
    expect(
      detail.audit.every(
        row => !Object.prototype.hasOwnProperty.call(row, "afterData")
      )
    ).toBe(true);
  });

  it("annule le devis sans toucher à l’affaire, à la commande ni aux lignes, et avertit de la commande conservée", async () => {
    const affair = await save("operations", {
      kind: "affaire",
      data: affairData(),
    });
    const line = await createLine(
      "operations",
      affair.id,
      "DEV-CANCEL-QUOTE-L0001"
    );
    const command = await save("operations", {
      kind: "commande",
      affairId: affair.id,
      data: commandData(affair.id),
    });
    const before = {
      affair: await record(affair.id),
      line: await record(line.id),
      command: await record(command.id),
    };
    const check = await cancellationCheck("principal", {
      id: affair.id,
      version: before.affair.version,
      target: "devis",
    });
    expect(check.allowed).toBe(true);
    expect(check.warnings.length).toBeGreaterThan(0);

    await cancel("principal", {
      id: affair.id,
      version: before.affair.version,
      target: "devis",
      reason: "Devis refusé",
      confirmationReference: before.affair.data.quoteReference,
    });
    expect(await record(affair.id)).toMatchObject({ archived: false });
    expect(await record(line.id)).toMatchObject({ archived: false });
    expect(await record(command.id)).toMatchObject({ archived: false });
    expect((await record(affair.id)).data).toMatchObject({
      _quoteCancelled: true,
      _quoteCancellationReason: "Devis refusé",
      _quoteCancellationBy: account("principal").name,
      _quoteCancellationActorId: ACCOUNT_IDS.principal,
    });
    expect((await record(affair.id)).data._reviewState).not.toBe("approved");
  });

  it("bloque soumission, validation, création/édition/archivage de lignes et ajout après annulation du devis", async () => {
    const affair = await save("operations", {
      kind: "affaire",
      data: affairData(),
    });
    const line = await createLine(
      "operations",
      affair.id,
      "DEV-CANCEL-BLOCK-L0001"
    );
    const current = await record(affair.id);
    await cancel("principal", {
      id: affair.id,
      version: current.version,
      target: "devis",
      reason: "Offre annulée",
      confirmationReference: current.data.quoteReference,
    });
    const cancelled = await record(affair.id);

    await expect(
      caller("operations").business.reviewSubmit({
        id: affair.id,
        version: cancelled.version,
      })
    ).rejects.toBeTruthy();
    await expect(
      caller("principal").business.reviewDecide({
        id: affair.id,
        version: cancelled.version,
        decision: "approved",
      })
    ).rejects.toBeTruthy();
    await expect(
      addLine("operations", affair.id, cancelled.version)
    ).rejects.toBeTruthy();
    await expect(
      save("operations", {
        id: line.id,
        kind: "chiffrage",
        affairId: affair.id,
        reference: line.reference,
        version: line.version,
        data: { ...line.data, sellPrice: 250 },
      })
    ).rejects.toBeTruthy();
    await expect(
      archive("principal", line.id, line.version)
    ).rejects.toBeTruthy();
    expect(await record(line.id)).toMatchObject({
      archived: false,
      version: line.version,
    });
  });

  it("réserve check et cancel au principal, sans changement de drapeaux pour les autres rôles", async () => {
    const affair = await save("operations", {
      kind: "affaire",
      data: affairData(),
    });
    const command = await save("operations", {
      kind: "commande",
      affairId: affair.id,
      data: commandData(affair.id),
    });
    for (const role of ["operations", "finance", "lecture"] as const) {
      await expect(
        cancellationCheck(role, {
          id: command.id,
          version: command.version,
          target: "commande",
        })
      ).rejects.toMatchObject({ code: "FORBIDDEN" });
      await expect(
        cancel(role, {
          id: command.id,
          version: command.version,
          target: "commande",
          reason: "Refus de test",
          confirmationReference: command.reference,
        })
      ).rejects.toMatchObject({ code: "FORBIDDEN" });
    }
    await expect(
      anonymousCaller().business.cancel({
        id: command.id,
        version: command.version,
        target: "commande",
        reason: "Refus de test",
        confirmationReference: command.reference,
      } as never)
    ).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    expect(await record(command.id)).toMatchObject({ archived: false });
  });

  it("ne produit aucune écriture pour motif/référence invalides ou version périmée", async () => {
    const affair = await save("operations", {
      kind: "affaire",
      data: affairData(),
    });
    const command = await save("operations", {
      kind: "commande",
      affairId: affair.id,
      data: commandData(affair.id),
    });
    const beforeRecord = await record(command.id);
    const beforeAudits = await db.select().from(akwAudit);

    for (const input of [
      {
        id: command.id,
        version: command.version,
        target: "commande",
        reason: "  ",
        confirmationReference: command.reference,
      },
      {
        id: command.id,
        version: command.version,
        target: "commande",
        reason: "Motif valide",
        confirmationReference: "WRONG-REFERENCE",
      },
      {
        id: command.id,
        version: command.version + 1,
        target: "commande",
        reason: "Motif valide",
        confirmationReference: command.reference,
      },
    ])
      await expect(cancel("principal", input)).rejects.toBeTruthy();

    expect(await record(command.id)).toEqual(beforeRecord);
    expect(await db.select().from(akwAudit)).toEqual(beforeAudits);
  });

  it("utilise un CAS transactionnel: deux annulations simultanées donnent un seul succès et un seul audit", async () => {
    const affair = await save("operations", {
      kind: "affaire",
      data: affairData(),
    });
    const command = await save("operations", {
      kind: "commande",
      affairId: affair.id,
      data: commandData(affair.id),
    });
    const input = {
      id: command.id,
      version: command.version,
      target: "commande",
      reason: "Double demande",
      confirmationReference: command.reference,
    };
    const outcomes = await Promise.allSettled([
      cancel("principal", input),
      cancel("principal", input),
    ]);
    expect(
      outcomes.filter(result => result.status === "fulfilled")
    ).toHaveLength(1);
    expect(
      outcomes.filter(result => result.status === "rejected")
    ).toHaveLength(1);
    expect((await record(command.id)).archived).toBe(true);
    expect(
      (await auditsFor(command.id)).filter(row =>
        row.action.includes("Annulation")
      )
    ).toHaveLength(1);
  });

  it("refuse l’archivage legacy d’une affaire ou commande pour empêcher le contournement du motif", async () => {
    await insertLegacyRows();
    await expect(
      archive("principal", LEGACY_IDS.command, 1)
    ).rejects.toBeTruthy();
    await expect(
      archive("principal", LEGACY_IDS.affair, 1)
    ).rejects.toBeTruthy();
    expect(await record(LEGACY_IDS.affair)).toMatchObject({ archived: false });
    expect(await record(LEGACY_IDS.command)).toMatchObject({ archived: false });
    expect(await db.select().from(akwAudit)).toHaveLength(0);
  });

  it("regroupe les annulations commande/devis/affaire avec métadonnées uniques et sans doublon enfant", async () => {
    const commandAffair = await save("operations", {
      kind: "affaire",
      data: affairData({ client: "Client commande annulée" }),
    });
    const command = await save("operations", {
      kind: "commande",
      affairId: commandAffair.id,
      data: commandData(commandAffair.id, { subject: "Commande à annuler" }),
    });
    const commandReason = "Commande client abandonnée";
    await cancel("principal", {
      id: command.id,
      version: command.version,
      target: "commande",
      reason: commandReason,
      confirmationReference: command.reference,
    });

    const quoteAffair = await save("operations", {
      kind: "affaire",
      data: affairData({ client: "Client devis annulé" }),
    });
    await createLine("operations", quoteAffair.id, "DEV-REGISTRY-QUOTE-L0001");
    const quoteCommand = await save("operations", {
      kind: "commande",
      affairId: quoteAffair.id,
      data: commandData(quoteAffair.id, {
        party: "Client devis annulé",
        subject: "Commande conservée après devis",
      }),
    });
    const quoteCurrent = await record(quoteAffair.id);
    const quoteReason = "Devis refusé par le client";
    await cancel("principal", {
      id: quoteAffair.id,
      version: quoteCurrent.version,
      target: "devis",
      reason: quoteReason,
      confirmationReference: quoteCurrent.data.quoteReference,
    });

    const affair = await save("operations", {
      kind: "affaire",
      data: affairData({ client: "Client affaire annulée" }),
    });
    const affairLine = await createLine(
      "operations",
      affair.id,
      "DEV-REGISTRY-AFFAIR-L0001"
    );
    const affairCurrent = await record(affair.id);
    const affairReason = "Dossier abandonné";
    await cancel("principal", {
      id: affair.id,
      version: affairCurrent.version,
      target: "affaire",
      reason: affairReason,
      confirmationReference: affair.reference,
    });

    const entries = await cancellationEntries("principal");
    expect(entries).toHaveLength(3);
    expect(new Set(entries.map(entry => entry.key))).toHaveLength(3);
    expect(entries.map(entry => entry.target).sort()).toEqual([
      "affaire",
      "commande",
      "devis",
    ]);

    const expected = [
      {
        target: "commande" as const,
        reference: command.reference,
        recordId: command.id,
        affairId: commandAffair.id,
        affairReference: commandAffair.reference,
        party: "Client annulations",
        subject: "Commande à annuler",
        reason: commandReason,
      },
      {
        target: "devis" as const,
        reference: String(quoteAffair.data.quoteReference),
        recordId: quoteAffair.id,
        affairId: quoteAffair.id,
        affairReference: quoteAffair.reference,
        party: "Client devis annulé",
        subject: "Contrat de test",
        reason: quoteReason,
      },
      {
        target: "affaire" as const,
        reference: affair.reference,
        recordId: affair.id,
        affairId: affair.id,
        affairReference: affair.reference,
        party: "Client affaire annulée",
        subject: "Contrat de test",
        reason: affairReason,
      },
    ];
    for (const item of expected) {
      const entry = entries.find(candidate => candidate.target === item.target);
      expect(entry).toMatchObject({
        target: item.target,
        reference: item.reference,
        affairId: item.affairId,
        affairReference: item.affairReference,
        party: item.party,
        subject: item.subject,
        reason: item.reason,
        actor: account("principal").name,
        record: { id: item.recordId },
      });
      expect(typeof entry?.date).toBe("string");
    }

    expect(await record(quoteAffair.id)).toMatchObject({ archived: false });
    expect(await record(quoteCommand.id)).toMatchObject({ archived: false });
    expect(await record(affairLine.id)).toMatchObject({ archived: true });
    expect(entries.some(entry => entry.record.id === affairLine.id)).toBe(
      false
    );
    expect(
      entries.some(
        entry => entry.target === "devis" && entry.record.id === affair.id
      )
    ).toBe(false);

    const activeAffairs = await caller("operations").business.list({
      kind: "affaire",
    });
    const activeCommands = await caller("operations").business.list({
      kind: "commande",
    });
    const commandMetrics = await caller("operations").business.metrics({
      kind: "commande",
    });
    expect(activeAffairs.some(record => record.id === quoteAffair.id)).toBe(
      true
    );
    expect(activeCommands.some(record => record.id === quoteCommand.id)).toBe(
      true
    );
    expect(commandMetrics.some(metric => metric.id === quoteCommand.id)).toBe(
      true
    );

    await expect(
      anonymousCaller().business.cancellations()
    ).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    await expect(
      caller("operations").business.list({ kind: "frais" })
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(
      await caller("lecture").business.list({ kind: "frais" })
    ).toBeInstanceOf(Array);
  });

  it("rend les archives legacy annulées consultables avec motif nul et exclut leurs états annulés des listes et métriques", async () => {
    await insertLegacyRows();
    const legacyAffair = await record(LEGACY_IDS.affair);
    const legacyCommand = await record(LEGACY_IDS.command);
    await db
      .update(akwRecords)
      .set({
        data: { ...legacyAffair.data, stage: "Annulé" },
      })
      .where(eq(akwRecords.id, LEGACY_IDS.affair));
    await db
      .update(akwRecords)
      .set({
        data: { ...legacyCommand.data, status: "Annulée" },
      })
      .where(eq(akwRecords.id, LEGACY_IDS.command));

    const activeAffairs = await caller("operations").business.list({
      kind: "affaire",
    });
    const activeCommands = await caller("operations").business.list({
      kind: "commande",
    });
    const commandMetrics = await caller("operations").business.metrics({
      kind: "commande",
    });
    expect(activeAffairs.some(record => record.id === LEGACY_IDS.affair)).toBe(
      false
    );
    expect(
      activeCommands.some(record => record.id === LEGACY_IDS.command)
    ).toBe(false);
    expect(
      commandMetrics.some(metric => metric.id === LEGACY_IDS.command)
    ).toBe(false);

    await db
      .update(akwRecords)
      .set({ archived: true })
      .where(eq(akwRecords.id, LEGACY_IDS.affair));
    await db
      .update(akwRecords)
      .set({ archived: true })
      .where(eq(akwRecords.id, LEGACY_IDS.command));

    const entries = await cancellationEntries("principal");
    expect(entries).toHaveLength(2);
    expect(entries.some(entry => entry.record.id === LEGACY_IDS.line)).toBe(
      false
    );
    expect(entries).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          target: "commande",
          reference: "CMD-MANUAL-001",
          reason: null,
          record: expect.objectContaining({ id: LEGACY_IDS.command }),
        }),
        expect.objectContaining({
          target: "affaire",
          reference: "AFF-LEGACY-001",
          reason: null,
          record: expect.objectContaining({ id: LEGACY_IDS.affair }),
        }),
      ])
    );
  });

  it("complète une ancienne affaire sans quoteReference au submit avec DEV serveur, date/TVA/lignes valides, sans email réel", async () => {
    await db.insert(akwRecords).values([
      {
        id: LEGACY_IDS.affair,
        kind: "affaire",
        affairId: null,
        reference: "AFF-OLD-001",
        data: affairData({
          subject: "Devis historique",
          quoteDate: "2026-12-14",
          quoteVatRate: 0,
        }),
        version: 1,
        archived: false,
        createdBy: ACCOUNT_IDS.operations,
        updatedBy: ACCOUNT_IDS.operations,
        createdAt: TEST_DATE,
        updatedAt: TEST_DATE,
      },
      {
        id: LEGACY_IDS.line,
        kind: "chiffrage",
        affairId: LEGACY_IDS.affair,
        reference: "DEV-OLD-001-L0001",
        data: lineData(),
        version: 1,
        archived: false,
        createdBy: ACCOUNT_IDS.operations,
        updatedBy: ACCOUNT_IDS.operations,
        createdAt: TEST_DATE,
        updatedAt: TEST_DATE,
      },
    ]);
    const submitted = await caller("operations").business.reviewSubmit({
      id: LEGACY_IDS.affair,
      version: 1,
    });
    expect(submitted.data.quoteReference).toBe("DEV-AKW-2026-0001");
    expect(submitted.data.quoteDate).toBe("2026-12-14");
    expect(submitted.data.quoteVatRate).toBe(0);
    expect(submitted.data._reviewState).toBe("pending");
    expect(smtp.createTransport).toHaveBeenCalled();
    expect(await db.select().from(akwReviewNotifications)).toHaveLength(1);
  });

  async function seedCancellationRecord(
    kind: RecordKind,
    affairId: string | null,
    data: RecordData
  ): Promise<AkwRecord> {
    if (!ACTIVE || !seedsAllowed)
      throw new Error("Seed interdit hors base SQL isolée vide.");
    const row: AkwRecord = {
      id: randomUUID(),
      kind,
      affairId,
      reference: `TEST-${kind}-${randomUUID().slice(0, 8)}`,
      data,
      version: 1,
      archived: false,
      createdBy: ACCOUNT_IDS.principal,
      updatedBy: ACCOUNT_IDS.principal,
      createdAt: TEST_DATE,
      updatedAt: TEST_DATE,
    };
    await db.insert(akwRecords).values(row);
    return row;
  }

  it.each([
    "factureClient",
    "factureFournisseur",
    "livraison",
    "frais",
    "paiement",
    "commission",
  ] as const)(
    "annule directement %s avec contenu, référence, droits et trace conservés",
    async kind => {
      const affair = await seedCancellationRecord(
        "affaire",
        null,
        affairData({ introducer: true })
      );
      const fee =
        kind === "paiement"
          ? await seedCancellationRecord("frais", affair.id, feeData())
          : null;
      const row = await seedCancellationRecord(kind, affair.id, {
        date: "2026-12-14",
        party: "Partie conservée",
        subject: "Contenu conservé",
        type: "Facture",
        amountHT: 100,
        vatRate: 18,
        nonRecoverableVAT: 0,
        cost: 100,
        amountDue: 100,
        amount: 50,
        fixed: 20,
        approved: 10,
        mode: "Fixe",
        status: "Complet",
        flow: "Livraison client",
        quantity: 2,
        unit: "paire",
        nature: "Frais",
        documentId: fee?.id ?? null,
        transaction: "TRANSACTION-CONSERVEE",
        _reviewState: "approved",
      });
      const input = {
        id: row.id,
        version: 1,
        target: kind,
        reason: "Correction documentée",
        confirmationReference: row.reference,
      };
      await expect(
        caller("finance").business.cancel(input)
      ).rejects.toMatchObject({ code: "FORBIDDEN" });
      await expect(
        caller("principal").business.cancel({
          ...input,
          confirmationReference: "MAUVAISE",
        })
      ).rejects.toMatchObject({ code: "BAD_REQUEST" });
      await expect(
        caller("principal").business.cancel({ ...input, version: 2 })
      ).rejects.toMatchObject({ code: "CONFLICT" });
      expect((await record(row.id)).archived).toBe(false);
      await caller("principal").business.cancel(input);
      const after = await record(row.id);
      expect(after).toMatchObject({
        reference: row.reference,
        archived: true,
        version: 2,
      });
      expect(after.data).toMatchObject({
        ...row.data,
        ...(kind === "livraison" ? { status: "Annulé" } : {}),
      });
      expect(after.data._cancellationReason).toBe(input.reason);
      expect(after.data._cancellationBy).toBe(account("principal").name);
      expect(
        (await auditsFor(row.id)).filter(item =>
          item.action.startsWith("Annulation")
        )
      ).toHaveLength(1);
      expect(await caller("principal").business.cancellations()).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            target: kind,
            reference: row.reference,
            reason: input.reason,
          }),
        ])
      );
      expect(await caller("principal").business.list({ kind })).toEqual(
        expect.not.arrayContaining([expect.objectContaining({ id: row.id })])
      );
      await expect(
        caller("principal").business.archive({ id: row.id, version: 2 })
      ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    }
  );

  it("annule la commande et seulement ses descendants explicitement revérifiés, sans doublon concurrent", async () => {
    const affair = await seedCancellationRecord("affaire", null, affairData());
    const command = await seedCancellationRecord(
      "commande",
      affair.id,
      commandData(affair.id, {
        commandLines:
          '[{"description":"Article conservé","quantity":2,"unit":"paire","unitPrice":100}]',
      })
    );
    const invoice = await seedCancellationRecord(
      "factureClient",
      affair.id,
      clientInvoiceData({
        commandId: command.id,
        amountHT: 200,
        _reviewState: "approved",
      })
    );
    const delivery = await seedCancellationRecord(
      "livraison",
      affair.id,
      deliveryData(command.id, { date: "2026-12-14", status: "Complet" })
    );
    const payment = await seedCancellationRecord(
      "paiement",
      affair.id,
      paymentData(invoice.id, { nature: "Client", amount: 100 })
    );
    const unrelated = await seedCancellationRecord(
      "frais",
      affair.id,
      feeData()
    );
    const base = {
      id: command.id,
      version: 1,
      target: "commande" as const,
      reason: "Commande et descendants incorrects",
      confirmationReference: command.reference,
    };
    const blocked = await caller("principal").business.cancellationCheck(base);
    expect(blocked.allowed).toBe(false);
    expect(blocked.linkedDocuments.map(item => item.id).sort()).toEqual(
      [invoice.id, delivery.id, payment.id].sort()
    );
    await expect(
      caller("principal").business.cancel(base)
    ).rejects.toMatchObject({ code: "CONFLICT" });
    const preview = await caller("principal").business.cancellationCheck({
      ...base,
      includeLinked: true,
    });
    expect(preview.allowed).toBe(true);
    const input = {
      ...base,
      includeLinked: true,
      linkedVersions: preview.linkedDocuments.map(({ id, version }) => ({
        id,
        version,
      })),
    };
    await expect(
      caller("principal").business.cancel({ ...input, linkedVersions: [] })
    ).rejects.toMatchObject({ code: "CONFLICT" });
    await db
      .update(akwRecords)
      .set({ version: 2 })
      .where(eq(akwRecords.id, delivery.id));
    await expect(
      caller("principal").business.cancel(input)
    ).rejects.toMatchObject({ code: "CONFLICT" });
    expect((await record(command.id)).archived).toBe(false);
    const newer = await seedCancellationRecord(
      "factureClient",
      affair.id,
      clientInvoiceData({ commandId: command.id })
    );
    await expect(
      caller("principal").business.cancel(input)
    ).rejects.toMatchObject({ code: "CONFLICT" });
    const finalPreview = await caller("principal").business.cancellationCheck({
      ...base,
      includeLinked: true,
    });
    const finalInput = {
      ...base,
      includeLinked: true,
      linkedVersions: finalPreview.linkedDocuments.map(({ id, version }) => ({
        id,
        version,
      })),
    };
    const results = await Promise.allSettled([
      caller("principal").business.cancel(finalInput),
      caller("principal").business.cancel(finalInput),
    ]);
    expect(
      results.filter(result => result.status === "fulfilled")
    ).toHaveLength(1);
    for (const child of [command, invoice, delivery, payment, newer]) {
      const after = await record(child.id);
      expect(after.archived).toBe(true);
      expect(after.reference).toBe(child.reference);
      expect(after.data._cancellationReason).toBe(base.reason);
      expect(
        (await auditsFor(child.id)).filter(item =>
          item.action.startsWith("Annulation")
        )
      ).toHaveLength(1);
    }
    expect((await record(command.id)).data.commandLines).toBe(
      command.data.commandLines
    );
    expect(await record(unrelated.id)).toEqual(unrelated);
    expect((await record(affair.id)).archived).toBe(false);
  });

  it.each([
    "factureClient",
    "factureFournisseur",
    "frais",
    "commission",
  ] as const)(
    "annule %s avec ses paiements uniquement après choix et versions confirmés",
    async kind => {
      const affair = await seedCancellationRecord(
        "affaire",
        null,
        affairData()
      );
      const document = await seedCancellationRecord(kind, affair.id, {
        ...clientInvoiceData({ amountHT: 100 }),
        ...feeData(),
        ...commissionData(),
        approved: 50,
        _reviewState: "approved",
      });
      const payment = await seedCancellationRecord(
        "paiement",
        affair.id,
        paymentData(document.id, {
          amount: 20,
          nature:
            kind === "factureClient"
              ? "Client"
              : kind === "factureFournisseur"
                ? "Fournisseur"
                : kind === "commission"
                  ? "Commission"
                  : "Frais",
        })
      );
      const base = {
        id: document.id,
        version: 1,
        target: kind,
        reason: "Pièce et règlement corrigés",
        confirmationReference: document.reference,
      };
      await expect(
        caller("principal").business.cancel(base)
      ).rejects.toMatchObject({ code: "CONFLICT" });
      const preview = await caller("principal").business.cancellationCheck({
        ...base,
        includeLinked: true,
      });
      expect(preview.linkedDocuments).toEqual([
        expect.objectContaining({ id: payment.id, version: 1 }),
      ]);
      await caller("principal").business.cancel({
        ...base,
        includeLinked: true,
        linkedVersions: preview.linkedDocuments.map(({ id, version }) => ({
          id,
          version,
        })),
      });
      expect((await record(document.id)).archived).toBe(true);
      expect((await record(payment.id)).archived).toBe(true);
      expect((await record(payment.id)).data.amount).toBe(20);
    }
  );

  it("refuse de retirer un paiement positif laissant un remboursement négatif sans couverture", async () => {
    const affair = await seedCancellationRecord("affaire", null, affairData());
    const fee = await seedCancellationRecord(
      "frais",
      affair.id,
      feeData({ amountDue: 100 })
    );
    const positive = await seedCancellationRecord(
      "paiement",
      affair.id,
      paymentData(fee.id, { amount: 100 })
    );
    const refund = await seedCancellationRecord(
      "paiement",
      affair.id,
      paymentData(fee.id, { amount: -80 })
    );
    const input = {
      id: positive.id,
      version: 1,
      target: "paiement" as const,
      reason: "Paiement incorrect",
      confirmationReference: positive.reference,
    };
    expect(
      (await caller("principal").business.cancellationCheck(input)).allowed
    ).toBe(false);
    await expect(
      caller("principal").business.cancel(input)
    ).rejects.toMatchObject({ code: "CONFLICT" });
    expect((await record(positive.id)).archived).toBe(false);
    await caller("principal").business.cancel({
      ...input,
      id: refund.id,
      confirmationReference: refund.reference,
    });
    await caller("principal").business.cancel(input);
    expect((await record(positive.id)).data.amount).toBe(100);
    expect((await record(refund.id)).data.amount).toBe(-80);
  });

  it("bloque une cascade dont la facture descendante a un paiement dans une autre affaire", async () => {
    const affair = await seedCancellationRecord("affaire", null, affairData());
    const other = await seedCancellationRecord("affaire", null, affairData());
    const command = await seedCancellationRecord(
      "commande",
      affair.id,
      commandData(affair.id)
    );
    const invoice = await seedCancellationRecord(
      "factureClient",
      affair.id,
      clientInvoiceData({ commandId: command.id })
    );
    await seedCancellationRecord(
      "paiement",
      other.id,
      paymentData(invoice.id, { nature: "Client", amount: 10 })
    );
    const input = {
      id: command.id,
      version: 1,
      target: "commande" as const,
      reason: "Vérification de liens incohérents",
      confirmationReference: command.reference,
      includeLinked: true,
      linkedVersions: [{ id: invoice.id, version: 1 }],
    };
    expect(
      (await caller("principal").business.cancellationCheck(input)).allowed
    ).toBe(false);
    await expect(
      caller("principal").business.cancel(input)
    ).rejects.toMatchObject({ code: "CONFLICT" });
    expect((await record(command.id)).archived).toBe(false);
    expect((await record(invoice.id)).archived).toBe(false);
  });
});
