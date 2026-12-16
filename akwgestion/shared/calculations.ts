import type { AkwRecord, AffairSummary, RecordData, RecordMetric } from "./akw";
import { isActiveRecord, isQuoteCancelled } from "./cancellations";
export function number(data: RecordData, key: string) {
  const n = Number(data[key] ?? 0);
  return Number.isFinite(n) ? n : 0;
}
export function str(data: RecordData, key: string) {
  return String(data[key] ?? "");
}
export function round(n: number) {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}
export function gnf(n: number) {
  return Math.round(n);
}
export function documentValues(record: Pick<AkwRecord, "data">) {
  const d = record.data,
    sign = d.type === "Avoir" ? -1 : 1;
  const ht = number(d, "amountHT"),
    vat = gnf((ht * number(d, "vatRate")) / 100);
  return {
    vat,
    signedHT: sign * ht,
    ttc: sign * (ht + vat),
    cost: sign * (ht + number(d, "nonRecoverableVAT")),
  };
}
export function commissionAmount(
  data: RecordData,
  revenue: number,
  costs: number
) {
  switch (data.mode) {
    case "Fixe":
      return gnf(number(data, "fixed"));
    case "% CA HT":
      return gnf((Math.max(0, revenue) * number(data, "rate")) / 100);
    case "% marge avant commission":
      return gnf((Math.max(0, revenue - costs) * number(data, "rate")) / 100);
    default:
      return 0;
  }
}
export function paidFor(id: string, records: AkwRecord[], excluding?: string) {
  return gnf(
    records
      .filter(
        r =>
          isActiveRecord(r) &&
          r.kind === "paiement" &&
          r.id !== excluding &&
          r.data.documentId === id
      )
      .reduce((sum, r) => sum + number(r.data, "amount"), 0)
  );
}
export function computeSummary(
  affair: AkwRecord,
  source: AkwRecord[],
  date = new Date()
): AffairSummary {
  const records = source.filter(
    r => isActiveRecord(r) && r.affairId === affair.id
  );
  const of = (kind: AkwRecord["kind"]) => records.filter(r => r.kind === kind);
  const sum = (kind: AkwRecord["kind"], fn: (r: AkwRecord) => number) =>
    gnf(of(kind).reduce((v, r) => v + fn(r), 0));
  const revenueHT = sum("factureClient", r => documentValues(r).signedHT);
  const costs =
    sum("factureFournisseur", r => documentValues(r).cost) +
    sum("frais", r => number(r.data, "cost"));
  const commission = sum("commission", r =>
    commissionAmount(r.data, revenueHT, costs)
  );
  const cash = (nature: string) =>
    sum("paiement", r =>
      r.data.nature === nature ? number(r.data, "amount") : 0
    );
  const billedClientTTC = sum("factureClient", r => documentValues(r).ttc),
    supplierTTC = sum("factureFournisseur", r => documentValues(r).ttc);
  const commissionApproved = sum("commission", r => number(r.data, "approved"));
  const received = cash("Client"),
    supplierPaid = cash("Fournisseur"),
    commissionPaid = cash("Commission");
  const feesPaid = cash("Frais"),
    feeDue = sum("frais", r => number(r.data, "amountDue"));
  const quoteHT = isQuoteCancelled(affair)
    ? 0
    : sum("chiffrage", r =>
        gnf(number(r.data, "quantity") * number(r.data, "sellPrice"))
      );
  const quoteCost = isQuoteCancelled(affair)
    ? 0
    : sum("chiffrage", r =>
        gnf(
          number(r.data, "quantity") * number(r.data, "buyPrice") +
            number(r.data, "fees")
        )
      );
  const alerts: string[] = [];
  const today = date.toISOString().slice(0, 10),
    stage = str(affair.data, "stage");
  if (affair.data.introducer && of("commission").length !== 1)
    alerts.push("Accord de commission manquant.");
  if (!affair.data.introducer && of("commission").length)
    alerts.push("Vérifier la présence déclarée de l’apporteur.");
  if (stage !== "Clôturé" && stage !== "Annulé" && stage !== "Perdu")
    alerts.push(
      "Marge et commission provisoires : coûts ou factures encore à compléter."
    );
  if (revenueHT - costs - commission < 0)
    alerts.push("Marge après commission négative.");
  if (commissionApproved > commission)
    alerts.push(
      "Commission validée supérieure au calcul actuel : vérifier l’accord et les coûts."
    );
  if (commissionPaid > commissionApproved)
    alerts.push("Commission payée au-delà du montant validé.");
  if (
    str(affair.data, "deadline") &&
    str(affair.data, "deadline") < today &&
    !affair.data.quoteReference &&
    !["Perdu", "Annulé", "Clôturé"].includes(stage)
  )
    alerts.push("Date de réponse client dépassée.");
  for (const r of records) {
    const due = str(r.data, "deadline");
    if (!due || due >= today) continue;
    if (r.kind === "factureClient" || r.kind === "factureFournisseur") {
      if (documentValues(r).ttc - paidFor(r.id, records) > 0)
        alerts.push(
          `${r.reference} : facture ${r.kind === "factureClient" ? "client" : "fournisseur"} en retard.`
        );
    }
    if (
      r.kind === "commande" &&
      !["Exécutée", "Annulée"].includes(str(r.data, "status"))
    )
      alerts.push(`${r.reference} : livraison de commande en retard.`);
    if (
      r.kind === "livraison" &&
      !["Complet", "Annulé"].includes(str(r.data, "status"))
    )
      alerts.push(`${r.reference} : mouvement de livraison à terminer.`);
    if (
      r.kind === "cotation" &&
      r.data.status === "Demandé" &&
      !r.data.responseDate
    )
      alerts.push(`${r.reference} : réponse fournisseur attendue.`);
  }
  const clientBalance = billedClientTTC - received,
    supplierBalance = supplierTTC - supplierPaid,
    feeBalance = feeDue - feesPaid,
    commissionBalance = Math.max(0, commissionApproved - commissionPaid);
  if (
    stage === "Clôturé" &&
    (clientBalance !== 0 ||
      supplierBalance !== 0 ||
      feeBalance !== 0 ||
      commissionBalance !== 0)
  )
    alerts.push("Affaire clôturée avec des soldes non réglés : vérifier.");
  return {
    id: affair.id,
    reference: affair.reference,
    client: str(affair.data, "client"),
    subject: str(affair.data, "subject"),
    activity: str(affair.data, "activity"),
    stage,
    quoteHT,
    quoteCost,
    revenueHT,
    costs,
    commission,
    marginBefore: revenueHT - costs,
    marginAfter: revenueHT - costs - commission,
    marginRate: revenueHT
      ? round(((revenueHT - costs - commission) / revenueHT) * 100)
      : 0,
    billedClientTTC,
    received,
    clientBalance,
    supplierTTC,
    supplierPaid,
    supplierBalance,
    feeBalance,
    commissionApproved,
    commissionPaid,
    commissionBalance,
    cashFlow: received - supplierPaid - feesPaid - commissionPaid,
    alerts,
  };
}
export function computeMetrics(
  records: AkwRecord[],
  all: AkwRecord[],
  date = new Date()
): RecordMetric[] {
  const summaries = new Map(
    all
      .filter(r => r.kind === "affaire" && isActiveRecord(r))
      .map(a => [a.id, computeSummary(a, all, date)])
  );
  return records.filter(isActiveRecord).map(r => {
    const d = r.data,
      paid = paidFor(r.id, all),
      out: RecordMetric = { id: r.id };
    if (r.kind === "cotation")
      return {
        ...out,
        total: gnf(
          number(d, "quantity") * number(d, "buyPrice") + number(d, "fees")
        ),
      };
    if (r.kind === "chiffrage") {
      const cost = gnf(
          number(d, "quantity") * number(d, "buyPrice") + number(d, "fees")
        ),
        revenue = gnf(number(d, "quantity") * number(d, "sellPrice"));
      return { ...out, cost, revenue, margin: revenue - cost };
    }
    if (r.kind === "factureClient" || r.kind === "factureFournisseur") {
      const vals = documentValues(r),
        balance = vals.ttc - paid,
        due = str(d, "deadline"),
        today = date.toISOString().slice(0, 10);
      return {
        ...out,
        ...vals,
        paid,
        balance,
        overdueDays:
          balance > 0 && due && due < today
            ? Math.floor((Date.parse(today) - Date.parse(due)) / 86400000)
            : 0,
      };
    }
    if (r.kind === "frais")
      return {
        ...out,
        cost: number(d, "cost"),
        paid,
        balance: number(d, "amountDue") - paid,
      };
    if (r.kind === "commission") {
      const summary = summaries.get(r.affairId ?? "");
      return {
        ...out,
        calculated: commissionAmount(
          d,
          summary?.revenueHT ?? 0,
          summary?.costs ?? 0
        ),
        approved: number(d, "approved"),
        commissionPaid: paid,
        remaining: Math.max(0, number(d, "approved") - paid),
      };
    }
    if (r.kind === "commande") return { ...out, total: number(d, "amountHT") };
    if (r.kind === "paiement") return { ...out, total: number(d, "amount") };
    return out;
  });
}
