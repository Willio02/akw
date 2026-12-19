// /api/health : 200 si la base répond à une requête minimale, 503 sinon, en
// moins de 3 s même si la base ne répond pas du tout. Aucun détail d'erreur,
// d'hôte ou de version dans la réponse.
import express from "express";
import type { AddressInfo } from "node:net";
import net from "node:net";
import type { Server } from "node:http";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

type HealthModule = typeof import("./health");

const cleanups: Array<() => void | Promise<void>> = [];
afterEach(async () => {
  vi.unstubAllEnvs();
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

async function serve(
  register: HealthModule["registerHealth"],
  options?: Parameters<HealthModule["registerHealth"]>[1]
) {
  const app = express();
  register(app, options);
  const server: Server = await new Promise(resolve => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
  });
  cleanups.push(
    () => new Promise<void>(resolve => server.close(() => resolve()))
  );
  const { port } = server.address() as AddressInfo;
  return `http://127.0.0.1:${port}/api/health`;
}

async function call(url: string) {
  const started = Date.now();
  const response = await fetch(url);
  const text = await response.text();
  return { status: response.status, text, elapsed: Date.now() - started };
}

/** Module neuf, pour que getDb relise DATABASE_URL. */
async function freshHealth(databaseUrl: string): Promise<HealthModule> {
  vi.stubEnv("DATABASE_URL", databaseUrl);
  vi.resetModules();
  return import("./health");
}

/** Serveur TCP qui accepte les connexions et ne répond jamais. */
async function silentServer() {
  const sockets = new Set<net.Socket>();
  const server = net.createServer(socket => sockets.add(socket));
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  cleanups.push(
    () =>
      new Promise<void>(resolve => {
        for (const socket of sockets) socket.destroy();
        server.close(() => resolve());
      })
  );
  return (server.address() as AddressInfo).port;
}

/** Port local libre et fermé : toute connexion est refusée. */
async function closedPort() {
  const server = net.createServer();
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  await new Promise<void>(resolve => server.close(() => resolve()));
  return port;
}

const SECRET_DETAILS = [
  "ECONNREFUSED",
  "db-prod.example",
  "3306",
  "8.4",
  "akw_user",
];

describe("/api/health, sonde injectée", () => {
  // Le module (et mysql2) est chargé avant les tests : son import ne compte
  // pas dans le délai du premier test.
  let preloaded: HealthModule;
  beforeAll(async () => {
    preloaded = await import("./health");
  });

  it("base correcte : 200", async () => {
    const { registerHealth } = preloaded;
    const result = await call(
      await serve(registerHealth, { probe: async () => [{ 1: 1 }] })
    );
    expect(result.status).toBe(200);
    expect(JSON.parse(result.text)).toEqual({ status: "ok" });
  });

  it("erreur de la base : 503, sans aucun détail", async () => {
    const { registerHealth } = await import("./health");
    const result = await call(
      await serve(registerHealth, {
        probe: async () => {
          throw new Error(
            "connect ECONNREFUSED db-prod.example:3306 (MySQL 8.4, akw_user)"
          );
        },
      })
    );
    expect(result.status).toBe(503);
    expect(JSON.parse(result.text)).toEqual({ status: "indisponible" });
    for (const detail of SECRET_DETAILS) expect(result.text).not.toContain(detail);
  });

  it("absence de réponse : 503 en moins de 3 s", async () => {
    const { registerHealth } = await import("./health");
    const result = await call(
      await serve(registerHealth, { probe: () => new Promise(() => {}) })
    );
    expect(result.status).toBe(503);
    expect(JSON.parse(result.text)).toEqual({ status: "indisponible" });
    expect(result.elapsed).toBeLessThan(3000);
  });
});

describe("/api/health, vraie sonde (pilote mysql2)", () => {
  it("aucune base configurée : 503", async () => {
    const { registerHealth } = await freshHealth("");
    const result = await call(await serve(registerHealth));
    expect(result.status).toBe(503);
  });

  it("connexion refusée : 503, sans aucun détail", async () => {
    const port = await closedPort();
    const { registerHealth } = await freshHealth(
      `mysql://akw_user:x@127.0.0.1:${port}/akw`
    );
    const result = await call(await serve(registerHealth));
    expect(result.status).toBe(503);
    expect(result.text).not.toContain(String(port));
    expect(result.text).not.toContain("akw_user");
  });

  it("base muette (TCP accepté, aucune réponse) : 503 en moins de 3 s", async () => {
    const port = await silentServer();
    const { registerHealth } = await freshHealth(
      `mysql://akw_user:x@127.0.0.1:${port}/akw`
    );
    const result = await call(await serve(registerHealth));
    expect(result.status).toBe(503);
    expect(result.elapsed).toBeLessThan(3000);
  });
});
