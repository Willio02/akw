import { useEffect, useState } from "react";
import { Route, Switch, useLocation } from "wouter";
import { Toaster } from "@/components/ui/sonner";
import ErrorBoundary from "./components/ErrorBoundary";
import StandardNotFound from "@/pages/NotFound";
import { trpc } from "./lib/trpc";
import { akwQueryClient } from "./akw/query";
import { clearAkwSession, setAkwCsrf } from "./akw/session";
import { LoginPage, PasswordChange } from "./akw/forms";
import { ActivationPage } from "./akw/ActivationPage";
import {
  AffairDetailPage,
  AffairsPage,
  DashboardPage,
  HelpPage,
  JournalPage,
  SecurityPage,
  TeamPage,
} from "./akw/pages";
import { PrintPage } from "./akw/PrintPage";
import { PartyDirectoryPage } from "./akw/PartyDirectory";
import { ArticleCatalogPage } from "./akw/ArticleCatalog";
import { CancellationsPage } from "./akw/CancellationsPage";
import type { AccountView, RecordKind } from "@shared/akw";
import { FINANCE_KINDS, ROLE_LABELS } from "@shared/akw";

const api = trpc;
const journalKinds: RecordKind[] = [
  "cotation",
  "chiffrage",
  "commande",
  "livraison",
  "factureClient",
  "factureFournisseur",
  "frais",
  "paiement",
  "commission",
];

function AccessDenied({
  account,
  onLogout,
}: {
  account: AccountView;
  onLogout: () => void;
}) {
  return (
    <div className="access-denied">
      <span className="eyebrow">ACCÈS LIMITÉ</span>
      <h1>Cette section est réservée au principal.</h1>
      <p>
        Votre rôle « {ROLE_LABELS[account.role]} » ne permet pas d’administrer
        les comptes. Les contrôles du serveur restent la règle.
      </p>
      <button className="button-link" onClick={() => window.history.back()}>
        Revenir à la page précédente
      </button>
      <button className="text-link mt-4" onClick={onLogout}>
        Se déconnecter
      </button>
    </div>
  );
}

function SuspendedAccount({ onLogout }: { onLogout: () => void }) {
  return (
    <div className="access-denied">
      <span className="eyebrow">ACCÈS SUSPENDU</span>
      <h1>Ce compte ne peut plus ouvrir les données métier.</h1>
      <p>
        Votre accès a été suspendu par l’administrateur principal. Contactez-le
        pour rétablir la session.
      </p>
      <button className="button-link" onClick={onLogout}>
        Se déconnecter
      </button>
    </div>
  );
}

function InstallationUnavailable({ message }: { message?: string }) {
  return (
    <div className="auth-unavailable">
      <span className="eyebrow">INSTALLATION NON PRÊTE</span>
      <h1>Le compte principal n’est pas encore initialisé.</h1>
      <p>
        {message ||
          "La connexion sera disponible après la préparation de l’installation."}
      </p>
    </div>
  );
}

function authErrorText(error: unknown): string | undefined {
  const message = (error as { message?: string } | null)?.message;
  if (!message) return undefined;
  if (/csrf|requête refusée|cookie|forbidden/i.test(message))
    return "Les cookies de session sont bloqués. Ouvrez l’application dans un onglet de navigateur (pas seulement dans un aperçu intégré), puis réessayez.";
  return message;
}

function AuthenticatedApp({
  account,
  onLogout,
  onPasswordChange,
  passwordPending,
  passwordError,
  passwordSuccess,
}: {
  account: AccountView;
  onLogout: () => void;
  onPasswordChange: (currentPassword: string, newPassword: string) => void;
  passwordPending: boolean;
  passwordError?: string;
  passwordSuccess?: string;
}) {
  return (
    <Switch>
      <Route
        path="/"
        component={() => (
          <DashboardPage account={account} onLogout={onLogout} />
        )}
      />
      <Route
        path="/affaires"
        component={() => <AffairsPage account={account} onLogout={onLogout} />}
      />
      <Route
        path="/clients"
        component={() => (
          <PartyDirectoryPage
            key="clients"
            account={account}
            onLogout={onLogout}
            type="client"
          />
        )}
      />
      <Route
        path="/fournisseurs"
        component={() => (
          <PartyDirectoryPage
            key="suppliers"
            account={account}
            onLogout={onLogout}
            type="supplier"
          />
        )}
      />
      <Route
        path="/articles"
        component={() => (
          <ArticleCatalogPage account={account} onLogout={onLogout} />
        )}
      />
      <Route
        path="/annulations"
        component={() => (
          <CancellationsPage account={account} onLogout={onLogout} />
        )}
      />
      <Route path="/affaires/:id">
        {params => (
          <AffairDetailPage
            account={account}
            onLogout={onLogout}
            id={params.id}
          />
        )}
      </Route>
      <Route path="/impression/:type/:id">
        {params => <PrintPage type={params.type} id={params.id} />}
      </Route>
      <Route path="/journaux/:kind">
        {params =>
          journalKinds.includes(params.kind as RecordKind) &&
          (account.role !== "operations" ||
            !FINANCE_KINDS.includes(params.kind as RecordKind)) ? (
            <JournalPage
              account={account}
              onLogout={onLogout}
              kind={params.kind as RecordKind}
            />
          ) : (
            <StandardNotFound />
          )
        }
      </Route>
      <Route path="/equipe">
        {() =>
          account.role === "principal" ? (
            <TeamPage account={account} onLogout={onLogout} />
          ) : (
            <AccessDenied account={account} onLogout={onLogout} />
          )
        }
      </Route>
      <Route
        path="/securite"
        component={() => (
          <SecurityPage
            account={account}
            onLogout={onLogout}
            onPasswordChange={onPasswordChange}
            pending={passwordPending}
            error={passwordError}
            success={passwordSuccess}
          />
        )}
      />
      <Route
        path="/aide"
        component={() => <HelpPage account={account} onLogout={onLogout} />}
      />
      <Route path="/404" component={StandardNotFound} />
      <Route component={StandardNotFound} />
    </Switch>
  );
}

