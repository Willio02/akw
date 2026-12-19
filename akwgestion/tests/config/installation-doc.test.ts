import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

// Lot 3.0, commit 4 : docs/INSTALLATION.md, pas à pas pour Cellou, sans
// hébergeur supposé, et l'hypothèse écartée du run 19.

const repo = path.resolve(import.meta.dirname, "../../..");
const read = (file: string) =>
  existsSync(path.join(repo, file))
    ? readFileSync(path.join(repo, file), "utf8").replace(/\r\n/g, "\n")
    : "";
const installation = read("docs/INSTALLATION.md");

// TLS vérifié, nom compris : la valeur à ajouter à DATABASE_URL.
const TLS = "ssl=%7B%22rejectUnauthorized%22%3Atrue%2C%22verifyIdentity%22%3Atrue%7D";

describe("docs/INSTALLATION.md (lot 3.0)", () => {
  it("couvre chaque étape demandée, dans l'ordre", () => {
    const headings = [...installation.matchAll(/^## \d+\. (.+)$/gm)].map(m => m[1]);
    const expected = [
      /base vide/i,
      /variables/i,
      /sauvegarde/i,
      /migration/i,
      /démarrage/i,
      /activation/i,
      /gmail/i,
      /TRUST_PROXY_HOPS/,
      /section 7/i,
      /retour arrière/i,
    ];
    let index = -1;
    for (const pattern of expected) {
      const found = headings.findIndex((h, i) => i > index && pattern.test(h));
      expect(found, String(pattern)).toBeGreaterThan(index);
      index = found;
    }
  });

  it("Cellou exécute, l'agent écrit ; aucun hébergeur supposé", () => {
    expect(installation).toMatch(/Cellou exécute, l’agent écrit/);
    expect(installation).not.toMatch(/\b(Railway|Render|Fly\.io|Heroku|Vercel|Scalingo|Clever Cloud)\b/);
  });

  it("n'écrit aucune chaîne de connexion réelle : seulement des emplacements", () => {
    const urls = [...installation.matchAll(/mysql:\/\/[^`"\n|]+/g)].map(m => m[0]);
    expect(urls.length).toBeGreaterThan(0); // contrôle : la recherche trouve l'exemple
    for (const url of urls)
      expect(url, url).toMatch(/^mysql:\/\/<[^>]+>:<[^>]+>@<[^>]+>/);
  });

  it("TLS : verifyIdentity, rejectUnauthorized true, NODE_EXTRA_CA_CERTS pour une autorité privée", () => {
    expect(installation).toContain(TLS);
    expect(installation).toMatch(/NODE_EXTRA_CA_CERTS/);
    expect(installation).toMatch(/allowPublicKeyRetrieval[^.]*\.[\s*]*En production : jamais/);
    expect(installation).not.toMatch(/rejectUnauthorized%22%3Afalse|"rejectUnauthorized":\s*false/);
  });

  it("donne les trois commandes d'exploitation de l'image", () => {
    for (const command of [
      "node dist/migrate.js",
      "node dist/authorize-activation.js",
      "node dist/check-gmail.js",
    ])
      expect(installation).toContain(command);
  });

  // Lot 3.1, commit 4 : l'étape 6 passe par le bouton de la page, plus par la console.
  it("étape 6 : le bouton « Préparer l’invitation » remplace l'extrait de console", () => {
    const step6 = installation.slice(
      installation.indexOf("## 6. Activation"),
      installation.indexOf("## 7. "),
    );
    expect(step6.length).toBeGreaterThan(0); // contrôle : l'étape est trouvée
    expect(step6).toContain("Préparer l’invitation");
    expect(step6).toContain("Copier");
    expect(step6).toContain("node dist/authorize-activation.js");
    expect(step6).toMatch(/30 minutes/);
    expect(step6).toMatch(/Ne pas recharger/);
    expect(step6).toContain("Préparer une nouvelle invitation");
    expect(step6).toMatch(/HTTPS/);
    expect(step6).toContain("Le principal est déjà initialisé. Aucune nouvelle invitation autorisée.");
    for (const absent of [
      "extrait-activation",
      "akw-activation-invitation",
      "dispatchEvent",
      "crypto.getRandomValues",
      "```js",
      "console du navigateur",
    ])
      expect(installation, absent).not.toContain(absent);
  });

  it("README, .env.example et SAUVEGARDE-MYSQL recommandent la même valeur TLS", () => {
    for (const file of [
      "akwgestion/README.md",
      "akwgestion/.env.example",
      "docs/SAUVEGARDE-MYSQL.md",
    ])
      expect(read(file), file).toContain(TLS);
  });
});

describe("docs/HYPOTHESES-ECARTEES.md : run #19", () => {
  it("écarte « mysql2 sans TLS fonctionne » avec la cause confirmée", () => {
    const hypotheses = read("docs/HYPOTHESES-ECARTEES.md");
    const entry = hypotheses.slice(hypotheses.indexOf("run #19"));
    expect(hypotheses).toMatch(/^## .*mysql2.*run #19/m);
    expect(entry).toMatch(/cache\s+d['’]authentification/);
    expect(entry).toMatch(/redémarrage/);
    expect(entry).toMatch(/PUBLIC_KEY_RETRIEVAL_NOT_ALLOWED/);
  });
});
