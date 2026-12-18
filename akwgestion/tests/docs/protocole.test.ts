// Protocole LYNXA à la racine du dépôt, avec la section 7 propre à AKW, et
// CLAUDE.md qui impose de le lire.
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const root = path.resolve(import.meta.dirname, "../../..");
const read = (name: string) => readFileSync(path.join(root, name), "utf8");

/** Texte d'une section de niveau 2, du titre jusqu'à la section suivante. */
function section(text: string, number: number) {
  const start = text.indexOf(`\n## ${number}. `);
  const end = text.indexOf("\n## ", start + 1);
  return text.slice(start, end === -1 ? undefined : end);
}

describe("protocole de travail à la racine", () => {
  it("existe à la racine du dépôt", () => {
    expect(existsSync(path.join(root, "PROTOCOLE-TRAVAIL-LYNXA.md"))).toBe(true);
  });

  it("section 7 : instance AKW et ses huit points, plus d'instance YITERE", () => {
    const s7 = section(read("PROTOCOLE-TRAVAIL-LYNXA.md"), 7);
    expect(s7).toContain("### Instance : AKW");
    expect(s7).toContain("nouvel hébergement");
    expect(s7).not.toMatch(/yitere/i);
    expect(s7.match(/^[1-8]\. /gm)).toHaveLength(8);
  });

  it("contrôle : les sections 8 et 9 sont toujours là", () => {
    const text = read("PROTOCOLE-TRAVAIL-LYNXA.md");
    expect(section(text, 8)).toContain("Ce que l'agent ne fait jamais");
    expect(section(text, 9)).toContain("Sauvegarde vérifiée avant toute migration");
  });

  it("CLAUDE.md impose de lire le protocole", () => {
    expect(existsSync(path.join(root, "CLAUDE.md"))).toBe(true);
    expect(read("CLAUDE.md")).toContain("PROTOCOLE-TRAVAIL-LYNXA.md");
  });
});
