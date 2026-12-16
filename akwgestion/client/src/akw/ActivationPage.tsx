import { useEffect, useState } from "react";
import type { FormEvent, ReactNode } from "react";
import {
  ArrowRight,
  KeyRound,
  LockKeyhole,
  Mail,
  TriangleAlert,
  UserRound,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { trpc } from "../lib/trpc";

const ACTIVATION_TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

type ActivationInvitationDetail = {
  token: string;
  expiresAt: string;
};

type ActivationInvitation = {
  token: string;
  expiresAt: number;
};

type ActivationPageProps = {
  installationReady: boolean;
  csrfReady: boolean;
  onActivated: () => Promise<void>;
};

function isActivationInvitationDetail(
  value: unknown
): value is ActivationInvitationDetail {
  if (typeof value !== "object" || value === null) return false;
  const detail = value as { token?: unknown; expiresAt?: unknown };
  return (
    typeof detail.token === "string" && typeof detail.expiresAt === "string"
  );
}

function formatRemaining(milliseconds: number) {
  const seconds = Math.max(0, Math.ceil(milliseconds / 1000));
  const minutes = Math.floor(seconds / 60);
  const remainder = String(seconds % 60).padStart(2, "0");
  return `${minutes} min ${remainder} s`;
}

function activationErrorText(error: unknown) {
  const message = (error as { message?: unknown } | null)?.message;
  if (typeof message !== "string" || !message) {
    return "L’activation n’a pas pu être effectuée. Réessayez avec une invitation valide.";
  }
  if (/csrf|requête refusée|forbidden/i.test(message)) {
    return "La session sécurisée n’est plus prête. Rechargez la page puis réessayez.";
  }
  return message;
}

function ActivationLayout({ children }: { children: ReactNode }) {
  return (
    <div className="auth-page">
      <div className="auth-panel">
        <div className="auth-brand">
          <div className="auth-mark">AKW</div>
          <div>
            <b>AKW Gestion</b>
            <span>Le point commun pour suivre chaque marché</span>
          </div>
        </div>
        {children}
      </div>
      <aside className="auth-aside">
        <span className="aside-index">01 / AKW GESTION</span>
        <div>
          <h2>
            Préparer le compte,
            <br />
            <em>protéger le flux.</em>
          </h2>
          <p>
            L’installation du principal est réservée à une invitation temporaire
            préparée par l’opérateur. Aucun compte n’est créé automatiquement.
          </p>
        </div>
        <div className="aside-rule" />
        <small>CONFIDENTIEL · OUTIL DE GESTION INTERNE</small>
      </aside>
    </div>
  );
}

export function ActivationPage({
  installationReady,
  csrfReady,
  onActivated,
}: ActivationPageProps) {
  const [invitation, setInvitation] = useState<ActivationInvitation | null>(
    null
  );
  const [expiredAt, setExpiredAt] = useState<number | null>(null);
  const [clock, setClock] = useState(() => Date.now());
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [activationError, setActivationError] = useState("");
  const [activationPending, setActivationPending] = useState(false);

  const activatePrincipal = trpc.auth.activatePrincipal.useMutation({
    onMutate: () => {
      setActivationError("");
    },
    onError: error => {
      const message = activationErrorText(error);
      if (/invitation.*expir|expir.*invitation/i.test(message)) {
        setInvitation(null);
        setExpiredAt(Date.now());
        setActivationError(
          "Cette invitation a expiré. Demandez une nouvelle préparation."
        );
        return;
      }
      setActivationError(message);
    },
    onSuccess: async () => {
      setActivationError("");
      setPassword("");
      setConfirmation("");
      setInvitation(null);
      setActivationPending(true);
      try {
        await onActivated();
      } catch {
        setActivationError(
          "Le compte a été activé, mais la session n’a pas encore pu être actualisée. Rechargez la page."
        );
      } finally {
        setActivationPending(false);
      }
    },
  });

  useEffect(() => {
    const activationWindow = window as Window & {
      __AKW_ACTIVATION_LISTENING__?: boolean;
    };

    const handleInvitation = (event: Event) => {
      const detail = (event as CustomEvent<unknown>).detail;
      if (!isActivationInvitationDetail(detail)) return;
      if (!ACTIVATION_TOKEN_PATTERN.test(detail.token)) return;

      const expiresAt = Date.parse(detail.expiresAt);
      if (!Number.isFinite(expiresAt)) return;

      setInvitation({ token: detail.token, expiresAt });
      setExpiredAt(null);
      setActivationError("");
      setClock(Date.now());
    };

    activationWindow.__AKW_ACTIVATION_LISTENING__ = true;
    window.addEventListener("akw-activation-invitation", handleInvitation);

    return () => {
      window.removeEventListener("akw-activation-invitation", handleInvitation);
      activationWindow.__AKW_ACTIVATION_LISTENING__ = false;
      setInvitation(null);
    };
  }, []);

  useEffect(() => {
    if (!invitation) return;
    const timer = window.setInterval(() => setClock(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [invitation]);

  useEffect(() => {
    if (!invitation || clock < invitation.expiresAt) return;
    setInvitation(null);
    setExpiredAt(invitation.expiresAt);
  }, [clock, invitation]);

  const invitationExpired = expiredAt !== null;
  const passwordsMismatch =
    confirmation.length > 0 && password !== confirmation;
  const formReady =
    !installationReady &&
    csrfReady &&
    invitation !== null &&
    !invitationExpired &&
    !activationPending;

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!formReady || !invitation) return;
    if (!name.trim()) {
      setActivationError("Le nom est obligatoire.");
      return;
    }
    if (password !== confirmation) {
      setActivationError("Les deux mots de passe doivent être identiques.");
      return;
    }

    activatePrincipal.mutate({
      token: invitation.token,
      name: name.trim(),
      email: email.trim(),
      password,
    });
  };

  if (activationPending) {
    return (
      <ActivationLayout>
        <div className="auth-heading">
          <span className="eyebrow">ACTIVATION EN COURS</span>
          <h1>Votre session se prépare.</h1>
          <p>
            Le compte principal est créé. La session sécurisée est actualisée
            avant l’ouverture de l’espace de gestion.
          </p>
        </div>
        <div className="auth-footnote" role="status">
          Actualisation de la session sécurisée…
        </div>
      </ActivationLayout>
    );
  }

  if (installationReady) {
    return (
      <ActivationLayout>
        <div className="auth-heading">
          <span className="eyebrow">INSTALLATION TERMINÉE</span>
          <h1>Le compte principal est déjà initialisé.</h1>
          <p>
            Cette invitation est fermée. Aucun second compte principal ne peut
            être créé depuis cette page.
          </p>
        </div>
        <a className="button-link" href="/">
          Retour à la connexion <ArrowRight size={16} />
        </a>
      </ActivationLayout>
    );
  }

  if (!csrfReady) {
    return (
      <ActivationLayout>
        <div className="auth-heading">
          <span className="eyebrow">SESSION SÉCURISÉE</span>
          <h1>Préparer l’activation.</h1>
          <p>La protection de la session est encore en cours de chargement.</p>
        </div>
        <div className="auth-footnote" role="status">
          Préparation de la session sécurisée…
        </div>
      </ActivationLayout>
    );
  }

  if (invitationExpired) {
    return (
      <ActivationLayout>
        <div className="auth-heading">
          <span className="eyebrow">INVITATION EXPIRÉE</span>
          <h1>Cette préparation n’est plus valable.</h1>
          <p>
            L’invitation temporaire a dépassé sa durée de validité. Demandez à
            l’opérateur de préparer une nouvelle invitation.
          </p>
        </div>
        <div className="error-banner mt-7" role="alert">
          <TriangleAlert size={17} />
          <span>Le formulaire a été fermé pour protéger l’activation.</span>
        </div>
        <a className="text-link mt-5" href="/">
          Retour à la connexion
        </a>
      </ActivationLayout>
    );
  }

  if (!invitation) {
    return (
      <ActivationLayout>
        <div className="auth-heading">
          <span className="eyebrow">ACTIVATION DU PRINCIPAL</span>
          <h1>Préparer le compte principal.</h1>
          <p>
            Cette page ne fonctionne qu’après la préparation d’une invitation
            temporaire dans le navigateur autorisé.
          </p>
        </div>
        <div className="auth-footnote" role="status">
          Préparation requise. Aucun formulaire d’inscription public n’est
          disponible.
        </div>
        <a className="text-link mt-5" href="/">
          Retour à la connexion
        </a>
      </ActivationLayout>
    );
  }

  const remaining = formatRemaining(invitation.expiresAt - clock);

  return (
    <ActivationLayout>
      <div className="auth-heading">
        <span className="eyebrow">ACTIVATION DU PRINCIPAL</span>
        <h1>Choisir vos identifiants.</h1>
        <p>
          Créez le premier accès AKW Gestion. L’invitation est temporaire et
          sera consommée par le serveur au moment de l’activation.
        </p>
      </div>
      <form className="auth-form" onSubmit={submit}>
        <div className="field-group">
          <Label htmlFor="activation-name">Nom complet</Label>
          <div className="input-with-icon">
            <UserRound size={17} />
            <Input
              id="activation-name"
              type="text"
              required
              maxLength={200}
              value={name}
              onChange={event => setName(event.target.value)}
              autoComplete="name"
              placeholder="Votre nom"
            />
          </div>
        </div>
        <div className="field-group">
          <Label htmlFor="activation-email">Adresse e-mail</Label>
          <div className="input-with-icon">
            <Mail size={17} />
            <Input
              id="activation-email"
              type="email"
              required
              maxLength={320}
              value={email}
              onChange={event => setEmail(event.target.value)}
              autoComplete="email"
              placeholder="vous@entreprise.com"
            />
          </div>
        </div>
        <div className="field-group">
          <Label htmlFor="activation-password">Mot de passe</Label>
          <div className="input-with-icon">
            <LockKeyhole size={17} />
            <Input
              id="activation-password"
              type="password"
              required
              minLength={12}
              maxLength={128}
              value={password}
              onChange={event => setPassword(event.target.value)}
              autoComplete="new-password"
              aria-describedby="activation-password-hint"
            />
          </div>
          <span className="field-hint" id="activation-password-hint">
            12 à 128 caractères. Les caractères restent masqués.
          </span>
        </div>
        <div className="field-group">
          <Label htmlFor="activation-confirmation">
            Confirmer le mot de passe
          </Label>
          <div className="input-with-icon">
            <KeyRound size={17} />
            <Input
              id="activation-confirmation"
              type="password"
              required
              minLength={12}
              maxLength={128}
              value={confirmation}
              onChange={event => setConfirmation(event.target.value)}
              autoComplete="new-password"
              aria-invalid={passwordsMismatch}
            />
          </div>
          {passwordsMismatch && (
            <span className="field-error">
              Les deux mots de passe doivent être identiques.
            </span>
          )}
        </div>
        <div className="auth-footnote" role="status">
          Invitation valide encore {remaining}. Le serveur reste l’autorité sur
          l’expiration et l’usage unique.
        </div>
        {activationError && (
          <div className="error-callout mt-5" role="alert">
            <TriangleAlert size={17} />
            <span>{activationError}</span>
          </div>
        )}
        <Button
          className="auth-submit"
          type="submit"
          disabled={
            activatePrincipal.isPending ||
            activationPending ||
            passwordsMismatch
          }
        >
          {activatePrincipal.isPending
            ? "Activation en cours…"
            : "Activer mon compte principal"}
          <ArrowRight size={17} />
        </Button>
      </form>
    </ActivationLayout>
  );
}
