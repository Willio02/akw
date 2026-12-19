// @vitest-environment jsdom
//
// Lot 3.1 : la page /installation prépare elle-même l'invitation du principal.
// Le vrai composant ActivationPage est monté dans jsdom ; seule l'API tRPC est
// remplacée par une doublure qui enregistre l'appel d'activation et permet de
// simuler la réponse du serveur.
//
// Règles vérifiées :
// - bouton « Préparer l'invitation » ; jeton de 32 octets (base64url, 43
//   caractères) et condensat SHA-256 calculés dans le navigateur ;
// - affichage du condensat et de la commande, chacun avec « Copier » ; texte
//   sélectionnable si la copie échoue ; consigne (pas de rechargement,
//   30 minutes) ; formulaire d'identifiants ;
// - le jeton n'est jamais affiché, ni dans l'URL, ni dans le stockage, ni
//   dans la console ; il ne part qu'avec le formulaire ;
// - formulaire validé avant l'autorisation : message clair, jeton et saisie
//   conservés, nouvel essai possible ;
// - invitation expirée : nouvelle préparation sans recharger ;
// - crypto.subtle absent : « Ouvrez cette page en HTTPS » ;
// - l'ancien événement akw-activation-invitation n'ouvre plus rien.
import { createHash, webcrypto } from "node:crypto";
import { createElement as h } from "react";
import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

type MutationOptions = {
  onMutate?: () => void;
  onError?: (error: { message: string }) => void;
  onSuccess?: () => void | Promise<void>;
};

const mock = vi.hoisted(() => ({
  options: undefined as MutationOptions | undefined,
  calls: [] as Array<{ token: string; name: string; email: string; password: string }>,
}));

vi.mock("../../client/src/lib/trpc", () => ({
  trpc: {
    auth: {
      activatePrincipal: {
        useMutation: (options: MutationOptions) => {
          mock.options = options;
          return {
            isPending: false,
            mutate: (input: (typeof mock.calls)[number]) => mock.calls.push(input),
          };
        },
      },
    },
  },
}));

// Réponse réelle du serveur tant que le condensat n'est pas autorisé, ou si
// l'autorisation a expiré (server/activation.ts, assertActivationAllowed).
const SERVER_REFUSAL =
  "Invitation d’activation invalide, expirée ou déjà utilisée. Demandez une nouvelle préparation.";

const consoleLines: string[] = [];
let now = Date.parse("2026-12-19T10:00:00Z");

beforeEach(() => {
  mock.calls.length = 0;
  mock.options = undefined;
  consoleLines.length = 0;
  now = Date.parse("2026-12-19T10:00:00Z");
  vi.spyOn(Date, "now").mockImplementation(() => now);
  for (const level of ["log", "info", "warn", "error", "debug"] as const)
    vi.spyOn(console, level).mockImplementation((...args: unknown[]) => {
      consoleLines.push(args.map(String).join(" "));
    });
  vi.stubGlobal("crypto", webcrypto);
  window.history.replaceState(null, "", "/installation");
  localStorage.clear();
  sessionStorage.clear();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function mount() {
  const { ActivationPage } = await import("../../client/src/akw/ActivationPage");
  render(
    h(ActivationPage, {
      installationReady: false,
      csrfReady: true,
      onActivated: async () => undefined,
    })
  );
}

/** Clique sur le bouton, puis attend la fin du calcul (crypto.subtle est asynchrone). */
async function prepare(name = "Préparer l’invitation") {
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name }));
  });
  await waitFor(() => expect(screen.queryByText("Préparation…")).toBeNull());
  await waitFor(() =>
    expect(
      screen.queryByTestId("activation-digest") ?? screen.queryByRole("alert")
    ).not.toBeNull()
  );
}

function displayedDigest(): string {
  const value = screen.getByTestId("activation-digest").textContent ?? "";
  expect(value).toMatch(/^[a-f0-9]{64}$/);
  return value;
}

function fillAndSubmit() {
  fireEvent.change(screen.getByLabelText("Nom complet"), { target: { value: "Cellou" } });
  fireEvent.change(screen.getByLabelText("Adresse e-mail"), {
    target: { value: "principal@exemple.invalid" },
  });
  fireEvent.change(screen.getByLabelText("Mot de passe"), {
    target: { value: "mot-de-passe-long" },
  });
  fireEvent.change(screen.getByLabelText("Confirmer le mot de passe"), {
    target: { value: "mot-de-passe-long" },
  });
  fireEvent.submit(screen.getByLabelText("Nom complet").closest("form")!);
}

/** Toutes les traces que le jeton pourrait laisser hors de la mémoire. */
function visibleTraces(): string {
  return [
    document.documentElement.outerHTML,
    document.body.textContent ?? "",
    window.location.href,
    JSON.stringify({ ...localStorage }),
    JSON.stringify({ ...sessionStorage }),
    document.cookie,
    consoleLines.join("\n"),
  ].join("\n");
}

