// @vitest-environment jsdom
//
// Cahier des charges 9.3 et R12 : le formulaire de modification d'une affaire
// propose « Annuler l'affaire » au principal, en réutilisant CancellationAction.
//
// La page réelle du dossier d'affaire est montée dans jsdom. Seule l'API tRPC
// est remplacée par une doublure : elle sert la fiche d'affaire et enregistre
// les appels de sauvegarde (business.save) et d'annulation (business.cancel).
// jsdom ne calcule pas l'affichage : la superposition visuelle des deux
// fenêtres n'est pas vérifiée ici.
import { createElement as h } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import type { AccountView, AkwRecord } from "@shared/akw";
import { computeSummary } from "@shared/calculations";

type Outcome = { type: "success" | "error" | "pending"; message?: string };

const mock = vi.hoisted(() => ({
  detail: undefined as unknown,
  check: undefined as unknown,
  calls: {} as Record<string, unknown[]>,
  outcomes: {} as Record<string, Outcome | undefined>,
  refetches: 0,
}));

vi.mock("@/lib/trpc", async () => {
  const { useState } = await import("react");
  const idle = {
    data: undefined,
    isLoading: false,
    isFetching: false,
    error: null,
    refetch: () => Promise.resolve(),
  };
  const procedure = (path: string) => ({
    useQuery: () => {
      if (path === "business.detail")
        return {
          ...idle,
          data: mock.detail,
          refetch: () => {
            mock.refetches += 1;
            return Promise.resolve();
          },
        };
      if (path === "business.cancellationCheck")
        return { ...idle, data: mock.check };
      return idle;
    },
    useMutation: (options?: {
      onSuccess?: (data: unknown, input: unknown) => void;
      onError?: (error: unknown) => void;
    }) => {
      const [state, setState] = useState<{
        isPending: boolean;
        error: { message: string } | null;
      }>({ isPending: false, error: null });
      const mutate = (input: unknown) => {
        (mock.calls[path] ??= []).push(input);
        const outcome = mock.outcomes[path];
        if (!outcome || outcome.type === "pending") {
          setState({ isPending: true, error: null });
          return;
        }
        if (outcome.type === "error") {
          const error = { message: outcome.message ?? "Erreur" };
          setState({ isPending: false, error });
          options?.onError?.(error);
          return;
        }
        setState({ isPending: false, error: null });
        options?.onSuccess?.({}, input);
      };
      return {
        ...state,
        mutate,
        mutateAsync: async (input: unknown) => mutate(input),
        reset: () => setState({ isPending: false, error: null }),
      };
    },
  });
  const node = (path: string[]): unknown =>
    new Proxy(() => undefined, {
      get: (_target, key) => {
        if (typeof key === "symbol") return undefined;
        if (key === "useQuery" || key === "useMutation")
          return procedure(path.join("."))[key];
        if (key === "useUtils" || key === "useContext") return () => node([]);
        return node([...path, key]);
      },
    });
  return { trpc: node([]) };
});

const { AffairDetailPage } = await import("../../client/src/akw/pages");
const { RecordForm } = await import("../../client/src/akw/forms");

const REFERENCE = "AFF-AKW-2026-0007";
const TRIGGER = `Annuler l’affaire ${REFERENCE}`;
const DIALOG = "Vérifier puis annuler l’affaire";

const account = (role: string) =>
  ({
    id: 1,
    name: "Compte de test",
    email: "test@example.invalid",
    role,
    active: true,
    mustChangePassword: false,
  }) as AccountView;

const makeAffair = (overrides: Partial<AkwRecord> = {}): AkwRecord => ({
  id: "00000000-0000-4000-8000-000000000007",
  kind: "affaire",
  affairId: null,
  reference: REFERENCE,
  data: {
    date: "2026-12-01",
    client: "Client initial",
    subject: "Objet initial",
    // Champs obligatoires du formulaire : sans eux, la validation HTML
    // bloque toute soumission et le contrôle positif ne prouverait rien.
    activity: "EPI",
    stage: "Demande reçue",
  },
  version: 4,
  archived: false,
  createdBy: 1,
  updatedBy: 1,
  createdAt: new Date("2026-12-01T00:00:00Z"),
  updatedAt: new Date("2026-12-01T00:00:00Z"),
  ...overrides,
});

beforeEach(() => {
  const affair = makeAffair();
  mock.detail = {
    affair,
    records: [],
    summary: computeSummary(affair, []),
    audit: [],
  };
  mock.check = {
    allowed: true,
    reference: REFERENCE,
    blockers: [],
    warnings: [],
    linkedDocuments: [],
  };
  mock.calls = {};
  mock.outcomes = {};
  mock.refetches = 0;
});

afterEach(() => cleanup());

const recordForm = () =>
  document.querySelector<HTMLFormElement>("form.record-form");

