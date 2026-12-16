import { useState } from "react";
import { ArrowLeft, Loader2, Printer } from "lucide-react";
import { Link } from "wouter";
import type { ClientPrintDocument, PrintType } from "@shared/documents";
import { trpc } from "@/lib/trpc";
import StandardNotFound from "@/pages/NotFound";
import "./print.css";

const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const printTypes: PrintType[] = ["devis", "facture", "livraison", "commande"];
const isPrintType = (value: string): value is PrintType =>
  printTypes.includes(value as PrintType);

const displayDate = (value: string | null | undefined) => {
  if (!value) return "—";
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return value;
  return new Intl.DateTimeFormat("fr-FR", { dateStyle: "medium" }).format(
    parsed
  );
};

const numberFormat = new Intl.NumberFormat("fr-FR", {
  maximumFractionDigits: 2,
});
const amount = (value: number | null | undefined) =>
  value == null ? "—" : `${numberFormat.format(value)} GNF`;

const printableError = (error: unknown) => {
  const message = (error as { message?: string } | null)?.message;
  return message || "Le document ne peut pas être chargé pour le moment.";
};

function PrintToolbar({
  ready,
  title,
  onPrint,
}: {
  ready: boolean;
  title: string;
  onPrint: () => void;
}) {
  return (
    <div
      className="client-print-toolbar"
      role="toolbar"
      aria-label="Actions d’impression"
    >
      <Link className="client-print-back" href="/affaires">
        <ArrowLeft size={16} /> Retour aux affaires
      </Link>
      <div className="client-print-toolbar-actions">
        <span>
          Vérifiez les mentions légales et fiscales avant toute utilisation.
          Aucun envoi automatique n’est effectué.
        </span>
        <button
          type="button"
          className="client-print-button"
          disabled={!ready}
          onClick={onPrint}
        >
          <Printer size={16} /> Imprimer / enregistrer en PDF
        </button>
      </div>
      <span className="sr-only">{title}</span>
    </div>
  );
}

function DocumentHeader({ document }: { document: ClientPrintDocument }) {
  return (
    <header className="client-print-document-header">
      <div className="client-print-brand">
        <div className="client-print-monogram" aria-hidden="true">
          AKW
        </div>
        <div>
          <strong>{document.company || "AKW EQUIPMENT & TRADING SARL"}</strong>
          <small>Gestion commerciale</small>
        </div>
      </div>
      <div className="client-print-reference">
        <span className="client-print-kicker">{document.title}</span>
        <strong>{document.reference}</strong>
        <span>Date : {displayDate(document.date)}</span>
      </div>
    </header>
  );
}

function ClientBlock({ document }: { document: ClientPrintDocument }) {
  return (
    <section className="client-print-meta-grid">
      <div>
        <span className="client-print-label">Client</span>
        <strong>{document.client || "—"}</strong>
        {document.clientAddress && (
          <span className="client-print-address">{document.clientAddress}</span>
        )}
      </div>
      <div>
        <span className="client-print-label">Affaire</span>
        <strong>{document.affairReference || "—"}</strong>
        {document.commandReference && (
          <span>Commande : {document.commandReference}</span>
        )}
        {document.commandDetails?.sourceReference && (
          <span>
            Référence source : {document.commandDetails.sourceReference}
          </span>
        )}
      </div>
      <div>
        <span className="client-print-label">Objet</span>
        <span>{document.subject || "—"}</span>
      </div>
    </section>
  );
}

function LinesTable({
  document,
  type,
}: {
  document: ClientPrintDocument;
  type: PrintType;
}) {
  const delivery = type === "livraison";
  const commandDetail = document.lines.some(
    line => line.quantity != null && line.unitPrice != null
  );
  const quantities = type !== "commande" || commandDetail;
  const prices = !delivery && (type !== "commande" || commandDetail);
  return (
    <table className="client-print-lines">
      <thead>
        <tr>
          <th>Désignation</th>
          {quantities && <th className="client-print-quantity">Quantité</th>}
          {quantities && <th>Unité</th>}
          {prices && <th className="client-print-number">Prix unitaire HT</th>}
          {!delivery && <th className="client-print-number">Total HT</th>}
        </tr>
      </thead>
      <tbody>
        {document.lines.length ? (
          document.lines.map((line, index) => (
            <tr key={`${line.description}-${index}`}>
              <td>{line.description || "—"}</td>
              {quantities && (
                <td className="client-print-quantity">
                  {line.quantity == null
                    ? "—"
                    : numberFormat.format(line.quantity)}
                </td>
              )}
              {quantities && <td>{line.unit || "—"}</td>}
              {prices && (
                <td className="client-print-number">
                  {amount(line.unitPrice)}
                </td>
              )}
              {!delivery && (
                <td className="client-print-number">{amount(line.totalHT)}</td>
              )}
            </tr>
          ))
        ) : (
          <tr>
            <td
              colSpan={
                1 + (quantities ? 2 : 0) + (prices ? 1 : 0) + (delivery ? 0 : 1)
              }
            >
              Aucune ligne renseignée.
            </td>
          </tr>
        )}
      </tbody>
    </table>
  );
}

