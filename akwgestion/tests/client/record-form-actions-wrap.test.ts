// Constat dans Chrome à 390 px : dans .record-form-actions, « Annuler
// l’affaire » (x = 44 à 186) recouvre « Annuler » (x = 75 à 158) et
// intercepte le clic. Correction : les boutons passent à la ligne
// (flex-wrap: wrap).
//
// Vitest tourne ici sans navigateur : ce test vérifie le contenu de la
// feuille de style, pas la position calculée des boutons. Le contrôle visuel
// à 390 px reste à faire dans Chrome.
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const css = readFileSync(
  path.resolve(import.meta.dirname, "../../client/src/index.css"),
  "utf8"
);

/** Corps des règles dont le sélecteur est exactement `selector`. */
const ruleBodies = (selector: string) =>
  [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
    .filter(([, selectors]) =>
      selectors.split(",").some(s => s.trim() === selector)
    )
    .map(([, , body]) => body);

const declarations = (body: string) =>
  Object.fromEntries(
    body
      .split(";")
      .map(d => d.split(":").map(part => part.trim()))
      .filter(([property, value]) => property && value)
  );

describe(".record-form-actions (affichage à 390 px)", () => {
  it("existe dans index.css et reste une rangée flex", () => {
    const bodies = ruleBodies(".record-form-actions");
    expect(bodies.length).toBeGreaterThan(0);
    expect(bodies.map(declarations)).toContainEqual(
      expect.objectContaining({ display: "flex" })
    );
  });

  it("laisse les boutons passer à la ligne (flex-wrap: wrap)", () => {
    const wraps = ruleBodies(".record-form-actions")
      .map(declarations)
      .some(d => d["flex-wrap"] === "wrap");
    expect(wraps).toBe(true);
  });
});
