import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

// Lot 2.D, commit 1 : les scripts de package.json écrivent
// "NODE_ENV=development tsx ...". Sous Windows, pnpm les confie à cmd.exe,
// qui ne connaît pas cette syntaxe. L'émulateur de shell de pnpm la comprend
// sur tous les systèmes, sans dépendance ajoutée.

const root = path.resolve(import.meta.dirname, "../..");
const scripts: Record<string, string> = JSON.parse(
  readFileSync(path.join(root, "package.json"), "utf8")
).scripts;
const workspace = readFileSync(path.join(root, "pnpm-workspace.yaml"), "utf8");

// VAR=valeur en tête de commande, ou après && ou ;
const POSIX_ENV_PREFIX = /(^|&&|;)\s*[A-Z_][A-Z0-9_]*=\S*\s+\S/;

function scriptsWithEnvPrefix(all: Record<string, string>) {
  return Object.keys(all).filter((name) => POSIX_ENV_PREFIX.test(all[name]));
}

describe("scripts pnpm sous Windows (lot 2.D)", () => {
  it("contrôle : le détecteur reconnaît la syntaxe VAR=valeur", () => {
    expect(
      scriptsWithEnvPrefix({
        a: "NODE_ENV=production node dist/index.js",
        b: "pnpm build && PORT=1 node x.js",
        c: "vite build",
        d: "esbuild --outfile=dist/x.js a.ts",
      })
    ).toEqual(["a", "b"]);
    expect(scriptsWithEnvPrefix(scripts)).toEqual(
      expect.arrayContaining(["dev", "start"])
    );
  });

  it("active l'émulateur de shell de pnpm, sans dépendance ajoutée", () => {
    expect(workspace).toMatch(/^shellEmulator:\s*true\s*$/m);
    const pkg = readFileSync(path.join(root, "package.json"), "utf8");
    expect(pkg).not.toMatch(/"cross-env"/);
  });
});