function Totals({ document }: { document: ClientPrintDocument }) {
  if (document.type === "commande" && document.commandDetails)
    return (
      <section
        className="client-print-totals"
        aria-label="Montant de la commande"
      >
        <div className="client-print-total-final">
          <span>Total commande HT</span>
          <strong>{amount(document.commandDetails.amountHT)}</strong>
        </div>
      </section>
    );
  if (!document.totals) return null;
  return (
    <section className="client-print-totals" aria-label="Totaux">
      <div>
        <span>Total HT</span>
        <strong>{amount(document.totals.ht)}</strong>
      </div>
      <div>
        <span>TVA ({numberFormat.format(document.totals.vatRate)} %)</span>
        <strong>{amount(document.totals.vat)}</strong>
      </div>
      <div className="client-print-total-final">
        <span>Total TTC</span>
        <strong>{amount(document.totals.ttc)}</strong>
      </div>
    </section>
  );
}

function Approval({ document }: { document: ClientPrintDocument }) {
  if (!document.approval) return null;
  return (
    <p className="client-print-approval">
      Document validé dans le workflow par{" "}
      <strong>{document.approval.name}</strong> le{" "}
      {displayDate(document.approval.date)}. Cette mention décrit une validation
      de workflow et ne constitue pas une signature électronique.
    </p>
  );
}

function DeliverySignatures() {
  return (
    <section className="client-print-signatures">
      <div>
        <strong>Remis par</strong>
        <span>Nom et signature</span>
        <div />
      </div>
      <div>
        <strong>Réception client</strong>
        <span>Date et signature</span>
        <div />
      </div>
      <div className="client-print-reserves">
        <strong>Réserves</strong>
        <span>Observations à la réception</span>
        <div />
      </div>
    </section>
  );
}

function CommandSignatures() {
  return (
    <section className="client-print-signatures">
      <div>
        <strong>Pour AKW</strong>
        <span>Date, nom et signature</span>
        <div />
      </div>
      <div>
        <strong>Client</strong>
        <span>Date, nom et signature</span>
        <div />
      </div>
    </section>
  );
}

export function PrintableSheet({
  document,
}: {
  document: ClientPrintDocument;
}) {
  const type = document.type;
  const delivery = type === "livraison";
  return (
    <main className="client-print-sheet">
      <DocumentHeader document={document} />
      <ClientBlock document={document} />
      {type === "commande" && document.commandDetails && (
        <p className="client-print-callout">
          Statut de gestion :{" "}
          <strong>{document.commandDetails.status || "Non renseigné"}</strong>.{" "}
          Cette impression ne constitue pas une preuve de réception d’un bon de
          commande externe.
        </p>
      )}
      {document.validity && !delivery && (
        <p className="client-print-callout">
          Validité : {displayDate(document.validity)}
        </p>
      )}
      {document.deadline && !delivery && (
        <p className="client-print-callout">
          Échéance : {displayDate(document.deadline)}
        </p>
      )}
      <LinesTable document={document} type={type} />
      {!delivery && <Totals document={document} />}
      {document.terms && !delivery && (
        <section className="client-print-text-block">
          <span className="client-print-label">Conditions</span>
          <p>{document.terms}</p>
        </section>
      )}
      {document.publicNote && (
        <section className="client-print-text-block">
          <span className="client-print-label">Mention</span>
          <p>{document.publicNote}</p>
        </section>
      )}
      {delivery ? (
        <DeliverySignatures />
      ) : type === "commande" ? (
        <CommandSignatures />
      ) : (
        <Approval document={document} />
      )}
      <footer className="client-print-footer">
        <span>{document.company || "AKW EQUIPMENT & TRADING SARL"}</span>
        <span>{document.reference}</span>
        <span>Version {document.version}</span>
      </footer>
    </main>
  );
}

export function PrintPage({ type, id }: { type: string; id: string }) {
  const validType = isPrintType(type);
  const validId = uuidPattern.test(id);
  const enabled = validType && validId;
  const [printing, setPrinting] = useState(false);
  const [printError, setPrintError] = useState("");
  const documentQuery = trpc.documents.printable.useQuery(
    { type: validType ? type : "devis", id },
    {
      enabled,
      staleTime: 0,
      refetchOnWindowFocus: true,
    }
  );
  const printCurrentDocument = async () => {
    setPrinting(true);
    setPrintError("");
    try {
      const refreshed = await documentQuery.refetch({ throwOnError: true });
      if (!refreshed.data)
        throw new Error("Le document ne peut pas être vérifié.");
      // Let React paint the verified, current version before opening the print dialog.
      await new Promise<void>(resolve =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
      );
      window.print();
    } catch (error) {
      setPrintError(printableError(error));
    } finally {
      setPrinting(false);
    }
  };

  if (!enabled) return <StandardNotFound />;
  if (documentQuery.isLoading)
    return (
      <div className="client-print-state">
        <Loader2 className="client-print-spinner" size={20} /> Chargement du
        document…
      </div>
    );
  if (documentQuery.error || !documentQuery.data)
    return (
      <div className="client-print-state client-print-error" role="alert">
        <h1>Document indisponible</h1>
        <p>{printableError(documentQuery.error)}</p>
        <Link className="client-print-back" href="/affaires">
          <ArrowLeft size={16} /> Retour aux affaires
        </Link>
      </div>
    );

  return (
    <div className="client-print-page">
      <PrintToolbar
        ready={!printing && !documentQuery.isFetching}
        title={documentQuery.data.title}
        onPrint={() => void printCurrentDocument()}
      />
      {printError && (
        <p className="client-print-toolbar" role="alert">
          {printError}
        </p>
      )}
      <PrintableSheet document={documentQuery.data} />
    </div>
  );
}
