// Documents AKW du lot 1.4 : sauvegarde MySQL, hypothèses écartées,
// libellé « Annuler » dans requirements.md, note datée dans TODO.md.
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const repo = path.resolve(import.meta.dirname, "../../..");
const app = path.resolve(import.meta.dirname, "../..");
const read = (file: string) =>
  readFileSync(file, "utf8").replace(/\r\n/g, "\n");

/** Ce qui ressemblerait à des accès réels écrits en clair. */
function connectionLeaks(text: string) {
  const patterns = [
    /\bmysqlx?:\/\/\S+/i,
    /\bpassword\s*=\s*(?!<)\S+/i,
    /\sMYSQL_PWD=\S+/,
    /\s-p(?!\s)[^\s…]+/,
  ];
  return patterns.flatMap(p => text.match(p) ?? []);
}

describe("docs/SAUVEGARDE-MYSQL.md", () => {
  const file = path.join(repo, "docs/SAUVEGARDE-MYSQL.md");

  it("couvre dump, comptage, restauration prouvée et rangement", () => {
    expect(existsSync(file)).toBe(true);
    const text = read(file);
    expect(text).toContain("mysqldump");
    expect(text).toContain("--single-transaction");
    expect(text).toContain("COUNT(*)");
    expect(text).toContain("sha256sum");
    expect(text).toMatch(/## 4\. La preuve de restauration/);
    expect(text).toMatch(/diff comptage-production\.txt comptage-restauration\.txt/);
    expect(text).toMatch(/## 6\. Rangement/);
    expect(text).toContain("Cellou exécute, l'agent écrit.");
  });

  it("ne contient aucune chaîne de connexion ni mot de passe", () => {
    expect(connectionLeaks(read(file))).toEqual([]);
  });

  it("contrôle : le détecteur reconnaît des accès écrits en clair", () => {
    expect(connectionLeaks("mysql://akw:secret@hote:3306/akw")).toHaveLength(1);
    expect(connectionLeaks("password=secret")).toHaveLength(1);
    expect(connectionLeaks("mysql -u root -psecret")).toHaveLength(1);
    expect(connectionLeaks("password=<mot de passe>\nmkdir -p dossier")).toEqual([]);
  });
});

describe("docs/HYPOTHESES-ECARTEES.md", () => {
  it("consigne check-vat.py écarté et check-submissions.py non démontré", () => {
    const file = path.join(repo, "docs/HYPOTHESES-ECARTEES.md");
    expect(existsSync(file)).toBe(true);
    const text = read(file);
    expect(text).toContain("check-vat.py");
    expect(text).toContain("ne présélectionne aucun taux de TVA");
    expect(text).toContain("check-submissions.py");
    expect(text).toMatch(/cause n'est pas\s+encore démontrée/);
  });

  it("attribue la preuve sur check-vat.py à Claude, avec le relevé", () => {
    const text = read(path.join(repo, "docs/HYPOTHESES-ECARTEES.md"));
    expect(text).not.toMatch(/Constat de Cellou|démonstration de l'échec est celle de Cellou/);
    expect(text).toMatch(/Relevé de Claude/);
    expect(text).toMatch(/vat-client`?\s+vers\s+`?vat-supplier/);
    expect(text).toMatch(/`'0'`[\s\S]*`''`[\s\S]*500\s+ms/);
    expect(text).toMatch(/390[\s\S]*1280\s+px/);
  });
});

describe("requirements.md", () => {
  it("nomme « Annuler » le bouton qui ferme sans changement", () => {
    const text = read(path.join(app, "requirements.md"));
    expect(text).not.toContain("Conserver la pièce");
    expect(text).not.toContain("séparée de « Annuler »");
    expect(text).toContain(
      "est disponible dans leurs journaux et dans le dossier. Dans la fenêtre de vérification, un second bouton, lui aussi nommé « Annuler », ferme la fenêtre sans rien changer. La suppression est logique"
    );
  });
});

describe("TODO.md", () => {
  // Historique d'origine (commit ca4ba8a), fins de ligne normalisées en LF.
  const ORIGINAL_BYTES = 39235;
  const ORIGINAL_SHA256 =
    "1b594660b92d8edfab3e9a3dd6f01ea74acd60cbfef302f15ec6c7cb9e87a565";
  const bytes = Buffer.from(read(path.join(app, "TODO.md")));

  it("garde l'historique intact, octet pour octet", () => {
    const head = bytes.subarray(0, ORIGINAL_BYTES);
    expect(createHash("sha256").update(head).digest("hex")).toBe(ORIGINAL_SHA256);
  });

  it("se termine par une note datée ajoutée après l'historique", () => {
    const added = bytes.subarray(ORIGINAL_BYTES).toString("utf8");
    expect(added).toMatch(/18 décembre 2026/);
  });
});