describe("ActivationPage : préparation de l'invitation dans la page", () => {
  it("contrôle : avant le clic, aucun formulaire, un bouton de préparation", async () => {
    await mount();
    expect(screen.getByText("Préparer le compte principal.")).toBeTruthy();
    expect(screen.queryByLabelText("Nom complet")).toBeNull();
    expect(screen.getByRole("button", { name: "Préparer l’invitation" })).toBeTruthy();
  });

  it("affiche le condensat, la commande, les boutons Copier, la consigne et le formulaire", async () => {
    await mount();
    await prepare();
    const digest = displayedDigest();
    expect(screen.getByTestId("activation-command").textContent).toBe(
      `node dist/authorize-activation.js ${digest}`
    );
    expect(screen.getAllByRole("button", { name: /^Copier/ })).toHaveLength(2);
    const text = document.body.textContent ?? "";
    expect(text).toMatch(/Ne rechargez pas cette page/);
    expect(text).toMatch(/30 minutes/);
    expect(screen.getByLabelText("Nom complet")).toBeTruthy();
    expect(screen.getByLabelText("Confirmer le mot de passe")).toBeTruthy();
  });

  it("envoie à la validation un jeton de 43 caractères dont le condensat est celui affiché", async () => {
    await mount();
    await prepare();
    const digest = displayedDigest();
    fillAndSubmit();
    expect(mock.calls).toHaveLength(1);
    const { token } = mock.calls[0];
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(Buffer.from(token, "base64url")).toHaveLength(32);
    expect(createHash("sha256").update(token, "utf8").digest("hex")).toBe(digest);
  });

  it("ne laisse le jeton ni dans la page, ni dans l'URL, ni dans le stockage, ni dans la console", async () => {
    await mount();
    await prepare();
    const afterPrepare = visibleTraces();
    fillAndSubmit();
    const { token } = mock.calls[0];
    expect(afterPrepare).not.toContain(token);
    expect(visibleTraces()).not.toContain(token);
    // contrôle : la recherche trouve bien ce qui est affiché
    expect(afterPrepare).toContain(displayedDigest());
  });

  it("deux préparations donnent deux jetons différents", async () => {
    await mount();
    await prepare();
    const first = displayedDigest();
    cleanup();
    await mount();
    await prepare();
    expect(displayedDigest()).not.toBe(first);
  });
});

describe("ActivationPage : copie", () => {
  it("copie le condensat puis la commande", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
    await mount();
    await prepare();
    const digest = displayedDigest();
    const [copyDigest, copyCommand] = screen.getAllByRole("button", { name: /^Copier/ });
    await act(async () => fireEvent.click(copyDigest));
    await act(async () => fireEvent.click(copyCommand));
    expect(writeText.mock.calls).toEqual([
      [digest],
      [`node dist/authorize-activation.js ${digest}`],
    ]);
    expect(screen.getAllByText("Copié").length).toBeGreaterThan(0);
  });

  it("si la copie échoue, le dit et laisse le texte sélectionnable", async () => {
    const writeText = vi.fn().mockRejectedValue(new Error("refus"));
    vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
    await mount();
    await prepare();
    const [copyDigest] = screen.getAllByRole("button", { name: /^Copier/ });
    await act(async () => fireEvent.click(copyDigest));
    expect(screen.getByText(/Copie impossible : sélectionnez le texte/)).toBeTruthy();
    const value = screen.getByTestId("activation-digest");
    expect(value.className).toMatch(/activation-value/);
    expect(value.className).not.toMatch(/select-none/);
  });
});

describe("ActivationPage : validation avant l'autorisation", () => {
  it("garde le formulaire, la saisie et le jeton, et explique quoi faire", async () => {
    await mount();
    await prepare();
    const digest = displayedDigest();
    fillAndSubmit();
    const firstToken = mock.calls[0].token;
    act(() => mock.options!.onError!({ message: SERVER_REFUSAL }));

    expect(screen.queryByText("Cette préparation n’est plus valable.")).toBeNull();
    expect(screen.getByRole("alert").textContent).toMatch(
      /pas encore autorisée.*commande ci-dessus.*saisie est conservée/s
    );
    expect(displayedDigest()).toBe(digest);
    expect((screen.getByLabelText("Nom complet") as HTMLInputElement).value).toBe("Cellou");
    expect((screen.getByLabelText("Mot de passe") as HTMLInputElement).value).toBe(
      "mot-de-passe-long"
    );

    fireEvent.submit(screen.getByLabelText("Nom complet").closest("form")!);
    expect(mock.calls).toHaveLength(2);
    expect(mock.calls[1].token).toBe(firstToken);
  });
});

describe("ActivationPage : expiration", () => {
  it("après 30 minutes, ferme le formulaire et permet d'en préparer une nouvelle sans recharger", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    try {
      await mount();
      await prepare();
      const first = displayedDigest();
      now += 30 * 60 * 1000 + 1000;
      await act(async () => {
        vi.advanceTimersByTime(1000);
      });
      expect(screen.getByText("Cette préparation n’est plus valable.")).toBeTruthy();
      expect(screen.queryByLabelText("Nom complet")).toBeNull();
      await prepare("Préparer une nouvelle invitation");
      expect(displayedDigest()).not.toBe(first);
      expect(screen.getByLabelText("Nom complet")).toBeTruthy();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("ActivationPage : page servie sans HTTPS", () => {
  it("sans crypto.subtle, demande d'ouvrir la page en HTTPS, sans erreur brute", async () => {
    vi.stubGlobal("crypto", { getRandomValues: webcrypto.getRandomValues.bind(webcrypto) });
    await mount();
    await prepare();
    expect(screen.getByRole("alert").textContent).toMatch(/Ouvrez cette page en HTTPS/);
    expect(screen.queryByLabelText("Nom complet")).toBeNull();
    expect(consoleLines.join("\n")).not.toMatch(/TypeError|undefined/);
  });
});

describe("ActivationPage : ancien mécanisme retiré", () => {
  it("l'événement akw-activation-invitation n'ouvre plus le formulaire", async () => {
    await mount();
    act(() => {
      window.dispatchEvent(
        new CustomEvent("akw-activation-invitation", {
          detail: { token: "A".repeat(43), expiresAt: new Date(now + 60_000).toISOString() },
        })
      );
    });
    expect(screen.queryByLabelText("Nom complet")).toBeNull();
    expect(
      (window as Window & { __AKW_ACTIVATION_LISTENING__?: boolean })
        .__AKW_ACTIVATION_LISTENING__
    ).toBeUndefined();
  });
});
