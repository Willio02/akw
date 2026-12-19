# AKW Gestion

Registre partagé des affaires d'AKW : devis, commandes clients et
fournisseurs, livraisons, factures et avoirs, frais, paiements et
commissions, avec validation par l'administrateur principal, annulations
traçables et impression des pièces.

Quatre rôles : principal, opérations, finance, lecture seule. Les exigences
métier sont dans [requirements.md](requirements.md).

Pile : React 19, Vite 7, Tailwind CSS 4, Express, tRPC 11, Drizzle ORM,
MySQL 8.

Avant toute contribution, lire
[PROTOCOLE-TRAVAIL-LYNXA.md](../PROTOCOLE-TRAVAIL-LYNXA.md).

## Installation

Prérequis : Node.js 22, pnpm 10.18 (version fixée dans `package.json`,
activable par `corepack enable`), un serveur MySQL 8.

```sh
pnpm install
cp .env.example .env      # puis remplacer les valeurs fictives
pnpm db:migrate           # applique les migrations de drizzle/
pnpm dev                  # http://localhost:3000
```

Au premier démarrage, l'application attend l'activation du compte
principal par invitation.

## Commandes

| Commande | Rôle |
|---|---|
| `pnpm dev` | serveur de développement (Express et Vite) |
| `pnpm build` | client dans `dist/public`, serveur dans `dist/index.js` |
| `pnpm start` | sert le build en production |
| `pnpm check` | vérification des types (TypeScript) |
| `pnpm test` | tests (Vitest) |
| `pnpm db:migrate` | applique les migrations existantes |
| `pnpm db:push` | génère une migration depuis le schéma, puis l'applique |
| `pnpm format` | mise en forme (Prettier) |
| `pnpm check:print` | contrôle de la mise en page d'impression |
| `pnpm check:gmail` | vérifie la connexion Gmail configurée |

Les autres commandes `check:*` pilotent un navigateur avec Python et
Playwright, qui ne sont pas installés par `pnpm install`.

## Variables d'environnement

Le modèle [.env.example](.env.example) liste exactement les variables lues
par le code ; un test le vérifie. Le fichier `.env` n'est jamais versionné.

| Variable | Rôle |
|---|---|
| `DATABASE_URL` | connexion MySQL de l'application et des migrations |
| `APP_URL` | adresse publique, pour les liens des e-mails ; HTTPS obligatoire hors poste local ; sans elle, aucun e-mail n'est envoyé |
| `PORT` | port d'écoute (3000 par défaut) |
| `NODE_ENV` | `development` ou `production`, fixée par les commandes |
| `TRUST_PROXY_HOPS` | nombre de proxys devant l'application (0 par défaut) ; une valeur invalide empêche le démarrage |
| `AKW_GMAIL_USER` | adresse Gmail qui envoie les notifications de validation |
| `AKW_GMAIL_APP_PASSWORD` | mot de passe d'application Google de cette adresse |
| `AKW_CHECK_BASE_URL` | adresse visée par `scripts/check-runtime.ts` |

`/api/health` répond 200 si la base répond, 503 sinon.

### Connexion MySQL et TLS

mysql2 refuse l'authentification `caching_sha2_password` (celle de MySQL 8)
sur une connexion sans TLS : `PUBLIC_KEY_RETRIEVAL_NOT_ALLOWED`. Le code ne
contourne rien ; c'est `DATABASE_URL` qui décide.

- **Production** : TLS avec vérification du certificat et du nom du serveur, en
  ajoutant `?ssl=%7B%22rejectUnauthorized%22%3Atrue%2C%22verifyIdentity%22%3Atrue%7D` à `DATABASE_URL`
  (soit `ssl={"rejectUnauthorized":true,"verifyIdentity":true}`). Jamais
  `allowPublicKeyRetrieval` en production.
- **Poste local et contrôle GitHub**, sur une base jetable sans TLS :
  ajouter `?allowPublicKeyRetrieval=true`.

## Tests

`pnpm test` lance tous les tests sans base de données : serveur, écrans
(jsdom), configuration et documents.

Les tests de base (`server/*-db.test.ts`) ont besoin d'une base MySQL
**vide, jetable et migrée** ; ils y écrivent des données, et ceux qui
remplissent des tables refusent une base non vide. Jamais la base de
production.

```sh
AKW_DB_TESTS=1 DATABASE_URL="mysql://…/akw_test?allowPublicKeyRetrieval=true" pnpm exec vitest run server/catalog-db.test.ts
```

Sans `AKW_DB_TESTS=1`, ils sont ignorés.

Le contrôle GitHub (`.github/workflows/ci.yml`) vérifie les types, les
tests et le build, puis exécute chaque fichier de base sur une base MySQL
8.4 neuve. Il échoue si un test de base est en échec ou ignoré, ou si moins
de 71 tests de base ont été exécutés.

## Documents

- [docs/SAUVEGARDE-MYSQL.md](../docs/SAUVEGARDE-MYSQL.md) : sauvegarde
  vérifiée avant toute migration.
- [docs/HYPOTHESES-ECARTEES.md](../docs/HYPOTHESES-ECARTEES.md) : hypothèses
  écartées.
- `TODO.md`, `plan.md`, `architecture.md` : historique du développement
  initial, conservé tel quel.
