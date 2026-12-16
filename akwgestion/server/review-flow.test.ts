import { beforeEach, describe, it, expect, vi } from "vitest";
import { MySqlDialect } from "drizzle-orm/mysql-core";
import { getTableName, type SQL } from "drizzle-orm";
import type { AkwRecord, AccountView, RecordData } from "../shared/akw";
import type { TrpcContext } from "./_core/context";
import type { ReviewNotification } from "../drizzle/notificationSchema";

// Only the external database boundary is isolated. The actual router, validation,
// locking/version checks, calculations and decision helpers execute unchanged.
const memory = vi.hoisted(() => ({
  records: [] as AkwRecord[],
  sequences: [] as { id: string; value: number }[],
  audit: [] as unknown[],
  notifications: [] as ReviewNotification[],
  failAuditAction: null as string | null,
  failRecordInsert: false,
  db: null as unknown,
}));
vi.mock("./db", () => ({ getDb: async () => memory.db }));
vi.mock("./reviewMail", () => ({
  sendReviewMail: vi.fn(async () => ({ status: "accepted", errorCode: null })),
}));
import { sendReviewMail } from "./reviewMail";
import { businessRouter } from "./business";
import { buildClientPrintDocument } from "./documents";
import { reviewDigest } from "./reviews";
import { documentValues } from "../shared/calculations";
const dialect = new MySqlDialect();
const idOf = (where: SQL | undefined) =>
  where ? dialect.sqlToQuery(where).params[0] : undefined;
function database() {
  const select = () => {
    let id: unknown;
    let column: "id" | "affairId" = "id";
    let tableName: string;
    const q = {
      from: (table: Parameters<typeof getTableName>[0]) => {
        tableName = getTableName(table);
        return q;
      },
      where: (where: SQL) => {
        id = idOf(where);
        column = dialect.sqlToQuery(where).sql.includes("`affairId`")
          ? "affairId"
          : "id";
        return q;
      },
      orderBy: () => q,
      limit: () => q,
      for: () => q,
      then: (resolve: (rows: unknown[]) => unknown, reject?: () => unknown) =>
        Promise.resolve(
          structuredClone(
            (tableName === "akw_review_notifications"
              ? memory.notifications
              : tableName === "akw_installation"
                ? [{ id: 1, principalId: 1 }]
                : tableName === "akw_document_sequences"
                  ? memory.sequences
                  : tableName === "akw_accounts"
                    ? [
                        {
                          id: 1,
                          role: "principal",
                          active: true,
                          email: "principal@example.invalid",
                        },
                      ]
                    : memory.records
            ).filter(
              r =>
                id === undefined ||
                (column === "id"
                  ? r.id
                  : "affairId" in r
                    ? r.affairId
                    : undefined) === id
            )
          )
        ).then(resolve, reject),
    };
    return q;
  };
  const update = (table: Parameters<typeof getTableName>[0]) => ({
    set: (patch: Partial<AkwRecord>) => ({
      where: async (where: SQL) => {
        const id = idOf(where);
        const notification = getTableName(table) === "akw_review_notifications";
        const sequence = getTableName(table) === "akw_document_sequences";
        const rows = notification
          ? memory.notifications
          : sequence
            ? memory.sequences
            : memory.records;
        const row = rows.find(
          r =>
            r.id === id &&
            (notification ||
              !dialect.sqlToQuery(where).sql.includes("`version`") ||
              ("version" in r &&
                r.version === dialect.sqlToQuery(where).params[1]))
        );
        if (row) {
          const changes = Object.fromEntries(
            Object.entries(patch).map(([key, value]) => [
              key,
              key === "attempts" && value instanceof Object
                ? (row as ReviewNotification).attempts + 1
                : value,
            ])
          );
          Object.assign(row, structuredClone(changes));
        }
        return [{ affectedRows: row ? 1 : 0 }];
      },
    }),
  });
  const insert = (table: Parameters<typeof getTableName>[0]) => {
    const tableName = getTableName(table);
    let result: unknown[] = [{}];
    const query: any = {
      values: (value: unknown) => {
        if (getTableName(table) === "akw_records" && memory.failRecordInsert)
          throw new Error("record boundary failure");
        if (
          getTableName(table) === "akw_audit" &&
          (value as { action?: string }).action === memory.failAuditAction
        )
          throw new Error("audit boundary failure");
        if (tableName === "akw_document_sequences") {
          const sequence = value as { id: string; value: number };
          if (!memory.sequences.some(row => row.id === sequence.id))
            memory.sequences.push(structuredClone(sequence));
        } else if (tableName === "akw_records")
          memory.records.push(structuredClone(value) as AkwRecord);
        else if (tableName === "akw_review_notifications")
          memory.notifications.push({
            acceptedAt: null,
            errorCode: null,
            ...structuredClone(
              value as Omit<ReviewNotification, "acceptedAt" | "errorCode">
            ),
          });
        else memory.audit.push(structuredClone(value));
        result = [{}];
        return query;
      },
      onDuplicateKeyUpdate: () => query,
      then: (
        resolve: (value: unknown) => unknown,
        reject?: (reason: unknown) => unknown
      ) => Promise.resolve(result).then(resolve, reject),
    };
    return query;
  };
  let transactionTail = Promise.resolve();
  const db = {
    select,
    update,
    insert,
    transaction: async <T>(fn: (tx: unknown) => Promise<T>) => {
      const waitFor = transactionTail;
      let release!: () => void;
      transactionTail = new Promise<void>(resolve => {
        release = resolve;
      });
      await waitFor;
      const before = structuredClone(memory.records),
        sequences = structuredClone(memory.sequences),
        audit = structuredClone(memory.audit),
        notifications = structuredClone(memory.notifications);
      try {
        return await fn(db);
      } catch (error) {
        memory.records = before;
        memory.sequences = sequences;
        memory.audit = audit;
        memory.notifications = notifications;
        throw error;
      } finally {
        release();
      }
    },
  };
  return db;
}
const aId = "00000000-0000-4000-8000-000000000001";
const lineId = "00000000-0000-4000-8000-000000000002";
const invId = "00000000-0000-4000-8000-000000000003";
const date = new Date("2026-12-14T12:00:00Z");
const record = (
  id: string,
  kind: AkwRecord["kind"],
  data: RecordData
): AkwRecord => ({
  id,
  kind,
  affairId: kind === "affaire" ? null : aId,
  reference: "REF-" + kind,
  data,
  version: 1,
  archived: false,
  createdBy: 1,
  updatedBy: 1,
  createdAt: date,
  updatedAt: date,
});
const current = (id: string) => memory.records.find(r => r.id === id)!;
const commands = () =>
  memory.records.filter(record => record.kind === "commande");
