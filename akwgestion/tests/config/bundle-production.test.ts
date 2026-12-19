import { readFileSync } from "node:fs";
import { builtinModules, createRequire } from "node:module";
import path from "node:path";
import { describe, expect, it } from "vitest";

// Lot 2.D, commit 2 : le serveur de production (dist/index.js) ne doit
// charger au démarrage aucune dépendance de développement. Vite et ses
// plugins ne servent qu'en développement : ils sont chargés à la demande
// par setupVite. Une installation "pnpm install --prod" suffit alors.

const root = path.resolve(import.meta.dirname, "../..");
const pkg = JSON.parse(readFileSync(path.join(root, "package.json"), "utf8"));
const esbuild = createRequire(path.join(root, "package.json"))(
  "esbuild"
) as typeof import("esbuild");

const builtins = new Set([
  ...builtinModules,
  ...builtinModules.map(m => `node:${m}`),
]);

function packageName(specifier: string) {
  const parts = specifier.split("/");
  return specifier.startsWith("@") ? parts.slice(0, 2).join("/") : parts[0];
}

// Mêmes options que l'étape serveur de "pnpm build".
async function staticImportsOf(entry: string) {
  const result = await esbuild.build({
    absWorkingDir: root,
    entryPoints: [entry],
    platform: "node",
    packages: "external",
    bundle: true,
    format: "esm",
    write: false,
    outdir: "dist",
    metafile: true,
    logLevel: "silent",
  });
  const output = Object.values(result.metafile.outputs)[0];
  return {
    static: output.imports
      .filter(i => i.external && i.kind === "import-statement")
      .map(i => i.path),
    dynamic: output.imports
      .filter(i => i.external && i.kind === "dynamic-import")
      .map(i => i.path),
  };
}

describe("serveur de production sans dépendance de développement (lot 2.D)", () => {
  it("le build serveur reste un bundle esbuild de server/_core/index.ts", () => {
    expect(pkg.scripts.build).toContain(
      "esbuild server/_core/index.ts --platform=node --packages=external --bundle --format=esm --outdir=dist"
    );
  });

  it("contrôle : la mesure voit les imports statiques du serveur", async () => {
    const imports = await staticImportsOf("server/_core/index.ts");
    expect(imports.static).toEqual(
      expect.arrayContaining(["express", "@trpc/server"])
    );
  });

  it("n'importe au démarrage que des dépendances de production", async () => {
    const imports = await staticImportsOf("server/_core/index.ts");
    const deps = new Set(Object.keys(pkg.dependencies));
    const notProduction = imports.static
      .filter(s => !builtins.has(s))
      .map(packageName)
      .filter(name => !deps.has(name));
    expect(notProduction).toEqual([]);
    expect(imports.static).not.toEqual(
      expect.arrayContaining(["vite"])
    );
  });

  it("charge vite à la demande, et la configuration par son chemin", async () => {
    const imports = await staticImportsOf("server/_core/index.ts");
    expect(imports.dynamic).toContain("vite");
    const source = readFileSync(
      path.join(root, "server/_core/vite.ts"),
      "utf8"
    );
    expect(source).not.toMatch(/from\s+["'][^"']*vite\.config/);
    expect(source).toMatch(/configFile:\s*path\.resolve\([^)]*"vite\.config\.ts"\)/);
  });
});
