// Constat dans Chrome : « Confirmer l’annulation », activé, a un fond calculé
// rgba(0, 0, 0, 0) et un texte blanc. button.tsx utilise bg-destructive, mais
// index.css ne définit ni --destructive ni --color-destructive : Tailwind ne
// génère donc pas la classe .bg-destructive.
//
// Vitest tourne ici sans navigateur : ce test vérifie le contenu de la
// feuille de style source. La présence de .bg-destructive dans le CSS généré
// est montrée après pnpm build ; la couleur rendue reste à contrôler dans
// Chrome.
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const css = readFileSync(
  path.resolve(import.meta.dirname, "../../client/src/index.css"),
  "utf8"
);

/** Déclarations `--nom: valeur` du premier bloc qui suit `opening`. */
const customProperties = (opening: RegExp) => {
  const match = css.match(
    new RegExp(`${opening.source}\\s*\\{([^{}]*)\\}`, "m")
  );
  expect(match, `bloc ${opening.source} introuvable`).not.toBeNull();
  return Object.fromEntries(
    match![1]
      .split(";")
      .map(d => d.split(":").map(part => part.trim()))
      .filter(([property, value]) => property?.startsWith("--") && value)
  ) as Record<string, string>;
};

describe("couleur destructive (bouton « Confirmer l’annulation »)", () => {
  it("contrôle : :root définit --red", () => {
    expect(customProperties(/^:root/)["--red"]).toBeDefined();
  });

  it(":root définit --destructive à partir de --red", () => {
    expect(customProperties(/^:root/)["--destructive"]).toBe("var(--red)");
  });

  it("@theme inline expose --color-destructive pour la classe bg-destructive", () => {
    expect(customProperties(/^@theme inline/)["--color-destructive"]).toBe(
      "var(--destructive)"
    );
  });
});