const account = (role: AccountView["role"]): AccountView => ({
  id: 1,
  name: role,
  email: "unit@example.invalid",
  role,
  active: true,
  mustChangePassword: false,
});
const caller = (role: AccountView["role"]) =>
  businessRouter.createCaller({ account: account(role) } as TrpcContext);
const ops = () => caller("operations");
const finance = () => caller("finance");
const principal = () => caller("principal");
const decide = async (
  id: string,
  decision: "approved" | "rejected" = "approved",
  reason?: string
) =>
  principal().reviewDecide({
    id,
    version: current(id).version,
    decision,
    reason,
  });
const submit = async (id: string, quoteVatRate?: 0 | 18) =>
  caller(id === aId ? "operations" : "finance").reviewSubmit({
    id,
    version: current(id).version,
    quoteVatRate,
  });
beforeEach(() => {
  memory.records = [
    record(aId, "affaire", {
      date: "2026-12-14",
      client: "Client",
      activity: "EPI",
      subject: "Équipements",
      stage: "Chiffrage",
      quoteReference: "DEV-001",
      quoteDate: "2026-12-14",
      quoteVatRate: 0,
    }),
    record(lineId, "chiffrage", {
      subject: "Article",
      quantity: 2,
      unit: "pièces",
      buyPrice: 40,
      fees: 0,
      sellPrice: 100,
    }),
    record(invId, "factureClient", {
      party: "Client",
      subject: "Équipements",
      date: "2026-12-14",
      deadline: "2026-12-30",
      type: "Facture",
      amountHT: 200,
      vatRate: 0,
    }),
  ];
  memory.sequences = [];
  memory.audit = [];
  memory.notifications = [];
  memory.failAuditAction = null;
  memory.failRecordInsert = false;
  vi.mocked(sendReviewMail)
    .mockReset()
    .mockResolvedValue({ status: "accepted", errorCode: null });
  memory.db = database();
});

