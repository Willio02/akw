import { describe, it, expect } from "vitest";
import { createHash } from "node:crypto";
import {
  assertActivationAllowed,
  ACTIVATION_TTL_MS,
  type ActivationSlot,
} from "./activation";
const token = "T".repeat(43);
const now = new Date("2026-10-27T21:00:00Z");
const slot = (): ActivationSlot => ({
  principalId: null,
  activationTokenHash: createHash("sha256").update(token).digest("hex"),
  activationExpiresAt: new Date(now.getTime() + ACTIVATION_TTL_MS),
  activationUsedAt: null,
});
describe("Invitation initiale autorisée et à usage unique", () => {
  it("n’accepte que le jeton correspondant au condensat autorisé", () => {
    expect(() =>
      assertActivationAllowed(slot(), false, token, now)
    ).not.toThrow();
    expect(() =>
      assertActivationAllowed(slot(), false, "U".repeat(43), now)
    ).toThrow("Invitation");
  });
  it("refuse une invitation non préparée ou un format incorrect", () => {
    expect(() =>
      assertActivationAllowed(undefined, false, token, now)
    ).toThrow();
    expect(() =>
      assertActivationAllowed(
        { ...slot(), activationTokenHash: null },
        false,
        token,
        now
      )
    ).toThrow();
    expect(() =>
      assertActivationAllowed(slot(), false, "court", now)
    ).toThrow();
  });
  it("refuse dès l’échéance et après l’échéance", () => {
    expect(() =>
      assertActivationAllowed(
        { ...slot(), activationExpiresAt: now },
        false,
        token,
        now
      )
    ).toThrow();
    expect(() =>
      assertActivationAllowed(
        { ...slot(), activationExpiresAt: new Date(now.getTime() - 1) },
        false,
        token,
        now
      )
    ).toThrow();
  });
  it("refuse un principal existant même si l’invitation n’a pas encore expiré", () => {
    expect(() => assertActivationAllowed(slot(), true, token, now)).toThrow();
    expect(() =>
      assertActivationAllowed({ ...slot(), principalId: 1 }, false, token, now)
    ).toThrow();
  });
  it("refuse une invitation déjà consommée et les condensats corrompus", () => {
    expect(() =>
      assertActivationAllowed(
        { ...slot(), activationUsedAt: now },
        false,
        token,
        now
      )
    ).toThrow();
    expect(() =>
      assertActivationAllowed(
        { ...slot(), activationTokenHash: "broken" },
        false,
        token,
        now
      )
    ).toThrow();
  });
});
