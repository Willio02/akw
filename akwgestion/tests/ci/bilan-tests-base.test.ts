// Bilan des tests de base dans .github/workflows/ci.yml.
//
// Constat : si un afterAll échoue, le rapport JSON de Vitest donne
// success=false et numFailedTests=0. Le bilan ne regardait que les compteurs
// et restait vert. Règle attendue : tout rapport success=false rend le
// contrôle rouge.
//
// Le script testé est celui du workflow, extrait du fichier à chaque
// exécution. Les rapports sont de vrais rapports Vitest (fixtures/), dont seul
// le chemin absolu du poste a été remplacé par /repo/akwgestion.
import { spawnSync } from "node:child_process";
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";

const here = import.meta.dirname;
const workflow = readFileSync(
  path.resolve(here, "../../../.github/workflows/ci.yml"),
  "utf8"
);

/** Le script node du step « Bilan des tests de base », tel qu'exécuté en CI. */
function bilanScript() {
  const match = workflow.match(/<<'EOF'\r?\n([\s\S]*?)\r?\n[ \t]*EOF\r?\n/);
  expect(match, "script de bilan introuvable dans ci.yml").not.toBeNull();
  const lines = match![1].split(/\r?\n/);
  const indent = Math.min(
    ...lines.filter(l => l.trim()).map(l => l.match(/^ */)![0].length)
  );
  return lines.map(l => l.slice(indent)).join("\n");
}

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/** Exécute le bilan sur un seul fichier de base dont le rapport est `fixture`. */
function runBilan(fixture: string) {
  const dir = mkdtempSync(path.join(tmpdir(), "akw-bilan-"));
  dirs.push(dir);
  mkdirSync(path.join(dir, "db-reports"));
  copyFileSync(
    path.join(here, "fixtures", fixture),
    path.join(dir, "db-reports", "exemple-db.json")
  );
  writeFileSync(path.join(dir, "bilan.mjs"), bilanScript());
  const env = { ...process.env };
  delete env.GITHUB_STEP_SUMMARY;
  return spawnSync(process.execPath, ["bilan.mjs"], {
    cwd: dir,
    encoding: "utf8",
    env: {
      ...env,
      DB_TEST_FILES: "server/exemple-db.test.ts",
      MIN_DB_TESTS: "1",
    },
  });
}

describe("bilan des tests de base (ci.yml)", () => {
  it("contrôle : un rapport entièrement vert donne un bilan vert", () => {
    const report = JSON.parse(
      readFileSync(path.join(here, "fixtures/rapport-vert.json"), "utf8")
    );
    expect(report.success).toBe(true);
    const result = runBilan("rapport-vert.json");
    expect(result.status, result.stdout + result.stderr).toBe(0);
  });

  it("un afterAll en échec (success=false, numFailedTests=0) rend le bilan rouge", () => {
    const report = JSON.parse(
      readFileSync(path.join(here, "fixtures/rapport-afterall.json"), "utf8")
    );
    expect(report.success).toBe(false);
    expect(report.numFailedTests).toBe(0);
    const result = runBilan("rapport-afterall.json");
    expect(result.status, result.stdout + result.stderr).toBe(1);
    expect(result.stdout).toContain("success=false");
  });
});