const clientField = () =>
  document.getElementById("field-client") as HTMLInputElement;

/** Ouvre le dossier puis le formulaire « Modifier » de l'affaire. */
function openAffairForm(role = "principal") {
  render(
    h(AffairDetailPage, {
      account: account(role),
      onLogout: () => undefined,
      id: makeAffair().id,
    })
  );
  fireEvent.click(screen.getByRole("button", { name: "Modifier" }));
  const form = recordForm();
  expect(form).not.toBeNull();
  return form!;
}

/** Le bouton « Annuler l'affaire » situé dans le formulaire (pas l'en-tête). */
const formTrigger = (form: HTMLFormElement) =>
  within(form).queryByRole("button", { name: TRIGGER });

const confirmation = () => screen.queryByRole("dialog", { name: DIALOG });

/** Ouvre la confirmation depuis le formulaire. */
function openConfirmation(form: HTMLFormElement) {
  const trigger = formTrigger(form);
  expect(trigger).not.toBeNull();
  fireEvent.click(trigger!);
  const dialog = confirmation();
  expect(dialog).not.toBeNull();
  return dialog!;
}

/**
 * Reproduit la soumission implicite d'un navigateur : la touche Entrée dans
 * un champ soumet le formulaire auquel ce champ appartient (input.form).
 */
function pressEnter(input: HTMLInputElement) {
  fireEvent.keyDown(input, { key: "Enter", code: "Enter" });
  if (input.form) input.form.requestSubmit();
}

const saveCalls = () => mock.calls["business.save"]?.length ?? 0;
const cancelCalls = () => mock.calls["business.cancel"] ?? [];

function fillConfirmation(dialog: HTMLElement) {
  fireEvent.change(within(dialog).getByLabelText(/Raison de l’annulation/), {
    target: { value: "Dossier sans suite" },
  });
  fireEvent.change(within(dialog).getByLabelText(/Recopiez la référence/), {
    target: { value: REFERENCE },
  });
}

