// /api/health sur une vraie base MySQL (CI, base neuve) : la sonde par défaut
// répond 200. Lecture seule : SELECT 1, aucune donnée écrite.
import express from "express";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { registerHealth } from "./health";

const ACTIVE = process.env.MANUS_WEBDEV_TEST_ACTIVE === "1";
const suite = ACTIVE ? describe : describe.skip;

suite("/api/health sur MySQL", () => {
  let server: Server;
  let url: string;

  beforeAll(async () => {
    const app = express();
    registerHealth(app);
    server = await new Promise(resolve => {
      const s = app.listen(0, "127.0.0.1", () => resolve(s));
    });
    url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/health`;
  });

  afterAll(() => new Promise<void>(resolve => server.close(() => resolve())));

  it("base correcte : 200 et aucun détail", async () => {
    const response = await fetch(url);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ status: "ok" });
  });
});
