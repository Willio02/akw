import type { Express } from "express";
import { sql } from "drizzle-orm";
import { getDb } from "./db";

/**
 * Délai laissé à la base. Il reste sous les 3 s promises par /api/health,
 * avec une marge pour le reste de la requête.
 */
export const HEALTH_DB_TIMEOUT_MS = 2500;

type HealthOptions = {
  /** Requête minimale ; rejette ou ne répond pas si la base est indisponible. */
  probe?: () => Promise<unknown>;
  timeoutMs?: number;
};

async function selectOne() {
  const db = await getDb();
  if (!db) throw new Error("base non configurée");
  return db.execute(sql`SELECT 1`);
}

/** Vrai si la sonde aboutit avant le délai ; ne rejette jamais. */
async function databaseResponds(
  probe: () => Promise<unknown>,
  timeoutMs: number
) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<false>(resolve => {
    timer = setTimeout(() => resolve(false), timeoutMs);
  });
  try {
    return await Promise.race([
      probe().then(
        () => true,
        () => false
      ),
      timeout,
    ]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * /api/health : 200 si la base répond à `SELECT 1`, 503 sinon. La réponse ne
 * porte aucun détail (erreur, hôte, version), ni ne le journalise.
 */
export function registerHealth(app: Express, options: HealthOptions = {}) {
  const probe = options.probe ?? selectOne;
  const timeoutMs = options.timeoutMs ?? HEALTH_DB_TIMEOUT_MS;
  app.get("/api/health", async (_req, res) => {
    const ok = await databaseResponds(probe, timeoutMs);
    res
      .status(ok ? 200 : 503)
      .set("Cache-Control", "no-store")
      .json({ status: ok ? "ok" : "indisponible" });
  });
}