describe("« Annuler l’affaire » dans le formulaire de modification (9.3, R12)", () => {
  it("le principal voit « Annuler l’affaire » dans le formulaire d’une affaire existante et active", () => {
    const form = openAffairForm();
    expect(formTrigger(form)).not.toBeNull();
  });

  it("l’ouverture de la confirmation n’enregistre pas le formulaire et conserve la saisie", () => {
    const form = openAffairForm();
    fireEvent.change(clientField(), { target: { value: "Client modifié" } });
    openConfirmation(form);
    expect(saveCalls()).toBe(0);
    expect(recordForm()).not.toBeNull();
    expect(clientField().value).toBe("Client modifié");
  });

  it("contrôle positif : Entrée dans un champ du formulaire déclenche bien l’enregistrement", () => {
    openAffairForm();
    pressEnter(clientField());
    expect(saveCalls()).toBe(1);
  });

  it("Entrée dans le champ de référence de la confirmation n’enregistre pas le formulaire", () => {
    const form = openAffairForm();
    const dialog = openConfirmation(form);
    fillConfirmation(dialog);
    pressEnter(
      within(dialog).getByLabelText(/Recopiez la référence/) as HTMLInputElement
    );
    expect(saveCalls()).toBe(0);
  });

  it("« Confirmer l’annulation » annule l’affaire sans enregistrer le formulaire", () => {
    mock.outcomes["business.cancel"] = { type: "pending" };
    const form = openAffairForm();
    const dialog = openConfirmation(form);
    fillConfirmation(dialog);
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Confirmer l’annulation" })
    );
    expect(saveCalls()).toBe(0);
    expect(cancelCalls()).toHaveLength(1);
    expect(cancelCalls()[0]).toMatchObject({
      id: makeAffair().id,
      version: 4,
      target: "affaire",
      reason: "Dossier sans suite",
      confirmationReference: REFERENCE,
    });
  });

  it("Échap ferme la confirmation sans fermer le formulaire", () => {
    const form = openAffairForm();
    fireEvent.change(clientField(), { target: { value: "Client modifié" } });
    openConfirmation(form);
    fireEvent.keyDown(document.activeElement ?? document.body, {
      key: "Escape",
      code: "Escape",
    });
    expect(confirmation()).toBeNull();
    expect(recordForm()).not.toBeNull();
    expect(clientField().value).toBe("Client modifié");
    expect(saveCalls()).toBe(0);
  });

  it("le bouton « Annuler » de la confirmation est distinct de celui du formulaire et ne ferme que la confirmation", () => {
    const form = openAffairForm();
    fireEvent.change(clientField(), { target: { value: "Client modifié" } });
    const dialog = openConfirmation(form);
    const dialogCancel = within(dialog).getByRole("button", {
      name: "Annuler",
    });
    const formCancel = Array.from(form.querySelectorAll("button")).find(
      button => button.textContent?.trim() === "Annuler"
    );
    expect(formCancel).toBeDefined();
    expect(dialogCancel).not.toBe(formCancel);
    expect(form.contains(dialogCancel)).toBe(false);
    expect(dialog.contains(formCancel!)).toBe(false);

    fireEvent.click(dialogCancel);
    expect(confirmation()).toBeNull();
    expect(recordForm()).not.toBeNull();
    expect(clientField().value).toBe("Client modifié");
    expect(saveCalls()).toBe(0);
    expect(cancelCalls()).toHaveLength(0);
  });

  it("une erreur d’annulation conserve les saisies de la confirmation et du formulaire", () => {
    mock.outcomes["business.cancel"] = {
      type: "error",
      message: "Version modifiée par un autre membre.",
    };
    const form = openAffairForm();
    fireEvent.change(clientField(), { target: { value: "Client modifié" } });
    const dialog = openConfirmation(form);
    fillConfirmation(dialog);
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Confirmer l’annulation" })
    );
    const open = confirmation();
    expect(open).not.toBeNull();
    expect(
      within(open!).getByText("Version modifiée par un autre membre.")
    ).toBeTruthy();
    expect(
      (within(open!).getByLabelText(/Raison de l’annulation/) as HTMLTextAreaElement)
        .value
    ).toBe("Dossier sans suite");
    expect(
      (within(open!).getByLabelText(/Recopiez la référence/) as HTMLInputElement)
        .value
    ).toBe(REFERENCE);
    expect(recordForm()).not.toBeNull();
    expect(clientField().value).toBe("Client modifié");
  });

  it("une annulation réussie ferme la confirmation et le formulaire, puis relit le dossier", () => {
    mock.outcomes["business.cancel"] = { type: "success" };
    const form = openAffairForm();
    const dialog = openConfirmation(form);
    fillConfirmation(dialog);
    const before = mock.refetches;
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Confirmer l’annulation" })
    );
    expect(cancelCalls()).toHaveLength(1);
    expect(confirmation()).toBeNull();
    expect(recordForm()).toBeNull();
    expect(mock.refetches).toBeGreaterThan(before);
  });

  it("« Annuler l’affaire » est désactivé pendant une sauvegarde du formulaire", () => {
    mock.outcomes["business.save"] = { type: "pending" };
    const form = openAffairForm();
    const trigger = formTrigger(form);
    expect(trigger).not.toBeNull();
    expect((trigger as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(
      within(form).getByRole("button", { name: "Enregistrer la version" })
    );
    expect(saveCalls()).toBe(1);
    expect((formTrigger(form) as HTMLButtonElement).disabled).toBe(true);
  });

  it("n’apparaît pas dans le formulaire pour le rôle Opérations", () => {
    const form = openAffairForm("operations");
    expect(formTrigger(form)).toBeNull();
  });
});

describe("« Annuler l’affaire » absent hors d’une affaire existante et active", () => {
  const renderForm = (props: Record<string, unknown>) =>
    render(
      h(RecordForm as never, {
        linkedRecords: [],
        account: account("principal"),
        onCancelled: () => undefined,
        onSubmit: () => undefined,
        onCancel: () => undefined,
        ...props,
      })
    );
  const anyTrigger = () =>
    screen.queryAllByRole("button", { name: /^Annuler l’affaire/ });

  it("contrôle positif : présent sur une affaire existante et active", () => {
    renderForm({ kind: "affaire", record: makeAffair() });
    expect(anyTrigger()).toHaveLength(1);
  });

  it("absent à la création d’une affaire", () => {
    renderForm({ kind: "affaire" });
    expect(anyTrigger()).toHaveLength(0);
  });

  it("absent en consultation (historique, lecture seule)", () => {
    renderForm({ kind: "affaire", record: makeAffair(), readOnly: true });
    expect(anyTrigger()).toHaveLength(0);
  });

  it("absent sur une affaire archivée", () => {
    renderForm({ kind: "affaire", record: makeAffair({ archived: true }) });
    expect(anyTrigger()).toHaveLength(0);
  });

  it("absent du formulaire des autres types de pièces", () => {
    renderForm({
      kind: "commande",
      affairId: makeAffair().id,
      record: {
        ...makeAffair(),
        id: "00000000-0000-4000-8000-000000000008",
        kind: "commande",
        affairId: makeAffair().id,
        reference: "CMD-AKW-2026-0001",
        data: { type: "Client" },
      },
    });
    expect(
      screen.queryAllByRole("button", { name: /^Annuler/ }).map(b =>
        b.getAttribute("aria-label") ?? b.textContent?.trim()
      )
    ).not.toContainEqual(expect.stringMatching(/Annuler l’affaire|Annuler la commande/));
  });
});
