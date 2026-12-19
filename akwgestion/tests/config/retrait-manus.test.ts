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

const IMPORT = /(?:\bfrom|\bimport|\brequire|vi\.mock)\s*\(?\s*["']([^"']+)["']/g;

/** Module visé par un import, relatif à l'application et sans extension. */
function resolveSpecifier(importer: string, specifier: string): string | null {
  let target: string;
  if (specifier.startsWith("@/")) target = path.join(app, "client/src", specifier.slice(2));
  else if (specifier.startsWith("@shared/")) target = path.join(app, "shared", specifier.slice(8));
  else if (specifier.startsWith(".")) target = path.resolve(path.dirname(importer), specifier);
  else return null;
  return path
    .relative(app, target)
    .replace(/\\/g, "/")
    .replace(/\.d\.ts$|\.(ts|tsx|js|mjs)$/, "")
    .replace(/\/index$/, "");
}

/** Modules importés par chaque fichier du projet, lus une seule fois. */
let importGraph: Map<string, Set<string | null>> | undefined;
function imports(): Map<string, Set<string | null>> {
  importGraph ??= new Map(
    projectFiles().map(file => [
      file,
      new Set(
        [...readFileSync(file, "utf8").matchAll(IMPORT)].map(match =>
          resolveSpecifier(file, match[1])
        )
      ),
    ])
  );
  return importGraph;
}

/** Fichiers qui importent `module` (chemin relatif à l'application, sans extension). */
function importersOf(module: string): string[] {
  return [...imports()]
    .filter(([, targets]) => targets.has(module))
    .map(([file]) => path.relative(app, file).replace(/\\/g, "/"));
}

function expectRemoved(files: string[]) {
  for (const file of files) {
    expect(existsSync(path.join(app, file)), `${file} existe encore`).toBe(false);
    const module = file.replace(/\.d\.ts$|\.(ts|tsx)$/, "");
    expect(importersOf(module), `${file} encore importé`).toEqual([]);
  }
}

describe("contrôle du détecteur", () => {
  it("trouve un fichier conservé et ses imports", () => {
    expect(existsSync(path.join(app, "server/health.ts"))).toBe(true);
    expect(importersOf("server/health")).toContain("server/_core/index.ts");
    // Par alias : client/src/akw/layout.tsx est importé en @/akw/layout.
    expect(importersOf("client/src/akw/layout")).toContain("tests/client/logo.test.ts");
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

describe("commit 3 : configuration publique de la plateforme Manus", () => {
  it("est retirée et plus importée", () => {
    expectRemoved([
      "server/_core/publicConfig.ts",
      "client/src/platform.d.ts",
      "client/src/const.ts",
      "shared/const.ts",
      "client/src/components/Map.tsx",
      "client/src/components/DashboardLayout.tsx",
    ]);
  });

  it("ni route, ni script, ni plugin Vite /api/platform/config.js", () => {
    for (const file of ["server/_core/index.ts", "client/index.html", "vite.config.ts"])
      expect(source(file), file).not.toMatch(/platform\/config\.js|__MANUS_CONFIG__/);
  });

  it("contrôle : la page charge toujours l'application", () => {
    expect(source("client/index.html")).toContain('src="/src/main.tsx"');
  });
});

describe("commit 4 : client, build et fichiers du gabarit Manus", () => {
  it("sont retirés et plus importés", () => {
    expectRemoved([
      "client/src/components/ManusDialog.tsx",
      "client/public/__manus__/debug-collector.js",
      "client/public/manus-routes.json",
      "app.config.ts",
      "template.json",
      ".manus-starter-init.json",
    ]);
  });

  it("vite.config.ts sans collecteur Manus, sans jsx-loc, sans hôtes Manus", () => {
    const vite = source("vite.config.ts");
    expect(vite).not.toMatch(/manus|jsx-loc|jsxLoc/i);
    expect(vite).toMatch(/react\(\)/);
  });

  it("la dépendance @builder.io/vite-plugin-jsx-loc est retirée", () => {
    const pkg = JSON.parse(source("package.json"));
    expect({ ...pkg.dependencies, ...pkg.devDependencies }).not.toHaveProperty(
      "@builder.io/vite-plugin-jsx-loc"
    );
    expect(source("pnpm-lock.yaml")).not.toContain("vite-plugin-jsx-loc");
  });

  it("scripts/check-runtime.ts ne lit plus manus-routes.json", () => {
    expect(source("scripts/check-runtime.ts")).not.toMatch(/manus/i);
    expect(source("scripts/check-runtime.ts")).toMatch(/\/installation/);
  });
});

describe("commit 5 : variables d'environnement Manus", () => {
  it("server/_core/env.ts est retiré et plus importé", () => {
    expectRemoved(["server/_core/env.ts"]);
  });

  it(".env.example ne déclare plus de variable Manus", () => {
    const example = source(".env.example");
    expect(example).not.toMatch(/^(MANUS_[A-Z_]*|OWNER_OPEN_ID)=/m);
    expect(example).not.toMatch(/manus/i);
    expect(example).toMatch(/^DATABASE_URL=/m);
  });
});

describe("commit 6 : code mort du gabarit", () => {
  // Fichiers qu'aucun import n'atteignait depuis server/_core/index.ts ni
  // client/src/main.tsx (ni depuis scripts/ et la configuration).
  const DEAD = [
      "client/src/_core/hooks/useAuth.ts",
      "client/src/components/AIChatBox.tsx",
      "client/src/components/DashboardLayoutSkeleton.tsx",
      "client/src/components/ui/accordion.tsx",
      "client/src/components/ui/alert-dialog.tsx",
      "client/src/components/ui/alert.tsx",
      "client/src/components/ui/aspect-ratio.tsx",
      "client/src/components/ui/avatar.tsx",
      "client/src/components/ui/badge.tsx",
      "client/src/components/ui/breadcrumb.tsx",
      "client/src/components/ui/button-group.tsx",
      "client/src/components/ui/calendar.tsx",
      "client/src/components/ui/carousel.tsx",
      "client/src/components/ui/chart.tsx",
      "client/src/components/ui/checkbox.tsx",
      "client/src/components/ui/collapsible.tsx",
      "client/src/components/ui/command.tsx",
      "client/src/components/ui/context-menu.tsx",
      "client/src/components/ui/drawer.tsx",
      "client/src/components/ui/dropdown-menu.tsx",
      "client/src/components/ui/empty.tsx",
      "client/src/components/ui/field.tsx",
      "client/src/components/ui/form.tsx",
      "client/src/components/ui/hover-card.tsx",
      "client/src/components/ui/input-group.tsx",
      "client/src/components/ui/input-otp.tsx",
      "client/src/components/ui/item.tsx",
      "client/src/components/ui/kbd.tsx",
      "client/src/components/ui/menubar.tsx",
      "client/src/components/ui/navigation-menu.tsx",
      "client/src/components/ui/pagination.tsx",
      "client/src/components/ui/popover.tsx",
      "client/src/components/ui/progress.tsx",
      "client/src/components/ui/radio-group.tsx",
      "client/src/components/ui/resizable.tsx",
      "client/src/components/ui/scroll-area.tsx",
      "client/src/components/ui/select.tsx",
      "client/src/components/ui/separator.tsx",
      "client/src/components/ui/sheet.tsx",
      "client/src/components/ui/sidebar.tsx",
      "client/src/components/ui/skeleton.tsx",
      "client/src/components/ui/slider.tsx",
      "client/src/components/ui/spinner.tsx",
      "client/src/components/ui/switch.tsx",
      "client/src/components/ui/table.tsx",
      "client/src/components/ui/toggle-group.tsx",
      "client/src/components/ui/toggle.tsx",
      "client/src/components/ui/tooltip.tsx",
      "client/src/contexts/ThemeContext.tsx",
      "client/src/hooks/useMobile.tsx",
      "client/src/pages/ComponentShowcase.tsx",
      "client/src/pages/Home.tsx",
      "server/_core/types/cookie.d.ts",
      "shared/_core/errors.ts",
      "shared/types.ts",
  ];

  it("est retiré (55 fichiers) et plus importé", () => {
    expect(DEAD).toHaveLength(55);
    expectRemoved(DEAD);
  });

  it("tout fichier de code restant est atteint depuis les points d'entrée", async () => {
    const reached = await reachedFrom(["server/_core/index.ts", "client/src/main.tsx"]);
    // Contrôle positif : des fichiers réellement utilisés sont trouvés.
    expect(reached).toContain("server/accounts.ts");
    expect(reached).toContain("client/src/akw/layout.tsx");
    expect(reached).toContain("client/src/components/ui/button.tsx");
    const unreached = codeFiles().filter(file => !reached.includes(file));
    expect(unreached).toEqual([]);
  }, 60_000);
});

/** Fichiers de code de client/src, server et shared, hors tests et déclarations. */
function codeFiles(): string[] {
  return projectFiles()
    .map(file => path.relative(app, file).replace(/\\/g, "/"))
    .filter(file => /^(client\/src|server|shared)\//.test(file))
    .filter(file => /\.(ts|tsx|js|mjs)$/.test(file))
    .filter(file => !/\.(test|spec)\.(ts|tsx)$/.test(file));
}

/** Fichiers du projet atteints par les imports depuis `entries` (esbuild). */
async function reachedFrom(entries: string[]): Promise<string[]> {
  const { build } = await import("esbuild");
  const result = await build({
    absWorkingDir: app,
    entryPoints: entries,
    bundle: true,
    write: false,
    metafile: true,
    outdir: "out",
    platform: "neutral",
    format: "esm",
    jsx: "automatic",
    packages: "external",
    logLevel: "silent",
    alias: { "@": "./client/src", "@shared": "./shared" },
    loader: { ".css": "empty", ".png": "empty", ".svg": "empty", ".webp": "empty" },
    resolveExtensions: [".tsx", ".ts", ".jsx", ".js", ".mjs", ".json"],
  });
  return Object.keys(result.metafile!.inputs)
    .filter(file => !file.includes("node_modules"))
    .map(file => file.replace(/\\/g, "/"));
}
