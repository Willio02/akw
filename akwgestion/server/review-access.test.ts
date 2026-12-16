import { describe, it, expect } from "vitest";
import type { TrpcContext } from "./_core/context";
import { businessRouter } from "./business";
import { validateRecordData } from "./recordValidation";
import type { AccountView, AkwRole } from "../shared/akw";
const id = "00000000-0000-4000-8000-000000000001";
const member = (role: AkwRole): AccountView => ({
  id: 2,
  name: "Contrôle",
  email: "check@example.invalid",
  role,
  active: true,
  mustChangePassword: false,
});
const context = (account: AccountView | null) => ({ account }) as TrpcContext;

describe("Procédures réelles de confirmation — contrôles avant accès à la base", () => {
  it("refuse aux autres rôles toute confirmation ou tout refus de document", async () => {
    for (const role of ["operations", "finance", "lecture"] as const) {
      const caller = businessRouter.createCaller(context(member(role)));
      for (const decision of ["approved", "rejected"] as const)
        await expect(
          caller.reviewDecide({ id, version: 1, decision, reason: "Contrôle" })
        ).rejects.toMatchObject({ code: "FORBIDDEN" });
    }
  });
  it("refuse les visiteurs sans session avant toute lecture de soumission", async () => {
    const caller = businessRouter.createCaller(context(null));
    await expect(caller.reviewSubmit({ id, version: 1 })).rejects.toMatchObject(
      { code: "UNAUTHORIZED" }
    );
    await expect(
      caller.reviewDecide({ id, version: 1, decision: "approved" })
    ).rejects.toMatchObject({ code: "UNAUTHORIZED" });
  });
  it("refuse un compte principal suspendu ou devant changer son mot de passe", async () => {
    for (const account of [
      { ...member("principal"), active: false },
      { ...member("principal"), mustChangePassword: true },
    ])
      await expect(
        businessRouter
          .createCaller(context(account))
          .reviewDecide({ id, version: 1, decision: "approved" })
      ).rejects.toMatchObject({ code: "FORBIDDEN" });
  });
  it("empêche de forger une validation par le formulaire de sauvegarde", () => {
    const fields = {
      party: "Client",
      date: "2026-12-14",
      deadline: "2026-12-30",
      type: "Facture",
      amountHT: 1,
      vatRate: 0,
    };
    for (const key of [
      "_reviewState",
      "_reviewDigest",
      "_reviewBy",
      "_reviewDate",
    ])
      expect(() =>
        validateRecordData("factureClient", { ...fields, [key]: "approved" })
      ).toThrow("Champ non autorisé");
  });
});
