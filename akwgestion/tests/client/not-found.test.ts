// @vitest-environment jsdom
//
// Lot 3.1, commit 3 : la page introuvable (route inconnue, /404, impression
// désactivée) est en français et ramène au tableau de bord.
import { createElement as h } from "react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

beforeEach(() => {
  // Déjà sur /404 : la page ne force pas de rechargement.
  window.history.replaceState(null, "", "/404");
});
afterEach(cleanup);

async function mount() {
  const { default: NotFound } = await import("../../client/src/pages/NotFound");
  render(h(NotFound));
}

describe("NotFound", () => {
  it("parle français", async () => {
    await mount();
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Page introuvable");
    expect(document.body.textContent).toMatch(/n’existe pas ou a été déplacée/);
    const text = document.body.textContent ?? "";
    for (const english of ["Page Not Found", "Sorry", "Go Home", "doesn't exist", "moved or deleted"])
      expect(text, english).not.toContain(english);
  });

  it("ramène au tableau de bord", async () => {
    await mount();
    fireEvent.click(screen.getByRole("button", { name: "Retour au tableau de bord" }));
    expect(window.location.pathname).toBe("/");
  });

  it("garde la consigne noindex pour les moteurs de recherche", async () => {
    await mount();
    expect(document.head.querySelector('meta[name="robots"]')?.getAttribute("content")).toBe(
      "noindex"
    );
  });
});