describe("Parcours réels avec base isolée en mémoire", () => {
  it.each([0, 18] as const)(
    "soumet un ancien devis sans TVA avec le choix explicite %s, conserve le digest et permet l’impression",
    async quoteVatRate => {
      delete current(aId).data.quoteVatRate;
      const before = structuredClone(current(aId));

      await submit(aId, quoteVatRate);

      expect(current(aId).version).toBe(before.version + 1);
      expect(current(aId).data.quoteVatRate).toBe(quoteVatRate);
      expect(current(aId).data._reviewState).toBe("pending");
      expect(current(aId).data._reviewDigest).toBe(
        reviewDigest(current(aId), memory.records)
      );
      expect(memory.audit[0]).toMatchObject({ beforeData: before.data });
      expect(memory.notifications).toHaveLength(1);

      await decide(aId);
      expect(
        buildClientPrintDocument("devis", aId, memory.records).totals
      ).toEqual(
        quoteVatRate === 18
          ? { ht: 200, vatRate: 18, vat: 36, ttc: 236 }
          : { ht: 200, vatRate: 0, vat: 0, ttc: 200 }
      );
    }
  );
  it("refuse un ancien devis sans TVA sans modifier la version ni créer d’outbox", async () => {
    delete current(aId).data.quoteVatRate;
    const before = structuredClone(current(aId));

    await expect(submit(aId)).rejects.toMatchObject({
      code: "BAD_REQUEST",
      message: expect.stringContaining(
        "Choisissez TVA Oui (18 %) ou Non (0 %)"
      ),
    });

    expect(current(aId)).toEqual(before);
    expect(memory.audit).toHaveLength(0);
    expect(memory.notifications).toHaveLength(0);
    expect(sendReviewMail).not.toHaveBeenCalled();
  });
  it("préserve un taux historique valide quand le choix est omis", async () => {
    current(aId).data.quoteVatRate = 5;

    await submit(aId);

    expect(current(aId).data.quoteVatRate).toBe(5);
    await decide(aId);
    expect(
      buildClientPrintDocument("devis", aId, memory.records).totals
    ).toEqual({
      ht: 200,
      vatRate: 5,
      vat: 10,
      ttc: 210,
    });
  });
  it("refuse un choix TVA avec une version périmée sans changer le taux", async () => {
    delete current(aId).data.quoteVatRate;

    await expect(
      ops().reviewSubmit({ id: aId, version: 99, quoteVatRate: 18 })
    ).rejects.toMatchObject({ code: "CONFLICT" });

    expect(current(aId).version).toBe(1);
    expect(current(aId).data.quoteVatRate).toBeUndefined();
    expect(memory.notifications).toHaveLength(0);
  });
  it("interdit le choix et la soumission au rôle lecture, et le champ aux factures", async () => {
    delete current(aId).data.quoteVatRate;

    await expect(
      caller("lecture").reviewSubmit({
        id: aId,
        version: 1,
        quoteVatRate: 18,
      })
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(current(aId).version).toBe(1);
    expect(current(aId).data.quoteVatRate).toBeUndefined();

    await expect(
      finance().reviewSubmit({ id: invId, version: 1, quoteVatRate: 0 })
    ).rejects.toMatchObject({
      code: "BAD_REQUEST",
      message: expect.stringContaining(
        "fourni que pour une soumission de devis"
      ),
    });
    expect(current(invId).version).toBe(1);
    expect(memory.notifications).toHaveLength(0);
  });
  it("soumet le devis complet, exige une décision explicite et ouvre son impression seulement ensuite", async () => {
    expect(() =>
      buildClientPrintDocument("devis", aId, memory.records)
    ).toThrow();
    await submit(aId);
    expect(current(aId).data._reviewState).toBe("pending");
    expect(memory.notifications).toHaveLength(1);
    expect(memory.notifications[0].status).toBe("accepted");
    expect(sendReviewMail).toHaveBeenCalledWith(
      expect.objectContaining({ reference: "DEV-001" }),
      "principal@example.invalid"
    );
    await expect(
      caller("finance").reviewDecide({
        id: aId,
        version: current(aId).version,
        decision: "approved",
      })
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    await decide(aId);
    expect(
      buildClientPrintDocument("devis", aId, memory.records).totals?.ht
    ).toBe(200);
    expect(memory.audit.length).toBe(3);
  });
  it("rejette avec motif, refuse les versions périmées et permet une nouvelle soumission", async () => {
    await submit(aId);
    await expect(decide(aId, "rejected")).rejects.toMatchObject({
      code: "BAD_REQUEST",
    });
    await expect(
      principal().reviewDecide({ id: aId, version: 1, decision: "approved" })
    ).rejects.toMatchObject({ code: "CONFLICT" });
    await decide(aId, "rejected", "Revoir le prix");
    expect(current(aId).data._reviewState).toBe("rejected");
    await submit(aId);
    await decide(aId);
    expect(current(aId).data._reviewState).toBe("approved");
  });
  it("annule la validation du devis et augmente sa version lors d’une modification de ligne", async () => {
    await submit(aId);
    await decide(aId);
    const before = current(aId).version;
    const line = structuredClone(current(lineId));
    await ops().save({
      id: line.id,
      version: line.version,
      kind: line.kind,
      reference: line.reference,
      affairId: aId,
      data: { ...line.data, sellPrice: 150 },
    });
    expect(current(aId).data._reviewState).toBe("draft");
    expect(current(aId).version).toBeGreaterThan(before);
    expect(() =>
      buildClientPrintDocument("devis", aId, memory.records)
    ).toThrow();
  });
  it("invalide un devis confirmé quand la TVA passe de 0 à 18 puis à 0 et recalcule l’impression après chaque resoumission", async () => {
    await submit(aId);
    await decide(aId);

    const approvedQuote = structuredClone(current(aId));
    const quoteData = Object.fromEntries(
      Object.entries(approvedQuote.data).filter(
        ([key]) => !key.startsWith("_review")
      )
    );
    await ops().save({
      id: aId,
      version: approvedQuote.version,
      kind: "affaire",
      reference: approvedQuote.reference,
      data: { ...quoteData, quoteVatRate: 18 },
    });
    expect(current(aId).data._reviewState).toBe("draft");
    expect(() =>
      buildClientPrintDocument("devis", aId, memory.records)
    ).toThrow();

    await submit(aId);
    await decide(aId);
    expect(
      buildClientPrintDocument("devis", aId, memory.records).totals
    ).toEqual({
      ht: 200,
      vatRate: 18,
      vat: 36,
      ttc: 236,
    });

    const quoteAt18 = structuredClone(current(aId));
    const quoteAt18Data = Object.fromEntries(
      Object.entries(quoteAt18.data).filter(
        ([key]) => !key.startsWith("_review")
      )
    );
    await ops().save({
      id: aId,
      version: quoteAt18.version,
      kind: "affaire",
      reference: quoteAt18.reference,
      data: { ...quoteAt18Data, quoteVatRate: 0 },
    });
    expect(current(aId).data._reviewState).toBe("draft");
    expect(() =>
      buildClientPrintDocument("devis", aId, memory.records)
    ).toThrow();

    await submit(aId);
    await decide(aId);
    expect(
      buildClientPrintDocument("devis", aId, memory.records).totals
    ).toEqual({
      ht: 200,
      vatRate: 0,
      vat: 0,
      ttc: 200,
    });
  });
  it("refuse le changement de référence d’une affaire existante", async () => {
    await submit(aId);
    await decide(aId);
    const a = structuredClone(current(aId));
    const data = Object.fromEntries(
      Object.entries(a.data).filter(([key]) => !key.startsWith("_review"))
    );
    await expect(
      ops().save({
        id: aId,
        version: a.version,
        kind: "affaire",
        reference: "AFF-NOUVELLE",
        data,
      })
    ).rejects.toMatchObject({ code: "CONFLICT" });
    expect(current(aId).reference).toBe(a.reference);
    expect(current(aId).data._reviewState).toBe("approved");
  });
  it("refuse un règlement avant validation, l’accepte ensuite et interdit toute réécriture de la facture réglée", async () => {
    const historicalInvoice = structuredClone(current(invId));
    const historicalData = Object.fromEntries(
      Object.entries(historicalInvoice.data).filter(
        ([key]) => !key.startsWith("_review")
      )
    );
    await finance().save({
      id: invId,
      version: historicalInvoice.version,
      kind: "factureClient",
      reference: historicalInvoice.reference,
      affairId: aId,
      data: { ...historicalData, vatRate: 5 },
    });
    expect(current(invId).data.vatRate).toBe(5);

    const payment = {
      kind: "paiement" as const,
      reference: "REG-001",
      affairId: aId,
      data: {
        date: "2026-12-14",
        nature: "Client",
        documentId: invId,
        party: "Client",
        amount: 100,
        method: "Virement",
        transaction: "TX-001",
      },
    };
    await expect(finance().save(payment)).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
    await submit(invId);
    await decide(invId);
    await finance().save(payment);
    expect(current(invId).data._reviewState).toBe("approved");
    const sourceSnapshot = structuredClone(current(invId).data);
    const inv = structuredClone(current(invId));
    const data = Object.fromEntries(
      Object.entries(inv.data).filter(([key]) => !key.startsWith("_review"))
    );
    await expect(
      finance().save({
        id: inv.id,
        version: inv.version,
        kind: inv.kind,
        reference: inv.reference,
        affairId: aId,
        data: { ...data, vatRate: 0 },
      })
    ).rejects.toMatchObject({ code: "CONFLICT" });
    expect(current(invId).data.amountHT).toBe(200);
    expect(current(invId).data.vatRate).toBe(5);
    expect(current(invId).data).toEqual(sourceSnapshot);
  });
  it("conserve la soumission quand l’envoi échoue et refuse le double clic", async () => {
    vi.mocked(sendReviewMail).mockResolvedValue({
      status: "failed",
      errorCode: "smtp_auth_failed",
    });
    await submit(invId);
    expect(current(invId).data._reviewState).toBe("pending");
    expect(memory.notifications[0].status).toBe("failed");
    await expect(submit(invId)).rejects.toMatchObject({ code: "CONFLICT" });
    expect(sendReviewMail).toHaveBeenCalledTimes(1);
    expect(memory.notifications).toHaveLength(1);
  });
  it("n’envoie rien lors d’une soumission invalide ou périmée", async () => {
    await expect(
      finance().reviewSubmit({ id: invId, version: 99 })
    ).rejects.toMatchObject({ code: "CONFLICT" });
    delete current(aId).data.quoteDate;
    await expect(submit(aId)).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(memory.notifications).toHaveLength(0);
    expect(sendReviewMail).not.toHaveBeenCalled();
  });
  it("annule la validation d’une facture non réglée après modification", async () => {
    await submit(invId);
    await decide(invId);
    const inv = structuredClone(current(invId));
    const data = Object.fromEntries(
      Object.entries(inv.data).filter(([key]) => !key.startsWith("_review"))
    );
    await finance().save({
      id: inv.id,
      version: inv.version,
      kind: inv.kind,
      reference: inv.reference,
      affairId: aId,
      data: { ...data, amountHT: 300 },
    });
    expect(current(invId).data._reviewState).toBe("draft");
    expect(() =>
      buildClientPrintDocument("facture", invId, memory.records)
    ).toThrow();
  });
  it("recalcule le TTC d’une facture à 18 puis à 0 après resoumission et confirmation", async () => {
    await submit(invId);
    await decide(invId);

    const approvedInvoice = structuredClone(current(invId));
    const invoiceData = Object.fromEntries(
      Object.entries(approvedInvoice.data).filter(
        ([key]) => !key.startsWith("_review")
      )
    );
    await finance().save({
      id: invId,
      version: approvedInvoice.version,
      kind: "factureClient",
      reference: approvedInvoice.reference,
      affairId: aId,
      data: { ...invoiceData, vatRate: 18 },
    });
    expect(current(invId).data._reviewState).toBe("draft");
    expect(() =>
      buildClientPrintDocument("facture", invId, memory.records)
    ).toThrow();

    await submit(invId);
    await decide(invId);
    expect(documentValues(current(invId))).toMatchObject({ vat: 36, ttc: 236 });
    expect(
      buildClientPrintDocument("facture", invId, memory.records).totals
    ).toEqual({
      ht: 200,
      vatRate: 18,
      vat: 36,
      ttc: 236,
    });

    const invoiceAt18 = structuredClone(current(invId));
    const invoiceAt18Data = Object.fromEntries(
      Object.entries(invoiceAt18.data).filter(
        ([key]) => !key.startsWith("_review")
      )
    );
    await finance().save({
      id: invId,
      version: invoiceAt18.version,
      kind: "factureClient",
      reference: invoiceAt18.reference,
      affairId: aId,
      data: { ...invoiceAt18Data, vatRate: 0 },
    });
    expect(current(invId).data._reviewState).toBe("draft");
    expect(() =>
      buildClientPrintDocument("facture", invId, memory.records)
    ).toThrow();

    await submit(invId);
    await decide(invId);
    expect(documentValues(current(invId))).toMatchObject({ vat: 0, ttc: 200 });
    expect(
      buildClientPrintDocument("facture", invId, memory.records).totals
    ).toEqual({
      ht: 200,
      vatRate: 0,
      vat: 0,
      ttc: 200,
    });
  });
  it("crée une commande client avec totaux multilignes, provenance, dates et audit", async () => {
    current(lineId).data.quantity = 1.5;
    current(lineId).data.sellPrice = 101;
    memory.records.push(
      record("00000000-0000-4000-8000-000000000004", "chiffrage", {
        subject: "Second article",
        quantity: 2,
        unit: "lot",
        buyPrice: 10,
        fees: 0,
        sellPrice: 100,
      })
    );
    await submit(aId);
    const submittedDigest = String(current(aId).data._reviewDigest);
    await decide(aId);
    const affair = current(aId),
      command = commands()[0];
    expect(commands()).toHaveLength(1);
    expect(command).toMatchObject({
      kind: "commande",
      affairId: aId,
      createdBy: 1,
      updatedBy: 1,
      version: 1,
      archived: false,
      data: {
        date: String(affair.data._reviewDate).slice(0, 10),
        type: "Client",
        party: "Client",
        clientId: null,
        source: "DEV-001",
        subject: "Équipements",
        amountHT: 352,
        status: "À confirmer",
        _quoteOriginAffairId: aId,
        _quoteOriginReference: affair.reference,
        _quoteOriginVersion: affair.version,
        _quoteOriginDigest: submittedDigest,
        _quoteOriginHT: 352,
      },
    });
    expect(command.reference).toMatch(/^CMD-AKW-2026-\d{4}$/);
    expect(JSON.parse(String(command.data.commandLines))).toEqual([
      { description: "Article", quantity: 1.5, unit: "pièces", unitPrice: 101 },
      {
        description: "Second article",
        quantity: 2,
        unit: "lot",
        unitPrice: 100,
      },
    ]);
    expect(
      buildClientPrintDocument("commande", command.id, memory.records).lines
    ).toEqual([
      {
        description: "Article",
        quantity: 1.5,
        unit: "pièces",
        unitPrice: 101,
        totalHT: 152,
      },
      {
        description: "Second article",
        quantity: 2,
        unit: "lot",
        unitPrice: 100,
        totalHT: 200,
      },
    ]);
    expect(affair.data).toMatchObject({
      _reviewCommandId: command.id,
      _reviewCommandReference: command.reference,
      _reviewCommandCreated: true,
      _reviewCommandArchived: false,
    });
    expect(memory.audit).toContainEqual(
      expect.objectContaining({
        action: "Création automatique commande client",
        kind: "commande",
        recordId: command.id,
        afterData: command.data,
      })
    );
  });
  it("ne crée aucune commande sur refus d’affaire ni approbation de facture", async () => {
    await submit(aId);
    await decide(aId, "rejected", "Prix à revoir");
    expect(commands()).toHaveLength(0);
    await submit(invId);
    await decide(invId);
    expect(commands()).toHaveLength(0);
  });
  it("conserve le montant initial du devis avec arrondis de plusieurs quantités fractionnaires", async () => {
    current(lineId).data.quantity = 1.5;
    current(lineId).data.sellPrice = 101;
    memory.records.push({
      ...structuredClone(current(lineId)),
      id: "00000000-0000-4000-8000-000000000010",
      reference: "LIG-ARRONDI",
      data: {
        ...current(lineId).data,
        subject: "Second article fractionnaire",
      },
    });
    await submit(aId);
    await decide(aId);
    expect(commands()[0].data.amountHT).toBe(304);
    expect(commands()[0].data._quoteOriginHT).toBe(304);
    const printed = buildClientPrintDocument(
      "commande",
      commands()[0].id,
      memory.records
    );
    expect(printed.lines.map(line => line.totalHT)).toEqual([152, 152]);
    expect(printed.commandDetails?.amountHT).toBe(304);
  });
  it("sérialise deux décisions concurrentes et refuse la reprise périmée", async () => {
    await submit(aId);
    const pendingVersion = current(aId).version;
    const results = await Promise.allSettled([
      principal().reviewDecide({
        id: aId,
        version: pendingVersion,
        decision: "approved",
      }),
      principal().reviewDecide({
        id: aId,
        version: pendingVersion,
        decision: "approved",
      }),
    ]);
    expect(
      results.filter(result => result.status === "fulfilled")
    ).toHaveLength(1);
    expect(
      results.filter(result => result.status === "rejected")[0]
    ).toMatchObject({
      status: "rejected",
      reason: expect.objectContaining({ code: "CONFLICT" }),
    });
    expect(commands()).toHaveLength(1);
    await expect(
      principal().reviewDecide({
        id: aId,
        version: pendingVersion,
        decision: "approved",
      })
    ).rejects.toMatchObject({ code: "CONFLICT" });
    expect(commands()).toHaveLength(1);
  });
  it("réutilise la commande historique après modification des lignes et nouvelle confirmation", async () => {
    await submit(aId);
    await decide(aId);
    const originalCommand = structuredClone(commands()[0]);
    const approved = structuredClone(current(aId));
    const line = structuredClone(current(lineId));
    await ops().save({
      id: line.id,
      version: line.version,
      kind: line.kind,
      reference: line.reference,
      affairId: aId,
      data: { ...line.data, sellPrice: 150 },
    });
    await submit(aId);
    await decide(aId);
    expect(commands()).toHaveLength(1);
    expect(commands()[0]).toEqual(originalCommand);
    expect(
      buildClientPrintDocument("commande", originalCommand.id, memory.records)
        .lines[0]
    ).toMatchObject({
      description: "Article",
      quantity: 2,
      unitPrice: 100,
      totalHT: 200,
    });
    expect(current(aId).data).toMatchObject({
      _reviewCommandId: originalCommand.id,
      _reviewCommandReference: originalCommand.reference,
      _reviewCommandCreated: false,
      _reviewCommandArchived: false,
    });
    expect(current(aId).version).toBeGreaterThan(approved.version);
  });
  it("ignore une commande fournisseur et réutilise une commande client manuelle sans l’écraser", async () => {
    const manualClient = record(
      "00000000-0000-4000-8000-000000000005",
      "commande",
      {
        date: "2026-12-01",
        type: "Client",
        party: "Client manuel",
        source: "MAN-001",
        subject: "Commande saisie",
        amountHT: 999,
        status: "Confirmée",
      }
    );
    const supplier = record(
      "00000000-0000-4000-8000-000000000006",
      "commande",
      {
        date: "2026-12-01",
        type: "Fournisseur",
        party: "Fournisseur",
        source: "FOU-001",
        subject: "Achat",
        amountHT: 123,
        status: "À confirmer",
      }
    );
    manualClient.reference = "MANUAL-CLIENT";
    supplier.reference = "MANUAL-SUPPLIER";
    memory.records.push(manualClient, supplier);
    await submit(aId);
    await decide(aId);
    expect(commands()).toHaveLength(2);
    expect(current(manualClient.id)).toEqual(manualClient);
    expect(current(supplier.id)).toEqual(supplier);
    expect(current(aId).data).toMatchObject({
      _reviewCommandId: manualClient.id,
      _reviewCommandReference: manualClient.reference,
      _reviewCommandCreated: false,
      _reviewCommandArchived: false,
    });
  });
  it("conserve et ne réactive pas une commande annulée lors d’une nouvelle confirmation", async () => {
    await submit(aId);
    await decide(aId);
    const first = structuredClone(commands()[0]);
    await principal().cancel({
      id: first.id,
      version: first.version,
      target: "commande",
      reason: "Commande client abandonnée",
      confirmationReference: first.reference,
    });
    const line = structuredClone(current(lineId));
    await ops().save({
      id: line.id,
      version: line.version,
      kind: line.kind,
      reference: line.reference,
      affairId: aId,
      data: { ...line.data, sellPrice: 175 },
    });
    await submit(aId);
    await decide(aId);
    expect(commands()).toHaveLength(1);
    expect(current(first.id)).toMatchObject({
      archived: true,
      data: expect.objectContaining({ status: "Annulée" }),
    });
    expect(current(aId).data).toMatchObject({
      _reviewCommandId: first.id,
      _reviewCommandCreated: false,
      _reviewCommandArchived: true,
    });
  });
  it("autorise les modifications métier mais conserve la provenance et le type client", async () => {
    await submit(aId);
    await decide(aId);
    const before = structuredClone(commands()[0]);
    const editableData = Object.fromEntries(
      Object.entries(before.data).filter(
        ([key]) => !key.startsWith("_quoteOrigin")
      )
    );
    await ops().save({
      id: before.id,
      version: before.version,
      kind: "commande",
      reference: before.reference,
      affairId: aId,
      data: {
        ...editableData,
        subject: "Objet corrigé",
        amountHT: 999,
        commandLines: JSON.stringify([
          {
            description: "Article corrigé",
            quantity: 1,
            unit: "pièce",
            unitPrice: 777,
          },
        ]),
      },
    });
    expect(current(before.id).data).toMatchObject({
      subject: "Objet corrigé",
      amountHT: 777,
      _quoteOriginAffairId: aId,
      _quoteOriginReference: before.data._quoteOriginReference,
      _quoteOriginVersion: before.data._quoteOriginVersion,
      _quoteOriginDigest: before.data._quoteOriginDigest,
    });
    const modified = structuredClone(current(before.id));
    await expect(
      ops().save({
        id: modified.id,
        version: modified.version,
        kind: "commande",
        reference: modified.reference,
        affairId: aId,
        data: {
          ...Object.fromEntries(
            Object.entries(modified.data).filter(
              ([key]) => !key.startsWith("_quoteOrigin")
            )
          ),
          type: "Fournisseur",
        },
      })
    ).rejects.toMatchObject({ code: "CONFLICT" });
    expect(current(before.id).data.type).toBe("Client");
  });
  it("annule atomiquement l’approbation et la commande si l’audit automatique échoue", async () => {
    await submit(aId);
    const beforeAffair = structuredClone(current(aId));
    const beforeRecords = structuredClone(memory.records);
    const beforeAudit = structuredClone(memory.audit);
    memory.failAuditAction = "Création automatique commande client";
    await expect(decide(aId)).rejects.toThrow("audit boundary failure");
    expect(memory.records).toEqual(beforeRecords);
    expect(memory.audit).toEqual(beforeAudit);
    expect(current(aId)).toEqual(beforeAffair);
    expect(commands()).toHaveLength(0);
  });
  it("annule atomiquement l’approbation et la commande si l’insertion échoue", async () => {
    await submit(aId);
    const beforeAffair = structuredClone(current(aId));
    const beforeRecords = structuredClone(memory.records);
    const beforeAudit = structuredClone(memory.audit);
    memory.failRecordInsert = true;
    await expect(decide(aId)).rejects.toThrow("record boundary failure");
    expect(memory.records).toEqual(beforeRecords);
    expect(memory.audit).toEqual(beforeAudit);
    expect(current(aId)).toEqual(beforeAffair);
    expect(commands()).toHaveLength(0);
  });
});

describe("Annulations uniquement hors des dossiers en cours", () => {
  it("retire le devis et ses articles des requêtes actives et les conserve uniquement en consultation Annulations", async () => {
    const before = structuredClone(current(lineId));
    await principal().cancel({
      id: aId,
      version: current(aId).version,
      target: "devis",
      reason: "Proposition retirée par le client",
      confirmationReference: "DEV-001",
    });
    const active = await ops().detail({ id: aId });
    expect(active.records.some(row => row.id === lineId)).toBe(false);
    expect(active.affair.archived).toBe(false);
    expect(await ops().list({ kind: "chiffrage" })).toEqual([]);
    expect(await ops().metrics({ kind: "chiffrage" })).toEqual([]);
    const history = await ops().detail({ id: aId, view: "cancellations" });
    expect(history.records.find(row => row.id === lineId)).toEqual(before);
    expect(await principal().cancellations()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          target: "devis",
          reference: "DEV-001",
          record: expect.objectContaining({ id: aId }),
        }),
      ])
    );
  });
  it("ne réouvre pas une affaire annulée comme dossier actif mais permet sa consultation depuis Annulations", async () => {
    memory.records = memory.records.filter(
      row => row.kind === "affaire" || row.kind === "chiffrage"
    );
    await principal().cancel({
      id: aId,
      version: current(aId).version,
      target: "affaire",
      reason: "Dossier déplacé vers les annulations",
      confirmationReference: current(aId).reference,
    });
    await expect(ops().detail({ id: aId })).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
    const history = await ops().detail({ id: aId, view: "cancellations" });
    expect(history.affair.archived).toBe(true);
    expect(history.records.find(row => row.id === lineId)?.archived).toBe(true);
    expect(history.audit.length).toBeGreaterThan(0);
  });
});
