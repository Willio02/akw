import type { Express, Request } from "express";

/**
 * TRUST_PROXY_HOPS : nombre de proxys placés devant l'application.
 * Absente ou vide : 0. Toute autre valeur qu'un entier positif ou nul est
 * refusée, et le serveur ne démarre pas.
 */
export function trustProxyHops(raw: string | undefined): number {
  const value = (raw ?? "").trim();
  if (value === "") return 0;
  if (!/^(0|[1-9][0-9]*)$/.test(value) || !Number.isSafeInteger(Number(value)))
    throw new Error(
      `TRUST_PROXY_HOPS doit être un nombre entier positif ou nul (nombre de proxys devant l'application, 0 par défaut) ; reçu : ${JSON.stringify(value.slice(0, 40))}.`
    );
  return Number(value);
}

/**
 * Réglage numérique « trust proxy » d'Express : req.ip est alors l'adresse
 * placée par le N-ième proxy, en partant de l'application. Jamais de plage
 * d'adresses. À 0, x-forwarded-for est ignoré.
 */
export function configureTrustProxy(app: Express, hops: number) {
  app.set("trust proxy", hops > 0 ? hops : false);
}

/** Adresse du visiteur pour la limitation des connexions. */
export function visitorAddress(req: Request): string {
  const hops = req.app?.get?.("trust proxy");
  if (typeof hops === "number" && hops > 0 && req.ip) return req.ip;
  // Sans proxy déclaré, seule l'adresse de la connexion fait foi :
  // x-forwarded-for est fourni par le navigateur.
  const socketAddress = req.socket?.remoteAddress;
  if (socketAddress) return socketAddress;
  const connectionAddress = req.connection?.remoteAddress;
  return connectionAddress || "unknown";
}
