// Cahier des charges 9.3 : dans la confirmation d'annulation, le bouton qui
// ferme la fenêtre sans rien annuler s'intitule « Annuler », et non plus
// « Conserver la pièce ».
//
// Vitest tourne ici sans navigateur : le composant est rendu en HTML statique
// (react-dom/server). La fenêtre Radix passe par un portail que le rendu
// serveur n'affiche pas ; elle est remplacée par une doublure qui rend son
// contenu en ligne. L'API tRPC est remplacée par une doublure inerte.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { AccountView, AkwRecord } from "@shared/akw";

vi.mock("@/lib/trpc", () => ({
  trpc: {
    business: {
      cancellationCheck: {
        useQuery: () => ({
          data: undefined,
          isFetching: false,
          error: null,
          refetch: () => undefined,
        }),
      },
      cancel: {
        useMutation: () => ({
          mutate: () => undefined,
          reset: () => undefined,
          isPending: false,
          error: null,
        }),
      },
    },
  },
}));

vi.mock("@/components/ui/dialog", async importOriginal => {
  const actual = await importOriginal<Record<string, unknown>>();
  const passthrough = ({ children }: { children?: unknown }) =>
    createElement("div", null, children as never);
  return {
    ...actual,
    Dialog: passthrough,
    DialogContent: passthrough,
    DialogHeader: passthrough,
    DialogTitle: passthrough,
    DialogDescription: passthrough,
  };
});

const { CancellationAction } = await import(
  "../../client/src/akw/CancellationAction"
);

const principal = {
  id: 1,
  name: "Principal",
  email: "principal@example.invalid",
  role: "principal",
} as unknown as AccountView;

const order = {
  id: "00000000-0000-4000-8000-000000000001",
  kind: "commande",
  affairId: "00000000-0000-4000-8000-000000000002",
  reference: "CMD-AKW-2026-0001",
  data: { type: "Client" },
  version: 3,
  archived: false,
} as unknown as AkwRecord;

const dismissButtons = (html: string) =>
  [...html.matchAll(/<button[^>]*>([^<]*)<\/button>/g)].map(m => m[1].trim());

describe("confirmation d'annulation (cahier des charges 9.3)", () => {
  const html = renderToStaticMarkup(
    createElement(CancellationAction, {
      account: principal,
      record: order,
      target: "commande",
      onChanged: () => undefined,
    })
  );

  it("ne propose plus le libellé « Conserver la pièce »", () => {
    expect(html).not.toContain("Conserver la pièce");
  });

  it("propose un bouton intitulé exactement « Annuler »", () => {
    expect(dismissButtons(html)).toContain("Annuler");
  });
});
