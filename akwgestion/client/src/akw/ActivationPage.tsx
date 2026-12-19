import { useEffect, useState } from "react";
import type { FormEvent, ReactNode } from "react";
import {
  ArrowRight,
  Check,
  Copy,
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

// Durée de l'invitation, alignée sur le serveur (server/activation.ts,
// ACTIVATION_TTL_MS). Le serveur reste l'autorité : ce minuteur ne fait que
// fermer le formulaire dans le navigateur.
const ACTIVATION_TTL_MS = 30 * 60 * 1000;

const HTTPS_REQUIRED =
  "Ouvrez cette page en HTTPS : le navigateur ne fournit les fonctions de chiffrement nécessaires que sur une page sécurisée.";
const PREPARATION_FAILED =
  "L’invitation n’a pas pu être préparée dans ce navigateur. Réessayez.";
const NOT_YET_AUTHORIZED =
  "L’invitation n’est pas encore autorisée, ou son autorisation a expiré. Lancez la commande ci-dessus sur le serveur, puis validez de nouveau : votre saisie est conservée.";
const COPY_FAILED = "Copie impossible : sélectionnez le texte puis copiez-le.";

// Le jeton ne vit que dans l'état de ce composant : jamais affiché, ni dans
// l'URL, ni dans le stockage du navigateur, ni dans la console. Seul son
// condensat est montré, pour être autorisé sur le serveur.
type ActivationInvitation = {
  token: string;
  digest: string;
  expiresAt: number;
};

type CopyField = "digest" | "command";

type ActivationPageProps = {
  installationReady: boolean;
  csrfReady: boolean;
  onActivated: () => Promise<void>;
};

function base64url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function hexadecimal(buffer: ArrayBuffer): string {
  return Array.from(new Uint8Array(buffer), byte =>
    byte.toString(16).padStart(2, "0")
  ).join("");
}

/** Jeton de 32 octets aléatoires et son condensat SHA-256, dans le navigateur. */
async function createInvitation(
  now: number
): Promise<ActivationInvitation | "https-required"> {
  const api = globalThis.crypto;
  if (!api?.subtle || typeof api.getRandomValues !== "function")
    return "https-required";
  const token = base64url(api.getRandomValues(new Uint8Array(32)));
  const digest = hexadecimal(
    await api.subtle.digest("SHA-256", new TextEncoder().encode(token))
  );
  return { token, digest, expiresAt: now + ACTIVATION_TTL_MS };
}

/** Refus du serveur pour une invitation absente, expirée ou déjà utilisée. */
function isInvitationRefusal(message: string): boolean {
  return /invitation/i.test(message) && /invalide|expir|utilis/i.test(message);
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
  const [preparing, setPreparing] = useState(false);
  const [preparationError, setPreparationError] = useState("");
  const [copied, setCopied] = useState<CopyField | null>(null);
  const [copyFailed, setCopyFailed] = useState(false);

  const activatePrincipal = trpc.auth.activatePrincipal.useMutation({
    onMutate: () => {
      setActivationError("");
    },
    onError: error => {
      const message = activationErrorText(error);
      // Le serveur répond de même à une invitation pas encore autorisée et à
      // une autorisation expirée. Le jeton et la saisie restent en place pour
      // réessayer ; le minuteur local ferme le formulaire à l'expiration.
      if (isInvitationRefusal(message)) {
        setActivationError(NOT_YET_AUTHORIZED);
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

  const prepareInvitation = async () => {
    setPreparing(true);
    setPreparationError("");
    setActivationError("");
    setCopied(null);
    setCopyFailed(false);
    try {
      const created = await createInvitation(Date.now());
      if (created === "https-required") {
        setPreparationError(HTTPS_REQUIRED);
        return;
      }
      setInvitation(created);
      setExpiredAt(null);
      setClock(Date.now());
    } catch {
      setPreparationError(PREPARATION_FAILED);
    } finally {
      setPreparing(false);
    }
  };

  const copy = async (field: CopyField, text: string) => {
    try {
      if (!navigator.clipboard?.writeText) throw new Error("presse-papiers");
      await navigator.clipboard.writeText(text);
      setCopied(field);
      setCopyFailed(false);
    } catch {
      setCopied(null);
      setCopyFailed(true);
    }
  };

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

  const preparationAlert = preparationError ? (
    <div className="error-callout mt-5" role="alert">
      <TriangleAlert size={17} />
      <span>{preparationError}</span>
    </div>
  ) : null;

  if (invitationExpired) {
    return (
      <ActivationLayout>
        <div className="auth-heading">
          <span className="eyebrow">INVITATION EXPIRÉE</span>
          <h1>Cette préparation n’est plus valable.</h1>
          <p>
            L’invitation temporaire a dépassé sa durée de validité. Préparez-en
            une nouvelle, puis autorisez son condensat sur le serveur.
          </p>
        </div>
        <div className="error-banner mt-7" role="alert">
          <TriangleAlert size={17} />
          <span>Le formulaire a été fermé pour protéger l’activation.</span>
        </div>
        <Button
          className="auth-submit"
          type="button"
          onClick={prepareInvitation}
          disabled={preparing}
        >
          Préparer une nouvelle invitation
          <ArrowRight size={17} />
        </Button>
        {preparationAlert}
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
            Ce navigateur prépare une invitation temporaire. Son condensat est
            ensuite autorisé sur le serveur, puis vous choisissez vos
            identifiants ici.
          </p>
        </div>
        <Button
          className="auth-submit"
          type="button"
          onClick={prepareInvitation}
          disabled={preparing}
        >
          {preparing ? "Préparation…" : "Préparer l’invitation"}
          <ArrowRight size={17} />
        </Button>
        {preparationAlert}
        <div className="auth-footnote" role="status">
          Aucun formulaire d’inscription public n’est disponible : seule une
          invitation autorisée sur le serveur ouvre l’activation.
        </div>
        <a className="text-link mt-5" href="/">
          Retour à la connexion
        </a>
      </ActivationLayout>
    );
  }

  const remaining = formatRemaining(invitation.expiresAt - clock);
  const command = `node dist/authorize-activation.js ${invitation.digest}`;

  const copyButton = (field: CopyField, text: string, describedBy: string) => (
    <Button
      type="button"
      variant="outline"
      size="sm"
      aria-describedby={describedBy}
      onClick={() => void copy(field, text)}
    >
      {copied === field ? <Check size={15} /> : <Copy size={15} />}
      {copied === field ? "Copié" : "Copier"}
    </Button>
  );

  return (
    <ActivationLayout>
      <div className="auth-heading">
        <span className="eyebrow">ACTIVATION DU PRINCIPAL</span>
        <h1>Choisir vos identifiants.</h1>
        <p>
          Autorisez d’abord l’invitation sur le serveur, puis créez le premier
          accès AKW Gestion. L’invitation sera consommée au moment de
          l’activation.
        </p>
      </div>
      <ol className="activation-steps">
        <li>
          <span className="activation-step-label" id="activation-digest-label">
            1. Condensat de l’invitation
          </span>
          <div className="activation-copy-row">
            <code
              className="activation-value"
              data-testid="activation-digest"
              aria-labelledby="activation-digest-label"
            >
              {invitation.digest}
            </code>
            {copyButton("digest", invitation.digest, "activation-digest-label")}
          </div>
        </li>
        <li>
          <span className="activation-step-label" id="activation-command-label">
            2. Commande à lancer sur le serveur
          </span>
          <div className="activation-copy-row">
            <code
              className="activation-value"
              data-testid="activation-command"
              aria-labelledby="activation-command-label"
            >
              {command}
            </code>
            {copyButton("command", command, "activation-command-label")}
          </div>
        </li>
        <li>
          <span className="activation-step-label">3. Consigne</span>
          <p className="activation-note">
            Ne rechargez pas cette page : l’invitation n’existe que dans ce
            navigateur. Autorisez-la dans les 30 minutes, puis remplissez le
            formulaire ci-dessous.
          </p>
        </li>
      </ol>
      {copyFailed && (
        <p className="field-error mt-2" role="status">
          {COPY_FAILED}
        </p>
      )}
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
