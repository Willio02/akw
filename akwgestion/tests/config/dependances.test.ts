import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

// Lot 2.D, commit 3 : chaque dépendance déclarée doit servir. Méthode : une
// dépendance est utilisée si son nom apparaît entre guillemets (import,
// require, vi.mock, @import CSS, configuration) dans le code, les tests, les
// scripts ou la configuration, ou si un script de package.json appelle son
// exécutable. Les dépendances implicites sont listées avec leur raison.

const root = path.resolve(import.meta.dirname, "../..");
const pkg = JSON.parse(readFileSync(path.join(root, "package.json"), "utf8"));
const workspace = readFileSync(path.join(root, "pnpm-workspace.yaml"), "utf8");

const IMPLICIT: Record<string, string> = {
  mysql2: "pilote chargé par drizzle-orm/mysql2 (server/db.ts)",
  "@testing-library/dom": "dépendance pair de @testing-library/react",
  jsdom: "environnement de test choisi par le commentaire @vitest-environment",
  "@types/express": "types de express",
  "@types/node": "types de Node.js",
  "@types/nodemailer": "types de nodemailer",
  "@types/react": "types de react",
  "@types/react-dom": "types de react-dom",
};

const SCANNED_DIRS = ["client", "server", "shared", "scripts", "tests", "drizzle"];
const SCANNED_EXT = /\.(m?[jt]sx?|css|json|ya?ml|html|py)$|^Dockerfile$/;
const SKIPPED = new Set(["node_modules", "dist", ".git"]);

function collect(dir: string, out: string[]) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (SKIPPED.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) collect(full, out);
    else if (SCANNED_EXT.test(entry.name)) out.push(full);
  }
}

function sources() {
  const files: string[] = [];
  for (const dir of SCANNED_DIRS) {
    if (existsSync(path.join(root, dir))) collect(path.join(root, dir), files);
  }
  for (const name of readdirSync(root)) {
    const full = path.join(root, name);
    if (!statSync(full).isFile()) continue;
    if (name === "package.json" || name === "pnpm-lock.yaml") continue;
    if (SCANNED_EXT.test(name) || name.startsWith(".")) files.push(full);
  }
  // Ce test cite des noms de paquets : il ne compte pas comme un usage.
  return files
    .filter(f => path.basename(f) !== "dependances.test.ts")
    .map(f => readFileSync(f, "utf8"));
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");

function binariesOf(name: string): string[] {
  const manifest = path.join(root, "node_modules", name, "package.json");
  if (!existsSync(manifest)) return [];
  const bin = JSON.parse(readFileSync(manifest, "utf8")).bin;
  if (!bin) return [];
  return typeof bin === "string" ? [name.split("/").pop()!] : Object.keys(bin);
}

function unused(names: string[], texts: string[], scripts: string) {
  return names.filter(name => {
    const quoted = new RegExp(`["'\`]${escape(name)}(/[^"'\`]*)?["'\`]`);
    if (texts.some(t => quoted.test(t))) return false;
    return !binariesOf(name).some(bin =>
      new RegExp(`(^|[\\s&;])${escape(bin)}(\\s|$)`, "m").test(scripts)
    );
  });
}

const declared = [
  ...Object.keys(pkg.dependencies ?? {}),
  ...Object.keys(pkg.devDependencies ?? {}),
];
const scripts = Object.values(pkg.scripts as Record<string, string>).join("\n");

describe("dépendances (lot 2.D)", () => {
  it("contrôle : la méthode distingue un paquet utilisé d'un paquet absent", () => {
    const texts = sources();
    expect(unused(["express", "vitest", "tsx"], texts, scripts)).toEqual([]);
    expect(unused(["paquet-que-rien-n-importe"], texts, scripts)).toEqual([
      "paquet-que-rien-n-importe",
    ]);
  });

  it("chaque dépendance implicite est déclarée", () => {
    expect(declared).toEqual(expect.arrayContaining(Object.keys(IMPLICIT)));
  });

  it("ne déclare aucune dépendance que rien n'utilise", () => {
    const candidates = declared.filter(name => !(name in IMPLICIT));
    expect(unused(candidates, sources(), scripts)).toEqual([]);
  });

  it("ne déclare pas pnpm : sa version est fixée par packageManager", () => {
    expect(declared).not.toContain("pnpm");
    expect(pkg.packageManager).toMatch(/^pnpm@/);
  });

  it("n'applique plus le correctif wouter (registre de routes de l'ancien aperçu)", () => {
    expect(workspace).not.toMatch(/patchedDependencies/);
    expect(existsSync(path.join(root, "patches"))).toBe(false);
    expect(readFileSync(path.join(root, "Dockerfile"), "utf8")).not.toMatch(
      /patches/
    );
  });
});
