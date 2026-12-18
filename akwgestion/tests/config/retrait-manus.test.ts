// Lot 2.C : retrait de Manus. Chaque commit retire des fichiers ; ce test
// vérifie qu'ils ont disparu et que plus aucun fichier n'y fait référence.
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const app = path.resolve(import.meta.dirname, "../..");

/** Fichiers texte de l'application, hors dépendances, builds et ce test. */
function projectFiles(): string[] {
  const skip = new Set(["node_modules", "dist", ".git"]);
  const walk = (dir: string): string[] =>
    readdirSync(dir).flatMap(name => {
      if (skip.has(name)) return [];
      const full = path.join(dir, name);
      if (statSync(full).isDirectory()) return walk(full);
      return /\.(ts|tsx|js|mjs|cjs|json|html)$/.test(name) &&
        full !== path.join(import.meta.dirname, "retrait-manus.test.ts")
        ? [full]
        : [];
    });
  return walk(app);
}

/** Fichiers qui importent un module dont le chemin finit par `name`. */
function importersOf(name: string): string[] {
  const pattern = new RegExp(
    `(?:from|import)\\s*\\(?\\s*["'][^"']*/${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}["']`
  );
  return projectFiles()
    .filter(file => pattern.test(readFileSync(file, "utf8")))
    .map(file => path.relative(app, file).replace(/\\/g, "/"));
}

function expectRemoved(files: string[]) {
  for (const file of files) {
    expect(existsSync(path.join(app, file)), `${file} existe encore`).toBe(false);
    const module = file.replace(/\.(ts|tsx)$/, "").split("/").slice(-2).join("/");
    expect(importersOf(module), `${file} encore importé`).toEqual([]);
  }
}

describe("contrôle du détecteur", () => {
  it("trouve un fichier conservé et ses imports", () => {
    expect(existsSync(path.join(app, "server/health.ts"))).toBe(true);
    expect(importersOf("health")).toContain("server/_core/index.ts");
  });
});

describe("commit 1 : modules serveur Manus inutilisés", () => {
  it("sont retirés et plus importés", () => {
    expectRemoved([
      "server/_core/dataApi.ts",
      "server/_core/heartbeat.ts",
      "server/_core/imageGeneration.ts",
      "server/_core/llm.ts",
      "server/_core/map.ts",
      "server/_core/notification.ts",
      "server/_core/voiceTranscription.ts",
      "server/storage.ts",
      "server/_core/storageProxy.ts",
      "server/_core/systemRouter.ts",
      "server/platform.test.ts",
    ]);
  });
});

function source(file: string) {
  return readFileSync(path.join(app, file), "utf8");
}

describe("commit 2 : OAuth et SDK Manus", () => {
  it("sont retirés et plus importés", () => {
    expectRemoved([
      "server/_core/sdk.ts",
      "server/_core/oauth.ts",
      "server/_core/cookies.ts",
      "server/_core/types/manusTypes.ts",
    ]);
  });

  it("protectedProcedure, adminProcedure, le champ user et les fonctions users ont disparu", () => {
    const trpc = source("server/_core/trpc.ts");
    expect(trpc).not.toMatch(/protectedProcedure|adminProcedure|ctx\.user/);
    expect(trpc).toMatch(/export const publicProcedure/);
    expect(source("server/_core/context.ts")).not.toMatch(/\buser\s*:/);
    const db = source("server/db.ts");
    expect(db).not.toMatch(/upsertUser|getUserByOpenId|ownerOpenId/);
    expect(db).toMatch(/export async function getDb/);
  });

  it("contrôle : la table users et son schéma restent, sans migration", () => {
    expect(source("drizzle/schema.ts")).toMatch(/export const users = mysqlTable\(\s*"users"/);
  });
});
