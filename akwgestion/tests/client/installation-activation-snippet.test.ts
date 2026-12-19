// @vitest-environment jsdom
//
// docs/INSTALLATION.md donne à Cellou un extrait à coller dans la console du
// navigateur, sur /installation : il tire un jeton de 256 bits, l'envoie à la
// page par l'événement akw-activation-invitation et affiche son condensat
// SHA-256, seul transmis à node dist/authorize-activation.js.
//
// Ce test extrait ce code du document et l'exécute contre la vraie page
// d'activation. Seule l'API tRPC est remplacée (aucun appel ici).
import { createHash, webcrypto } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { createElement as h } from "react";
import { act } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";

vi.mock("../../client/src/lib/trpc", () => ({
  trpc: {
    auth: {
      activatePrincipal: {
        useMutation: () => ({ mutate: () => undefined, isPending: false }),
      },
    },
  },
}));

const doc = readFileSync(
  path.resolve(import.meta.dirname, "../../../docs/INSTALLATION.md"),
  "utf8"
).replace(/\r\n/g, "\n");

function snippet(): string {
  const marker = doc.indexOf("<!-- extrait-activation -->");
  if (marker < 0) return "";
  const block = doc.slice(marker).match(/```js\n([\s\S]*?)\n```/);
  return block ? block[1] : "";
}

afterEach(cleanup);

describe("extrait d'activation de docs/INSTALLATION.md", () => {
  it("le document contient l'extrait, marqué", () => {
    expect(snippet()).toMatch(/akw-activation-invitation/);
  });

  it("ouvre le formulaire et affiche le condensat SHA-256 du jeton envoyé", async () => {
    const { ActivationPage } = await import("../../client/src/akw/ActivationPage");
    render(
      h(ActivationPage, {
        installationReady: false,
        csrfReady: true,
        onActivated: async () => undefined,
      })
    );
    // Contrôle : sans invitation, pas de formulaire.
    expect(screen.getByText("Préparer le compte principal.")).toBeTruthy();
    expect(screen.queryByLabelText("Nom complet")).toBeNull();

    const sent: string[] = [];
    window.addEventListener("akw-activation-invitation", event =>
      sent.push((event as CustomEvent<{ token: string }>).detail.token)
    );
    const logged: unknown[][] = [];
    const log = vi.spyOn(console, "log").mockImplementation((...args) => {
      logged.push(args);
    });

    // Dans le navigateur, crypto est celui de la page (contexte sécurisé).
    const run = new Function("crypto", `return (${snippet().trim().replace(/;$/, "")});`);
    await act(async () => {
      await run(webcrypto);
    });
    log.mockRestore();

    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const digest = createHash("sha256").update(sent[0], "utf8").digest("hex");
    const printed = logged.flat().join(" ");
    expect(printed).toContain(digest);
    expect(printed).not.toContain(sent[0]);
    expect(screen.getByText("Choisir vos identifiants.")).toBeTruthy();
    expect(screen.getByLabelText("Nom complet")).toBeTruthy();
  });
});