function AuthGate() {
  const [location, setLocation] = useLocation();
  const utils = api.useUtils();
  const me = api.auth.me.useQuery(undefined, {
    retry: false,
    refetchInterval: 30000,
  });
  const [loginError, setLoginError] = useState("");
  const [passwordError, setPasswordError] = useState("");
  const [passwordSuccess, setPasswordSuccess] = useState("");
  const [csrfReady, setCsrfReady] = useState(false);
  const [authTransition, setAuthTransition] = useState(false);
  const [loggedOut, setLoggedOut] = useState(false);
  const payload = me.data;

  const refreshAuth = async () => {
    setCsrfReady(false);
    const result = await me.refetch();
    if (result.data?.csrf) {
      setAkwCsrf(result.data.csrf);
      setCsrfReady(true);
    }
    setAuthTransition(false);
  };

  const login = api.auth.login.useMutation({
    onMutate: () => {
      setLoginError("");
      setLoggedOut(false);
      setAuthTransition(true);
      setCsrfReady(false);
    },
    onSuccess: async () => {
      await refreshAuth();
    },
    onError: () => {
      void refreshAuth();
    },
  });
  const logout = api.auth.logout.useMutation({
    onMutate: () => {
      akwQueryClient.clear();
      utils.auth.me.setData(undefined, {
        account: null,
        csrf: payload?.csrf ?? "",
        ready: payload?.ready ?? true,
      });
      setCsrfReady(false);
      setAuthTransition(false);
      setLoggedOut(true);
      setLocation("/");
    },
    onSuccess: () => {
      clearAkwSession();
      void me.refetch();
    },
    onError: () => {
      setLoginError(
        "La déconnexion n’a pas pu être confirmée par le serveur. Réessayez ; ne laissez pas ce navigateur accessible à une autre personne."
      );
      void me.refetch();
    },
  });
  const changePassword = api.auth.changePassword.useMutation({
    onMutate: () => {
      setPasswordError("");
      setPasswordSuccess("");
      setAuthTransition(true);
      setCsrfReady(false);
    },
    onSuccess: async () => {
      setPasswordSuccess("Mot de passe mis à jour.");
      await refreshAuth();
    },
    onError: () => {
      void refreshAuth();
    },
  });

  useEffect(() => {
    if (payload?.csrf) {
      setAkwCsrf(payload.csrf);
      setCsrfReady(true);
    } else {
      setAkwCsrf(null);
      setCsrfReady(false);
    }
  }, [payload?.csrf]);

  if (me.isLoading)
    return (
      <div className="boot-screen">
        <div className="boot-mark">AKW</div>
        <span>Vérification de la session…</span>
      </div>
    );
  if (me.error)
    return (
      <div className="auth-unavailable">
        <span className="eyebrow">SERVICE INDISPONIBLE</span>
        <h1>La session ne peut pas être vérifiée.</h1>
        <p>
          {authErrorText(me.error) ||
            "Le serveur de gestion ne répond pas pour le moment. Réessayez dans quelques instants."}
        </p>
        <button className="button-link" onClick={() => me.refetch()}>
          Réessayer
        </button>
      </div>
    );
  if (location === "/installation")
    return (
      <ActivationPage
        installationReady={payload?.ready ?? false}
        csrfReady={csrfReady}
        onActivated={async () => {
          await refreshAuth();
          setLocation("/");
        }}
      />
    );
  if (!payload?.ready) return <InstallationUnavailable />;
  if (loggedOut)
    return (
      <LoginPage
        pending={login.isPending || logout.isPending}
        error={loginError || authErrorText(login.error)}
        onLogin={(email, password) => {
          setLoginError("");
          login.mutate({ email, password });
        }}
      />
    );
  if (authTransition || !csrfReady)
    return (
      <div className="boot-screen">
        <div className="boot-mark">AKW</div>
        <span>
          {payload.account
            ? "Actualisation de la session sécurisée…"
            : "Préparation de la session sécurisée…"}
        </span>
      </div>
    );
  if (!payload.account)
    return (
      <LoginPage
        pending={login.isPending}
        error={loginError || authErrorText(login.error)}
        onLogin={(email, password) => {
          setLoginError("");
          login.mutate({ email, password });
        }}
      />
    );
  if (!payload.account.active)
    return <SuspendedAccount onLogout={() => logout.mutate()} />;
  if (payload.account.mustChangePassword)
    return (
      <PasswordChange
        account={payload.account}
        mandatory
        pending={changePassword.isPending}
        error={passwordError || authErrorText(changePassword.error)}
        onChange={(currentPassword, newPassword) => {
          setPasswordError("");
          changePassword.mutate({ currentPassword, newPassword });
        }}
      />
    );
  return (
    <AuthenticatedApp
      account={payload.account}
      onLogout={() => logout.mutate()}
      passwordPending={changePassword.isPending}
      passwordError={passwordError || authErrorText(changePassword.error)}
      passwordSuccess={passwordSuccess}
      onPasswordChange={(currentPassword, newPassword) => {
        setPasswordError("");
        setPasswordSuccess("");
        changePassword.mutate({ currentPassword, newPassword });
      }}
    />
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <Toaster />
      <AuthGate />
    </ErrorBoundary>
  );
}
