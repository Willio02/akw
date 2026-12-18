// .env.example : exactement les variables lues par le code, chacune
// expliquée, avec des valeurs fictives ; les variables Manus à part.
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const app = path.resolve(import.meta.dirname, "../..");
const MANUS_MARKER = "# --- Manus : à retirer au lot suivant ---";
/** Lues par les modules Manus sans porter le préfixe MANUS_. */
const MANUS_UNPREFIXED = ["OWNER_OPEN_ID"];

/** Fichiers de code de l'application, hors tests, dépendances et builds. */
function codeFiles(): string[] {
  const walk = (dir: string): string[] =>
    readdirSync(dir).flatMap(name => {
      const full = path.join(dir, name);
      if (statSync(full).isDirectory()) return walk(full);
      return /\.(ts|tsx|mjs|js)$/.test(name) && !/\.(test|spec)\./.test(name)
        ? [full]
        : [];
    });
  return [
    ...["client/src", "server", "shared", "scripts", "drizzle"].flatMap(dir =>
      walk(path.join(app, dir))
    ),
    ...readdirSync(app)
      .filter(name => /\.config\.ts$/.test(name))
      .map(name => path.join(app, name)),
  ];
}

/** Variables d'environnement lues : process.env.X, process.env["X"], env.X. */
function variablesReadByCode() {
  const found = new Map<string, string[]>();
  const patterns = [
    /process\.env\.([A-Z][A-Z0-9_]*)/g,
    /process\.env\[\s*["'`]([A-Z][A-Z0-9_]*)["'`]\s*\]/g,
    /\benv\.([A-Z][A-Z0-9_]*)/g,
    /import\.meta\.env\.([A-Z][A-Z0-9_]*)/g,
  ];
  for (const file of codeFiles()) {
    const text = readFileSync(file, "utf8");
    for (const pattern of patterns)
      for (const match of text.matchAll(pattern)) {
        const files = found.get(match[1]) ?? [];
        files.push(path.relative(app, file));
        found.set(match[1], files);
      }
  }
  return found;
}

function declared() {
  const text = readFileSync(path.join(app, ".env.example"), "utf8").replace(
    /\r\n/g,
    "\n"
  );
  const lines = text.split("\n");
  return {
    text,
    lines,
    entries: lines.flatMap((line, index) => {
      const match = line.match(/^([A-Z][A-Z0-9_]*)=(.*)$/);
      return match ? [{ name: match[1], value: match[2], index }] : [];
    }),
  };
}

describe("variables lues par le code", () => {
  it("contrôle : le relevé trouve les lectures directes et indirectes", () => {
    const read = variablesReadByCode();
    expect(read.get("APP_URL")).toContain(path.join("server", "reviewMail.ts"));
    // Lue via un paramètre env (server/_core/publicConfig.ts).
    expect(read.has("MANUS_OAUTH_PORTAL_URL")).toBe(true);
    expect(read.has("DATABASE_URL")).toBe(true);
  });
});

describe(".env.example", () => {
  it("existe et n'est pas ignoré par Git", () => {
    expect(existsSync(path.join(app, ".env.example"))).toBe(true);
    const ignore = readFileSync(path.join(app, ".gitignore"), "utf8");
    expect(ignore.split(/\r?\n/)).not.toContain(".env.example");
    expect(ignore.split(/\r?\n/)).not.toContain(".env*");
  });

  it("déclare toutes les variables lues, et seulement elles", () => {
    const read = [...variablesReadByCode().keys()].sort();
    const names = declared().entries.map(entry => entry.name);
    expect(new Set(names).size).toBe(names.length);
    expect([...names].sort()).toEqual(read);
  });

  it("explique chaque variable par une ligne de commentaire", () => {
    const { lines, entries } = declared();
    for (const entry of entries)
      expect(lines[entry.index - 1], entry.name).toMatch(/^# \S/);
  });

  it("range les variables Manus après le repère, à retirer au lot suivant", () => {
    const { lines, entries } = declared();
    const marker = lines.indexOf(MANUS_MARKER);
    expect(marker).toBeGreaterThan(-1);
    for (const entry of entries) {
      const manus =
        entry.name.startsWith("MANUS_") || MANUS_UNPREFIXED.includes(entry.name);
      expect(entry.index > marker, entry.name).toBe(manus);
    }
  });

  it("n'utilise que des valeurs fictives", () => {
    const { entries } = declared();
    for (const { name, value } of entries) {
      expect(value, name).not.toMatch(/manus\.space|manuscdn|manus\.im/i);
      expect(value, name).not.toMatch(/@(gmail|googlemail)\.com/i);
    }
    const byName = Object.fromEntries(entries.map(e => [e.name, e.value]));
    expect(byName.APP_URL).toMatch(/^https:\/\/[^/]+\.invalid$/);
    expect(byName.DATABASE_URL).toMatch(/fictif/);
    // Un mot de passe d'application Google valide fait 16 caractères alphanumériques.
    expect(byName.AKW_GMAIL_APP_PASSWORD).not.toMatch(/^[a-z0-9]{16}$/i);
  });
});
