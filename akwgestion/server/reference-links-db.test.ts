import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { eq, inArray } from "drizzle-orm";
import { appRouter } from "./routers";
import { getDb } from "./db";
import { stripReview } from "./reviews";
import type { TrpcContext } from "./_core/context";
import type { AccountView, AkwRecord, RecordData } from "../shared/akw";
import { akwRecords, akwAudit } from "../drizzle/akwSchema";
import { akwAccounts } from "../drizzle/authSchema";
import { akwReviewNotifications } from "../drizzle/notificationSchema";
import { akwClients, akwSuppliers } from "../drizzle/partySchema";
import { akwArticles } from "../drizzle/catalogSchema";

vi.mock("./reviewMail", () => ({
  sendReviewMail: vi.fn(async () => ({ status: "accepted", errorCode: null })),
}));
const ACTIVE = process.env.MANUS_WEBDEV_TEST_ACTIVE === "1";
const suite = ACTIVE ? describe : describe.skip;
const ACTOR = 820001;
const caller = (role: AccountView["role"] = "principal") =>
  appRouter.createCaller({
    account: {
      id: ACTOR,
      name: "Contrôle liens isolés",
      email: "links@example.invalid",
      role,
      active: true,
      mustChangePassword: false,
    },
  } as TrpcContext);
let db: NonNullable<Awaited<ReturnType<typeof getDb>>>;
let allowed = false;
const records: string[] = [],
  clients: string[] = [],
  suppliers: string[] = [],
  articles: string[] = [];
const keep = (record: AkwRecord) => {
  records.push(record.id);
  return record;
};
const client = async () => {
  const r = await caller().parties.save({
    type: "client",
    data: { name: "Client d’origine", address: "Adresse d’origine" },
  });
  clients.push(r.id);
  return r;
};
const supplier = async () => {
  const r = await caller().parties.save({
    type: "supplier",
    data: { name: "Fournisseur isolé" },
  });
  suppliers.push(r.id);
  return r;
};
const article = async () => {
  const r = await caller().catalog.save({
    data: {
      name: "Article d’origine",
      unit: "pièce",
      buyPrice: 700,
      sellPrice: 1500,
    },
  });
  articles.push(r.id);
  return r;
};
const affair = async (extra: RecordData = {}) =>
  keep(
    await caller("operations").business.save({
      kind: "affaire",
      reference: "LOCAL-" + randomUUID(),
      data: {
        date: "2026-12-14",
        client: "Client libre historique",
        activity: "EPI",
        subject: "Contrôle isolé",
        stage: "Chiffrage",
        quoteReference: "DEV-" + randomUUID(),
        quoteDate: "2026-12-14",
        quoteVatRate: 0,
        ...extra,
      },
    })
  );
const current = async (id: string) =>
  (
    await db.select().from(akwRecords).where(eq(akwRecords.id, id))
  )[0] as AkwRecord;

