// Aucune trace active de Manus : ni « manus » ni « webdev » dans le code, la
// configuration et le contrôle GitHub. Les documents d'historique (TODO.md,
// plan.md, architecture.md) ne sont pas lus.
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const app = path.resolve(import.meta.dirname, "../..");
const repo = path.resolve(app, "..");
const TRACE = /manus|webdev/i;

/** Dossiers lus en entier, et fichiers de configuration lus un à un. */
const DIRECTORIES = ["server", "client", "shared", "scripts", "tests", "drizzle"];
const CONFIG_FILES = [
  "package.json",
  "tsconfig.json",
  "vite.config.ts",
  "vitest.config.ts",
  "drizzle.config.ts",
  "components.json",
  "pnpm-workspace.yaml",
  "Dockerfile",
  ".gitignore",
  ".dockerignore",
  ".env.example",
  "README.md",
];

/**
 * Exceptions, chacune justifiée. Un fichier entier, ou une seule ligne quand
 * `line` est donnée.
 */
const EXCEPTIONS: Array<{ file: string; line?: string; reason: string }> = [
  { file: "tests/config/aucune-trace-manus.test.ts", reason: "ce test lui-même" },
  { file: "tests/config/retrait-manus.test.ts", reason: "vérifie l'absence des fichiers Manus" },
  { file: "tests/config/env-example.test.ts", reason: "vérifie l'absence des variables Manus" },
  { file: "tests/client/logo.test.ts", reason: "vérifie l'absence du chemin de stockage Manus" },
  { file: "server/app-url.test.ts", reason: "vérifie l'absence de l'adresse Manus" },
  {
    file: "tests/server/accounts.test.ts",
    reason: "vérifie qu'un cookie de session de la plateforme est refusé",
  },
  {
    file: "drizzle/schema.ts",
    line: "  /** Manus OAuth identifier (openId) returned from the OAuth callback. Unique per user. */",
    reason: "commentaire de la table users, conservée sans migration",
  },
];

function walk(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).flatMap(name => {
    if (["node_modules", "dist", ".git"].includes(name)) return [];
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) return walk(full);
    return [full];
  });
}

function scannedFiles(): string[] {
  return [
    ...DIRECTORIES.flatMap(dir => walk(path.join(app, dir))),
    ...CONFIG_FILES.map(file => path.join(app, file)).filter(existsSync),
    ...walk(path.join(repo, ".github")),
  ];
}

function display(file: string) {
  const relative = path.relative(app, file).replace(/\\/g, "/");
  return relative.startsWith("../") ? relative.slice(3) : relative;
}

/** Traces trouvées, une entrée « fichier:ligne : texte » par occurrence. */
function traces(): string[] {
  const found: string[] = [];
  for (const file of scannedFiles()) {
    const name = display(file);
    if (TRACE.test(name) && !EXCEPTIONS.some(e => e.file === name && !e.line))
      found.push(`${name} : nom de fichier`);
    if (/\.(png|jpe?g|webp|ico|gif|woff2?)$/i.test(file)) continue;
    const lines = readFileSync(file, "utf8").replace(/\r\n/g, "\n").split("\n");
    lines.forEach((text, index) => {
      if (!TRACE.test(text)) return;
      const allowed = EXCEPTIONS.some(
        e => e.file === name && (e.line === undefined || e.line === text)
      );
      if (!allowed) found.push(`${name}:${index + 1} : ${text.trim().slice(0, 120)}`);
    });
  }
  return found;
}

describe("aucune trace de Manus", () => {
  it("contrôle : le relevé lit bien le code, la configuration et le contrôle GitHub", () => {
    const names = scannedFiles().map(display);
    for (const expected of [
      "server/accounts.ts",
      "client/src/main.tsx",
      "shared/akw.ts",
      "scripts/check-runtime.ts",
      "package.json",
      ".gitignore",
      ".github/workflows/ci.yml",
    ])
      expect(names, expected).toContain(expected);
    // Et il détecte une trace : le commentaire autorisé de la table users.
    const schema = readFileSync(path.join(app, "drizzle/schema.ts"), "utf8");
    expect(TRACE.test(schema)).toBe(true);
  });

  it("chaque exception existe encore et contient bien une trace", () => {
    for (const exception of EXCEPTIONS) {
      const file = path.join(app, exception.file);
      expect(existsSync(file), exception.file).toBe(true);
      const text = readFileSync(file, "utf8").replace(/\r\n/g, "\n");
      if (exception.line) expect(text.split("\n"), exception.file).toContain(exception.line);
      else expect(TRACE.test(text), exception.file).toBe(true);
    }
  });

  it("aucune occurrence de « manus » ni de « webdev » hors exceptions", () => {
    expect(traces()).toEqual([]);
  });
});
