import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

// Lot 3.0, commit 3 : la répétition d'installation tourne dans le contrôle
// GitHub (job "Image de production"). Ce test vérifie qu'elle y est
// branchée ; la preuve d'exécution est le journal du job.

const root = path.resolve(import.meta.dirname, "../..");
const script = path.join(root, "scripts", "repetition-installation.mjs");
const ci = readFileSync(
  path.join(root, "..", ".github", "workflows", "ci.yml"),
  "utf8"
).replace(/\r\n/g, "\n");

function job(name: string): string {
  const start = ci.indexOf(`\n  ${name}:\n`);
  if (start < 0) return "";
  const rest = ci.slice(start + 1);
  const next = rest.slice(1).search(/\n  [a-z][\w-]*:\n/);
  return next < 0 ? rest : rest.slice(0, next + 1);
}

describe("répétition d'installation dans le contrôle GitHub (lot 3.0)", () => {
  it("contrôle : le job de l'image est trouvé", () => {
    expect(job("image")).toMatch(/docker build/);
  });

  it("migre une base vide par l'image, deux fois, la seconde sans effet", () => {
    const image = job("image");
    expect(image).toMatch(/MYSQL_DATABASE: akw_image/);
    expect(image).toMatch(/"\$IMAGE" node dist\/migrate\.js/);
    expect(image).toMatch(/Migrations : 0 appliquée\(s\)/);
  });

  it("compare le schéma de migrate.js à celui de drizzle-kit migrate", () => {
    const image = job("image");
    expect(image).toMatch(/DATABASE_URL="\$KIT_URL" pnpm db:migrate/);
    expect(image).toMatch(/diff schema-drizzle-kit\.sql schema-migrate-js\.sql/);
    expect(image).toMatch(/__drizzle_migrations/);
  });

  it("lance la répétition contre le conteneur démarré", () => {
    expect(job("image")).toMatch(/node scripts\/repetition-installation\.mjs/);
  });

  it("vérifie TLS avec une autorité privée : NODE_EXTRA_CA_CERTS et verifyIdentity", () => {
    const image = job("image");
    expect(image).toMatch(/--require-secure-transport=ON/);
    expect(image).toMatch(/NODE_EXTRA_CA_CERTS=/);
    expect(image).toMatch(/verifyIdentity%22%3Atrue/);
    for (const label of ["A. ", "B. ", "C. ", "D. "]) expect(image).toContain(`"${label}`);
  });

  it("vérifie la cause du run 19 : cache d'authentification, puis redémarrage de MySQL", () => {
    const image = job("image");
    expect(image).toMatch(/docker restart mysql-cache/);
    expect(image).toMatch(/--ssl-mode=REQUIRED/);
    expect(image.match(/PUBLIC_KEY_RETRIEVAL_NOT_ALLOWED/g)?.length).toBeGreaterThanOrEqual(2);
  });

  it("le script couvre tout le parcours et se lit sans erreur", () => {
    expect(existsSync(script)).toBe(true);
    const source = readFileSync(script, "utf8");
    for (const step of [
      "/api/health",
      "dist/authorize-activation.js",
      "auth.activatePrincipal",
      "auth.login",
      "business.dashboard",
      '"restart"',
      "seconde activation",
      "seconde autorisation",
    ])
      expect(source, step).toContain(step);
    execFileSync(process.execPath, ["--check", script]);
  });
});
