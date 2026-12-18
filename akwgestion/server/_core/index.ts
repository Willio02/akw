import "dotenv/config";
import express from "express";
import { createServer } from "http";
import { createExpressMiddleware } from "@trpc/server/adapters/express";
import { publicPlatformScript } from "./publicConfig";
import { initializePrincipal } from "../accounts";
import { registerHealth } from "../health";
import { configureTrustProxy, trustProxyHops } from "../proxy";
import { appRouter } from "../routers";
import { createContext } from "./context";
import { serveStatic, setupVite } from "./vite";

async function startServer() {
  // Lu en premier : une valeur invalide arrête le démarrage.
  const proxyHops = trustProxyHops(process.env.TRUST_PROXY_HOPS);
  const app = express();
  configureTrustProxy(app, proxyHops);
  const server = createServer(app);

  // AKW ne s'affiche dans aucune iframe, y compris l'aperçu Manus, qui ne
  // fonctionne donc plus : X-Frame-Options et frame-ancestors l'interdisent.
  // HSTS seulement en production, servie en HTTPS. Une politique CSP complète
  // reste à écrire.
  app.disable("x-powered-by");
  const production = process.env.NODE_ENV === "production";
  app.use((_req, res, next) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
    res.setHeader("X-Frame-Options", "DENY");
    res.setHeader("Content-Security-Policy", "frame-ancestors 'none'");
    if (production)
      res.setHeader("Strict-Transport-Security", "max-age=31536000");
    if (_req.path.startsWith("/api/"))
      res.setHeader("Cache-Control", "no-store");
    next();
  });
  app.use(express.json({ limit: "3mb" }));
  app.use(express.urlencoded({ limit: "3mb", extended: true }));

  registerHealth(app);
  app.get("/api/platform/config.js", (_req, res) => {
    res
      .set("Cache-Control", "no-store")
      .type("application/javascript")
      .send(publicPlatformScript());
  });

  // Migrations are run by the parent deployment before the server starts.
  // This call only performs the guarded, one-time principal initialization.
  const initialization = await initializePrincipal();
  if (!initialization.ready) {
    console.warn(
      "[AKW] Installation non prête : initialisation du compte principal en attente."
    );
  }

  app.use(
    "/api/trpc",
    createExpressMiddleware({
      router: appRouter,
      createContext,
    })
  );

  if (process.env.NODE_ENV === "development") {
    await setupVite(app, server);
  } else {
    serveStatic(app);
  }

  const port = Number(process.env.PORT || "3000");
  if (!Number.isInteger(port) || port < 1 || port > 65535)
    throw new Error("Invalid PORT");
  server.on("error", error => {
    console.error("Server failed:", error.message);
    process.exit(1);
  });
  server.listen(port, "0.0.0.0", () =>
    console.log(`Server listening on port ${port}`)
  );
}

startServer().catch(error => {
  console.error("Server startup failed:", error);
  process.exit(1);
});
