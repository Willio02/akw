// Local interaction fixture only: no database, account, network or email.
import React, { useState } from "react";
import { createRoot } from "react-dom/client";
import {
  AddQuoteArticlesForm,
  QuoteArticles,
} from "../client/src/akw/QuoteArticles";
import type { AkwRecord } from "../shared/akw";
import type { QuoteLineInput } from "../shared/quoteLines";

const affair: AkwRecord = {
  id: "10000000-0000-4000-8000-000000000001",
  kind: "affaire",
  affairId: null,
  reference: "LOCAL-CONTROL",
  data: { quoteVatRate: 18 },
  version: 1,
  archived: false,
  createdBy: 1,
  updatedBy: 1,
  createdAt: new Date(),
  updatedAt: new Date(),
};
const line = (
  index: number,
  subject: string,
  quantity: number,
  sellPrice: number
): AkwRecord => ({
  ...affair,
  id: `local-line-${index}`,
  kind: "chiffrage",
  affairId: affair.id,
  reference: `LOCAL-L${index}`,
  data: {
    subject,
    quantity,
    sellPrice,
    unit: "pièces",
    buyPrice: 987654,
    fees: 123456,
  },
});
const originals = [
  line(1, "Article déjà enregistré A", 2, 1500),
  line(2, "Article déjà enregistré B", 3, 2000),
];
function Fixture() {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [captured, setCaptured] = useState<QuoteLineInput[]>([]);
  Object.assign(window, { setQuotePending: setPending });
  return (
    <div style={{ padding: 16, maxWidth: 1100, margin: "auto" }}>
      <AddQuoteArticlesForm
        affair={affair}
        pending={pending}
        error={error}
        onCancel={() => {}}
        onSubmit={lines => {
          Object.assign(window, { capturedQuoteLines: lines });
          setCaptured(lines);
          setError("Échec de contrôle simulé : saisie conservée.");
        }}
      />
      <div style={{ marginTop: 40 }}>
        <QuoteArticles
          affair={affair}
          lines={[
            ...originals,
            ...captured.map((item, index) =>
              line(index + 3, item.subject, item.quantity, item.sellPrice)
            ),
          ]}
        />
      </div>
    </div>
  );
}
createRoot(document.getElementById("root")!).render(<Fixture />);
