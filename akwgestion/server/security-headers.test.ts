// En-têtes de sécurité du vrai serveur : pas d'affichage en iframe, pas de
// X-Powered-By, HSTS en production seulement. Sans base.
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startRealServer } from "../tests/support/real-server";

// Lancé depuis les sources, le serveur sert server/_core/public, qui n'existe
// pas sans build : on y pose une page minimale le temps du test, seulement si
// le dossier est absent, et on la retire ensuite.
const PUBLIC_DIR = path.join(import.meta.dirname, "_core", "public");
let createdPublicDir = false;

type Running = { url: string; stop: () => Promise<void> };
const NO_DB = { DATABASE_URL: "", MANUS_WEBDEV_TEST_ACTIVE: undefined };
// Une route d'API, une page servie par le serveur statique.
const PATHS = ["/api/health", "/", "/affaires/x"];

async function start(nodeEnv: string): Promise<Running> {
  const result = await startRealServer({ ...NO_DB, NODE_ENV: nodeEnv });
  if (result.kind !== "listening")
    throw new Error(`serveur non démarré :\n${result.output}`);
  return result;
}

async function headersOf(server: Running, path: string) {
  const response = await fetch(`${server.url}${path}`);
  await response.arrayBuffer();
  return response.headers;
}

describe("en-têtes de sécurité", () => {
  let production: Running;
  let other: Running;

  beforeAll(async () => {
    if (!existsSync(PUBLIC_DIR)) {
      mkdirSync(PUBLIC_DIR);
      createdPublicDir = true;
      writeFileSync(
        path.join(PUBLIC_DIR, "index.html"),
        "<!doctype html><title>AKW</title>"
      );
    }
    [production, other] = await Promise.all([start("production"), start("test")]);
  }, 60_000);

  afterAll(async () => {
    await Promise.all([production?.stop(), other?.stop()]);
    if (createdPublicDir) rmSync(PUBLIC_DIR, { recursive: true, force: true });
  });

  it("contrôle : les pages sont de vraies pages, pas une erreur", async () => {
    for (const page of ["/", "/affaires/x"]) {
      const response = await fetch(`${production.url}${page}`);
      expect(response.status, page).toBe(200);
      expect(await response.text()).toContain("<title>AKW</title>");
    }
  });

  it.each(PATHS)("%s : interdit l'affichage dans une iframe", async path => {
    const headers = await headersOf(production, path);
    expect(headers.get("x-frame-options")).toBe("DENY");
    expect(headers.get("content-security-policy")).toContain(
      "frame-ancestors 'none'"
    );
  });

  it.each(PATHS)("%s : pas d'en-tête X-Powered-By", async path => {
    expect((await headersOf(production, path)).has("x-powered-by")).toBe(false);
  });

  it.each(PATHS)("%s : Strict-Transport-Security en production", async path => {
    expect((await headersOf(production, path)).get("strict-transport-security")).toMatch(
      /^max-age=\d{7,}/
    );
  });

  it("hors production : pas de Strict-Transport-Security, iframe toujours interdite", async () => {
    const headers = await headersOf(other, "/api/health");
    expect(headers.has("strict-transport-security")).toBe(false);
    expect(headers.get("x-frame-options")).toBe("DENY");
  });

  it("contrôle : les en-têtes existants restent en place", async () => {
    const headers = await headersOf(production, "/api/health");
    expect(headers.get("x-content-type-options")).toBe("nosniff");
    expect(headers.get("referrer-policy")).toBe("strict-origin-when-cross-origin");
    expect(headers.get("cache-control")).toBe("no-store");
  });
});