suite("Liens de répertoires — procédures réelles sur SQL éphémère", () => {
  beforeAll(async () => {
    if (!ACTIVE) throw new Error("Base isolée obligatoire");
    const connection = await getDb();
    if (!connection) throw new Error("Base indisponible");
    db = connection;
    for (const table of [
      akwRecords,
      akwAccounts,
      akwClients,
      akwSuppliers,
      akwArticles,
    ]) {
      if ((await db.select().from(table).limit(1)).length)
        throw new Error("Le contrôle exige une base métier vide");
    }
    allowed = true;
  });
  afterEach(async () => {
    if (!ACTIVE || !allowed) return;
    if (records.length) {
      await db
        .delete(akwReviewNotifications)
        .where(inArray(akwReviewNotifications.recordId, records));
      await db.delete(akwRecords).where(inArray(akwRecords.id, records));
    }
    if (clients.length)
      await db.delete(akwClients).where(inArray(akwClients.id, clients));
    if (suppliers.length)
      await db.delete(akwSuppliers).where(inArray(akwSuppliers.id, suppliers));
    if (articles.length)
      await db.delete(akwArticles).where(inArray(akwArticles.id, articles));
    await db.delete(akwAudit).where(eq(akwAudit.actorId, ACTOR));
    records.length = clients.length = suppliers.length = articles.length = 0;
  });
  it("préserve la saisie libre et refuse une fiche fournisseur utilisée comme client", async () => {
    const s = await supplier();
    await expect(affair({ clientId: s.id })).rejects.toMatchObject({
      code: "BAD_REQUEST",
    });
    await expect(affair({ clientId: "invalide" })).rejects.toMatchObject({
      code: "BAD_REQUEST",
    });
    const a = await affair();
    expect(a.data.client).toBe("Client libre historique");
    expect(await db.select().from(akwRecords)).toHaveLength(1);
  });
  it("conserve l’instantané client après modification et archivage de sa fiche", async () => {
    const c = await client();
    const a = await affair({
      clientId: c.id,
      client: c.data.name,
      clientAddress: c.data.address,
    });
    const persisted = await current(a.id);
    const updated = await caller().parties.save({
      type: "client",
      id: c.id,
      version: c.version,
      data: { ...c.data, name: "Client renommé", address: "Nouvelle adresse" },
    });
    expect(await current(a.id)).toEqual(persisted);
    await caller().parties.archive({
      type: "client",
      id: c.id,
      version: updated.version,
    });
    await expect(affair({ clientId: c.id })).rejects.toMatchObject({
      code: "BAD_REQUEST",
    });
    const edited = await caller("operations").business.save({
      kind: "affaire",
      id: a.id,
      version: a.version,
      reference: a.reference,
      data: { ...stripReview(a.data), notes: "Nouvelle note interne" },
    });
    expect(edited.data.client).toBe(c.data.name);
    expect(edited.data.clientAddress).toBe(c.data.address);
  });
  it("utilise un article dans une cotation avec des prix ajustables, puis conserve les anciennes cotations", async () => {
    const a = await affair(),
      s = await supplier(),
      item = await article();
    const quotation = keep(
      await caller("operations").business.save({
        kind: "cotation",
        affairId: a.id,
        reference: "COT-" + randomUUID(),
        data: {
          date: "2026-12-14",
          supplier: s.data.name,
          supplierId: s.id,
          articleId: item.id,
          subject: item.data.name,
          unit: item.data.unit,
          quantity: 2,
          buyPrice: 900,
          status: "Demandé",
        },
      })
    );
    expect(quotation.data.articleId).toBe(item.id);
    expect(quotation.data.buyPrice).toBe(900);
    await caller().catalog.archive({ id: item.id, version: item.version });
    const update = await caller("operations").business.save({
      kind: "cotation",
      id: quotation.id,
      version: quotation.version,
      affairId: a.id,
      reference: quotation.reference,
      data: { ...quotation.data, status: "Offre reçue" },
    });
    expect(update.data.subject).toBe(item.data.name);
    await expect(
      caller("operations").business.save({
        kind: "cotation",
        affairId: a.id,
        reference: "BAD-" + randomUUID(),
        data: { ...quotation.data },
      })
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });
  it("ajoute catalogue et saisie libre au même devis et annule un groupe contenant une référence invalide", async () => {
    const a = await affair(),
      item = await article();
    const line = {
      subject: item.data.name,
      unit: item.data.unit,
      quantity: 2,
      buyPrice: 900,
      fees: 0,
      sellPrice: 2000,
    };
    const before = await current(a.id);
    await expect(
      caller("operations").business.addQuoteLines({
        affairId: a.id,
        version: a.version,
        lines: [
          { ...line, articleId: item.id },
          { ...line, articleId: randomUUID() },
        ],
      })
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(await current(a.id)).toEqual(before);
    expect(await db.select().from(akwRecords)).toHaveLength(1);
    const result = await caller("operations").business.addQuoteLines({
      affairId: a.id,
      version: a.version,
      lines: [
        { ...line, articleId: item.id },
        { ...line, subject: "Article libre" },
      ],
    });
    result.added.forEach(r => records.push(r.id));
    expect(result.added[0].data.articleId).toBe(item.id);
    expect(result.added[0].data.sellPrice).toBe(2000);
    expect(result.quoteHT).toBe(
      result.added.reduce(
        (sum, r) => sum + Number(r.data.quantity) * Number(r.data.sellPrice),
        0
      )
    );
    expect(result.affair.data._reviewState).toBe("draft");
  });
  it("refuse les liens de commandes dans le mauvais répertoire", async () => {
    const a = await affair(),
      c = await client(),
      s = await supplier();
    const data = {
      date: "2026-12-14",
      type: "Client",
      party: c.data.name,
      subject: "Commande",
      amountHT: 1000,
      status: "À confirmer",
    };
    await expect(
      caller("operations").business.save({
        kind: "commande",
        affairId: a.id,
        reference: "BAD-" + randomUUID(),
        data: { ...data, supplierId: s.id },
      })
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    const command = keep(
      await caller("operations").business.save({
        kind: "commande",
        affairId: a.id,
        reference: "CMD-" + randomUUID(),
        data: { ...data, clientId: c.id },
      })
    );
    expect(command.data.clientId).toBe(c.id);
  });
  it("ne modifie ni la confirmation ni l’impression d’un devis lorsque les fiches maîtres changent", async () => {
    const c = await client(),
      item = await article();
    const a = await affair({
      clientId: c.id,
      client: c.data.name,
      clientAddress: c.data.address,
    });
    const added = await caller("operations").business.addQuoteLines({
      affairId: a.id,
      version: a.version,
      lines: [
        {
          subject: item.data.name,
          unit: item.data.unit,
          quantity: 1,
          buyPrice: 700,
          fees: 0,
          sellPrice: 1500,
          articleId: item.id,
        },
      ],
    });
    added.added.forEach(r => records.push(r.id));
    await caller("operations").business.reviewSubmit({
      id: a.id,
      version: added.affair.version,
    });
    await caller().business.reviewDecide({
      id: a.id,
      version: (await current(a.id)).version,
      decision: "approved",
    });
    const approved = await current(a.id),
      printed = await caller().documents.printable({ type: "devis", id: a.id });
    const changedClient = await caller().parties.save({
      type: "client",
      id: c.id,
      version: c.version,
      data: {
        ...c.data,
        name: "Client catalogue renommé",
        address: "Adresse catalogue changée",
      },
    });
    const changedItem = await caller().catalog.save({
      id: item.id,
      version: item.version,
      data: {
        ...item.data,
        name: "Article catalogue renommé",
        sellPrice: 5000,
      },
    });
    await caller().parties.archive({
      type: "client",
      id: c.id,
      version: changedClient.version,
    });
    await caller().catalog.archive({
      id: item.id,
      version: changedItem.version,
    });
    expect(await current(a.id)).toEqual(approved);
    expect(
      await caller().documents.printable({ type: "devis", id: a.id })
    ).toEqual(printed);
    const exported = JSON.parse((await caller().business.export()).data);
    expect(exported.clients).toHaveLength(1);
    expect(exported.articles).toHaveLength(1);
  });
  it("annule la confirmation lorsque seule la fiche client liée change", async () => {
    const first = await client(),
      second = await client();
    const a = await affair({
      clientId: first.id,
      client: first.data.name,
      clientAddress: first.data.address,
    });
    const added = await caller("operations").business.addQuoteLines({
      affairId: a.id,
      version: a.version,
      lines: [
        {
          subject: "Article libre",
          quantity: 1,
          buyPrice: 700,
          fees: 0,
          sellPrice: 1500,
        },
      ],
    });
    added.added.forEach(r => records.push(r.id));
    await caller("operations").business.reviewSubmit({
      id: a.id,
      version: added.affair.version,
    });
    await caller().business.reviewDecide({
      id: a.id,
      version: (await current(a.id)).version,
      decision: "approved",
    });
    const approved = await current(a.id);
    const sent = await caller("operations").business.save({
      kind: "affaire",
      id: a.id,
      version: approved.version,
      reference: a.reference,
      data: { ...stripReview(approved.data), stage: "Devis envoyé" },
    });
    expect(sent.data._reviewState).toBe("approved");
    const changed = await caller("operations").business.save({
      kind: "affaire",
      id: a.id,
      version: sent.version,
      reference: a.reference,
      data: { ...stripReview(sent.data), clientId: second.id },
    });
    expect(changed.data.client).toBe(first.data.name);
    expect(changed.data.clientAddress).toBe(first.data.address);
    expect(changed.data.clientId).toBe(second.id);
    expect(changed.data._reviewState).toBe("draft");
    expect(changed.data.stage).toBe("Chiffrage");
    await expect(
      caller().documents.printable({ type: "devis", id: a.id })
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
  });
});
