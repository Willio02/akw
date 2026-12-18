// TRUST_PROXY_HOPS : nombre entier de proxys devant l'application, 0 par
// défaut. Une valeur invalide empêche le serveur de démarrer, avec un message
// clair. Vrai serveur, sans base.
import { describe, expect, it } from "vitest";
import { startRealServer } from "../tests/support/real-server";

const NO_DB = { DATABASE_URL: "", MANUS_WEBDEV_TEST_ACTIVE: undefined };

describe("TRUST_PROXY_HOPS au démarrage", () => {
  it.each(["abc", "-1", "1.5", "1e2", "0x2", "2 proxys"])(
    "refuse de démarrer avec %j",
    async value => {
      const result = await startRealServer({ ...NO_DB, TRUST_PROXY_HOPS: value });
      if (result.kind === "listening") await result.stop();
      expect(result.kind, "le serveur a démarré").toBe("exited");
      if (result.kind !== "exited") return;
      expect(result.code).toBe(1);
      expect(result.output).toContain("TRUST_PROXY_HOPS");
      expect(result.output).toContain("nombre entier");
    },
    30_000
  );

  it.each([
    ["absente", undefined],
    ["0", "0"],
    ["1", "1"],
  ])("contrôle : démarre avec une valeur %s", async (_label, value) => {
    const result = await startRealServer({ ...NO_DB, TRUST_PROXY_HOPS: value });
    expect(result.kind, result.kind === "exited" ? result.output : "").toBe(
      "listening"
    );
    if (result.kind === "listening") await result.stop();
  }, 30_000);
});
