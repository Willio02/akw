import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

// Lot 2.D, commit 5 : surveillance des alertes et image de production.
// Ces vérifications portent sur les fichiers ; la preuve d'exécution est le
// job "Image de production" du contrôle GitHub (construction, démarrage,
// appel à /api/health).

const root = path.resolve(import.meta.dirname, "../..");
const dockerfile = readFileSync(path.join(root, "Dockerfile"), "utf8").replace(
  /\r\n/g,
  "\n"
);
const ci = readFileSync(
  path.join(root, "..", ".github", "workflows", "ci.yml"),
  "utf8"
).replace(/\r\n/g, "\n");

/** Instructions de la dernière étape du Dockerfile (l'image finale). */
function finalStage(text: string): string[] {
  const lines = text
    .split("\n")
    .map(l => l.trim())
    .filter(l => l && !l.startsWith("#"));
  const lastFrom = lines.map(l => /^FROM\s/i.test(l)).lastIndexOf(true);
  return lines.slice(lastFrom);
}

/** Bloc YAML d'un job, de sa clé jusqu'au job suivant. */
function job(name: string): string {
  const start = ci.indexOf(`\n  ${name}:\n`);
  if (start < 0) return "";
  const rest = ci.slice(start + 1);
  const next = rest.slice(1).search(/\n  [a-z][\w-]*:\n/);
  return next < 0 ? rest : rest.slice(0, next + 1);
}

describe("image de production (lot 2.D)", () => {
  it("contrôle : les lectures trouvent l'étape finale et les jobs", () => {
    expect(
      finalStage("FROM a AS b\nRUN x\n# note\nFROM c\nUSER node\n")
    ).toEqual(["FROM c", "USER node"]);
    expect(job("verifications")).toMatch(/pnpm check/);
    expect(job("tests-base")).toMatch(/MIN_DB_TESTS/);
  });

  it("construit en plusieurs étapes, l'image finale sans outils de développement", () => {
    const stage = finalStage(dockerfile);
    expect(stage[0]).toMatch(/^FROM node:22-bookworm-slim/);
    expect(dockerfile.match(/^FROM\s/gim)?.length).toBeGreaterThan(1);
    const text = stage.join("\n");
    // ni pnpm, ni installation, ni build dans l'image finale
    expect(text).not.toMatch(/\bpnpm\b|corepack prepare|npm (ci|install)/);
    // les dépendances copiées viennent d'une installation --prod
    expect(text).toMatch(/COPY --from=(\S+) .*node_modules/);
    const depsStage = text.match(/COPY --from=(\S+) .*node_modules/)![1];
    const deps = dockerfile.slice(
      dockerfile.search(new RegExp(`^FROM .* AS ${depsStage}$`, "im"))
    );
    expect(deps.split(/^FROM\s/im)[1]).toMatch(
      /pnpm install --prod --frozen-lockfile/
    );
    // npm et corepack retirés de l'image finale
    expect(text).toMatch(/rm -rf[^\n]*\/usr\/local\/lib\/node_modules\/npm/);
    expect(text).toMatch(/rm -rf[^\n]*corepack/);
  });

  it("ne tourne pas en root", () => {
    const users = finalStage(dockerfile).filter(l => /^USER\s/i.test(l));
    expect(users.length).toBeGreaterThan(0);
    expect(users.at(-1)).not.toMatch(/^USER\s+(root|0)(:|$)/i);
  });

  it("le contrôle échoue sur une alerte élevée ou critique de pnpm audit --prod", () => {
    expect(job("verifications")).toMatch(
      /run: pnpm audit --prod --audit-level=high\n/
    );
  });

  it("le contrôle construit l'image, la démarre et appelle /api/health", () => {
    const image = job("image");
    expect(image).toMatch(/docker build/);
    expect(image).toMatch(/docker run/);
    expect(image).toMatch(/\/api\/health/);
    expect(image).toMatch(/id -u/);
  });
});
