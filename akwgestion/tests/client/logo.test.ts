// Logo de l'application : /akw-logo.png, servi depuis client/public, au lieu
// du chemin /manus-storage/ qui n'existe que chez Manus.
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Mark } from "@/akw/layout";

const app = path.resolve(import.meta.dirname, "../..");

describe("logo", () => {
  it("la marque affiche /akw-logo.png", () => {
    const html = renderToStaticMarkup(createElement(Mark));
    expect(html).toContain('src="/akw-logo.png"');
    expect(html).not.toContain("manus");
  });

  it("le fichier est servi depuis client/public et c'est un PNG", () => {
    const file = path.join(app, "client/public/akw-logo.png");
    expect(existsSync(file)).toBe(true);
    const signature = readFileSync(file).subarray(0, 8);
    expect([...signature]).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  });
});

describe("app.config.ts", () => {
  /** Tous les fichiers de code de l'application, hors dépendances et builds. */
  function sources(dir: string): string[] {
    return readdirSync(dir).flatMap(name => {
      const full = path.join(dir, name);
      if (["node_modules", "dist", ".git"].includes(name)) return [];
      if (statSync(full).isDirectory()) return sources(full);
      return /\.(ts|tsx|js|mjs|cjs|json|html)$/.test(name) &&
        full !== path.join(app, "app.config.ts") &&
        !full.endsWith(".test.ts")
        ? [full]
        : [];
    });
  }

  it("n'est lu par aucun fichier de l'application (constat, non supprimé)", () => {
    expect(existsSync(path.join(app, "app.config.ts"))).toBe(true);
    const readers = sources(app).filter(file =>
      /app\.config|logoUrl/.test(readFileSync(file, "utf8"))
    );
    expect(readers).toEqual([]);
  });
});
