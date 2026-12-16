import { describe, it, expect } from "vitest";
import {
  authenticateContext,
  requireAccount,
  CSRF_COOKIE_NAME,
} from "./accounts";
import { appRouter } from "./routers";
import type { AccountView } from "../shared/akw";
import type { TrpcContext } from "./_core/context";
const member = (role: AccountView["role"]): AccountView => ({
  id: 1,
  name: "Test unitaire",
  email: "unit@example.invalid",
  role,
  active: true,
  mustChangePassword: false,
});
const context = (account: AccountView | null): TrpcContext => ({
  user: null,
  account,
  csrf: "test-unitaire",
  authSession: null,
  req: { method: "GET", headers: {} } as TrpcContext["req"],
  res: {} as TrpcContext["res"],
});
describe("AKW barrières de sécurité sans base réelle", () => {
  it("autorise la lecture seule de tous les domaines, jamais les modifications ni l’équipe", () => {
    const a = member("lecture");
    expect(requireAccount(a, "operations", false)).toBe(a);
    expect(requireAccount(a, "finance", false)).toBe(a);
    expect(() => requireAccount(a, "team", false)).toThrow();
    expect(() => requireAccount(a, "finance", true)).toThrow();
  });
  it("refuse les mutations sans CSRF et les tokens non concordants", async () => {
    const req = {
      method: "POST",
      headers: {},
      socket: { remoteAddress: "127.0.0.1" },
    } as never;
    await expect(
      authenticateContext(req, { cookie() {} } as never)
    ).rejects.toThrow("Requête refusée");
    await expect(
      authenticateContext(
        {
          method: "POST",
          headers: {
            cookie: `${CSRF_COOKIE_NAME}=unitaire-a`,
            "x-akw-csrf": "unitaire-b",
          },
        } as never,
        { cookie() {} } as never
      )
    ).rejects.toThrow("Requête refusée");
  });
  it("refuse les requêtes métier anonymes avant accès aux données", async () => {
    const caller = appRouter.createCaller(context(null));
    await expect(caller.business.dashboard()).rejects.toThrow(
      "Authentification"
    );
    await expect(caller.business.list({ kind: "affaire" })).rejects.toThrow(
      "Authentification"
    );
  });
  it("refuse les mutations financières du rôle Opérations et l’administration par Finance", async () => {
    const operations = appRouter.createCaller(context(member("operations")));
    await expect(
      operations.business.save({
        kind: "factureClient",
        reference: "UNIT",
        affairId: "00000000-0000-4000-8000-000000000001",
        data: {},
      })
    ).rejects.toThrow("modification");
    const finance = appRouter.createCaller(context(member("finance")));
    await expect(finance.auth.teamList()).rejects.toThrow("principal");
  });
});
