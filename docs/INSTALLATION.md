# Installer AKW Gestion, quel que soit l'hébergeur

Pas à pas de la première mise en service d'AKW Gestion, à partir de l'image
Docker du dépôt et d'une base MySQL 8 vide.

- **Cellou exécute, l’agent écrit.** L'agent n'a aucun accès à
  l'hébergement ni à la base ; il écrit ce document et les commandes, il ne
  les lance pas.
- Aucun mot de passe, aucune chaîne de connexion réelle n'apparaît dans ce
  document, dans un rapport, une PR, un journal ou un historique de shell.
  Les valeurs entre `<…>` sont des emplacements à remplacer.
- Aucun hébergeur n'est supposé. Il en faut un qui sache faire tourner une
  image Docker, lui passer des variables d'environnement, lancer une
  commande ponctuelle avec la même image, et publier l'application en HTTPS.
  Les commandes ci-dessous sont écrites pour `docker` ; chez un hébergeur,
  « lancer une commande ponctuelle » a un nom propre (tâche, job, one-off),
  avec la même image et les mêmes variables.

Chaque étape de ce document est rejouée par le contrôle GitHub (job « Image
de production ») sur une base jetable : migration, activation du principal,
connexion, redémarrage, TLS avec une autorité privée.

## 1. Base vide

Une base MySQL 8 (8.0 ou 8.4), vide, réservée à AKW, en `utf8mb4`, et un
utilisateur dédié qui n'a de droits que sur elle. Depuis un client MySQL
connecté avec un compte d'administration de l'hébergeur :

```sql
CREATE DATABASE akw CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
CREATE USER '<utilisateur akw>'@'%' IDENTIFIED BY '<mot de passe long et aléatoire>';
GRANT ALL PRIVILEGES ON akw.* TO '<utilisateur akw>'@'%';
```

Le mot de passe est tapé dans le client de l'hébergeur ou dans son
gestionnaire de secrets, jamais dans un fichier versionné ni dans une
conversation. `ALL PRIVILEGES ON akw.*` couvre les migrations (création de
tables et d'index) sans donner aucun droit sur les autres bases.

**Contrôle.** `SHOW TABLES FROM akw;` ne rend aucune ligne.

## 2. Variables

L'image lit ses réglages dans l'environnement. Le modèle complet, commenté,
est [akwgestion/.env.example](../akwgestion/.env.example). Les valeurs
réelles vont dans le gestionnaire de secrets de l'hébergeur ; sur une
machine à soi, dans un fichier `~/secrets/akw/akw.env` en droits `600`, passé
par `--env-file`, jamais versionné.

| Variable | Valeur |
|---|---|
| `DATABASE_URL` | `mysql://<utilisateur akw>:<mot de passe>@<hôte MySQL>:<port>/akw?ssl=%7B%22rejectUnauthorized%22%3Atrue%2C%22verifyIdentity%22%3Atrue%7D` |
| `APP_URL` | adresse publique HTTPS, par exemple `https://<domaine>` ; sans elle, aucun e-mail de validation ne part |
| `TRUST_PROXY_HOPS` | voir l'étape 8 |
| `AKW_GMAIL_USER` | adresse Gmail qui envoie les notifications |
| `AKW_GMAIL_APP_PASSWORD` | mot de passe d'application Google de cette adresse |
| `PORT` | port d'écoute dans le conteneur, 3000 par défaut |

`NODE_ENV=production` est déjà fixée par l'image.

### Connexion MySQL chiffrée et vérifiée

La fin de `DATABASE_URL`, `ssl={"rejectUnauthorized":true,"verifyIdentity":true}`
une fois décodée, impose TLS et fait vérifier par le pilote mysql2 :

- `rejectUnauthorized: true` : le certificat du serveur est signé par une
  autorité connue ;
- `verifyIdentity: true` : il est émis pour le nom d'hôte de `DATABASE_URL`.
  Sans ce second réglage, mysql2 accepte un certificat valide émis pour
  n'importe quel autre nom (cas C du contrôle GitHub).

`DATABASE_URL` doit donc nommer l'hôte MySQL par le nom inscrit dans son
certificat, pas par une adresse IP.

`allowPublicKeyRetrieval=true` sert aux bases jetables sans TLS du contrôle
GitHub et du poste local. **En production : jamais.**

### Certificat MySQL signé par une autorité privée

Si l'hébergeur signe le certificat de MySQL avec sa propre autorité (fichier
fourni du type `ca.pem`, `ca-certificate.crt`), Node ne la connaît pas et la
connexion échoue (cas A du contrôle GitHub). On ne désactive pas la
vérification : on fait connaître l'autorité à Node.

1. Placer le certificat de l'autorité (public, ce n'est pas un secret) dans
   le conteneur, par exemple en `/etc/akw/ca-mysql.pem` (fichier monté en
   lecture seule, ou fichier de configuration de l'hébergeur).
2. Ajouter la variable `NODE_EXTRA_CA_CERTS=/etc/akw/ca-mysql.pem`.
3. Garder `DATABASE_URL` telle quelle : `rejectUnauthorized` reste `true`.

Vérifié par Claude dans le contrôle GitHub (étape « TLS MySQL avec autorité
privée ») : MySQL exigeant TLS, certificat d'une autorité privée émis pour le
seul nom `mysql-akw.test` :

| Cas | Réglage | Résultat |
|---|---|---|
| A | sans `NODE_EXTRA_CA_CERTS` | refusé |
| B | `NODE_EXTRA_CA_CERTS`, `verifyIdentity`, bon nom | accepté |
| C | `NODE_EXTRA_CA_CERTS`, `rejectUnauthorized` seul, autre nom | accepté : le nom n'est pas vérifié |
| D | `NODE_EXTRA_CA_CERTS`, `verifyIdentity`, autre nom | refusé |

## 3. Sauvegarde

Pour une **première installation**, la base est vide : il n'y a rien à
sauvegarder, l'étape 1 l'a contrôlé.

Pour **toute migration ultérieure** sur une base qui contient des données,
la sauvegarde vérifiée de [SAUVEGARDE-MYSQL.md](SAUVEGARDE-MYSQL.md) est
faite et restaurée avec succès **avant** l'étape 4. Sans elle, la migration
n'a pas lieu.

## 4. Migration

Construire l'image depuis le commit de `main` à installer (le SHA est noté
pour le retour arrière, étape 10) :

```sh
git checkout <SHA de main>
docker build --tag akw-gestion:<SHA de main> akwgestion
```

Appliquer les migrations, par une commande ponctuelle avec l'image :

```sh
docker run --rm --env-file ~/secrets/akw/akw.env akw-gestion:<SHA de main> node dist/migrate.js
```

Réponse attendue sur une base vide :

```
Migrations : 7 appliquée(s), 7 en place au total.
```

Relancer la même commande ne change rien :

```
Migrations : 0 appliquée(s), 7 en place au total.
```

`node dist/migrate.js` utilise la même table de suivi que
`drizzle-kit migrate` (`__drizzle_migrations`) ; le contrôle GitHub vérifie
que les deux créent un schéma identique. En cas d'échec, la commande rend le
code 1 et un motif technique seul, par exemple
`Migration impossible (ER_ACCESS_DENIED_ERROR).` : jamais l'adresse ni le
mot de passe.

## 5. Démarrage

Démarrer le service avec la même image et les mêmes variables. Le serveur
n'applique jamais de migration lui-même.

```sh
docker run -d --name akw --restart unless-stopped --env-file ~/secrets/akw/akw.env \
  -p 127.0.0.1:3000:3000 akw-gestion:<SHA de main>
```

Le proxy HTTPS de l'hébergeur publie ensuite `https://<domaine>` vers ce
port.

**Contrôle.** `https://<domaine>/api/health` répond `200`
`{"status":"ok"}`. Un `503` `{"status":"indisponible"}` signifie que la
base ne répond pas : revoir `DATABASE_URL` et le TLS (étape 2).

## 6. Activation du principal

Le compte principal se crée une seule fois, par une invitation temporaire
de 30 minutes. La page prépare elle-même l'invitation : le jeton reste
dans la mémoire du navigateur de Cellou, seul son condensat SHA-256 est
affiché. Aucune console, aucun code à coller.

1. Ouvrir `https://<domaine>/installation` dans le navigateur où le compte
   sera créé. La page affiche « Préparer le compte principal. ». Elle doit
   être servie en HTTPS : sinon elle affiche « Ouvrez cette page en
   HTTPS » et ne prépare rien.
2. Cliquer sur « Préparer l’invitation ». La page affiche :
   - le condensat de l'invitation (64 caractères hexadécimaux), avec un
     bouton « Copier » ;
   - la commande à lancer sur le serveur,
     `node dist/authorize-activation.js <condensat>`, avec son bouton
     « Copier » ;
   - la consigne, puis le formulaire « Choisir vos identifiants. ».

   Le jeton lui-même n'est jamais affiché. Si la copie échoue, sélectionner
   le texte et le copier à la main. Ne pas recharger la page : l'invitation
   n'existe que dans ce navigateur, il faudrait recommencer.
3. Dans les 30 minutes, autoriser ce condensat par une commande ponctuelle,
   en reprenant la commande copiée :

   ```sh
   docker run --rm --env-file ~/secrets/akw/akw.env akw-gestion:<SHA de main> \
     node dist/authorize-activation.js <condensat>
   ```

   Réponse attendue : `Invitation autorisée jusqu’à <date>. Aucun jeton
   n’est affiché.`
4. Revenir à la page, saisir le nom, l'adresse e-mail et le mot de passe du
   principal (12 caractères au moins), puis valider. Ces identifiants ne
   sont saisis que dans la page, jamais dans un terminal, un document ou une
   conversation.

   Validé trop tôt, avant l'autorisation : la page le dit, garde
   l'invitation et la saisie ; lancer la commande puis valider de nouveau.
   Invitation expirée : cliquer sur « Préparer une nouvelle invitation »,
   sans recharger, puis reprendre à l'étape 3 avec le nouveau condensat.

**Contrôles.**

- L'espace de gestion s'ouvre sur le tableau de bord.
- Relancer l'autorisation avec n'importe quel condensat rend le code 1 et
  affiche :
  `Le principal est déjà initialisé. Aucune nouvelle invitation autorisée.`

## 7. Gmail

```sh
docker run --rm --env-file ~/secrets/akw/akw.env akw-gestion:<SHA de main> node dist/check-gmail.js
```

Réponse attendue : `Gmail prêt`. Sinon, le code de sortie vaut 1 et le
motif est un code, par exemple :

- `config_missing` : variable Gmail absente ;
- `smtp_auth` : mot de passe d'application refusé ;
- `smtp_timeout` : serveur Gmail injoignable.

Le mot de passe d'application se crée dans le compte Google de l'adresse
expéditrice (validation en deux étapes requise). La commande n'envoie aucun
message.

## 8. TRUST_PROXY_HOPS

AKW limite les tentatives de connexion par adresse du visiteur. Derrière un
proxy, cette adresse est dans l'en-tête `X-Forwarded-For`, que n'importe qui
peut aussi écrire. `TRUST_PROXY_HOPS` dit combien de proxys de
l'hébergement se trouvent entre Internet et AKW.

| Chemin des requêtes | Valeur |
|---|---|
| Internet → AKW, sans proxy | `0` |
| Internet → proxy HTTPS de l'hébergeur → AKW | `1` |
| Internet → CDN → proxy HTTPS → AKW | `2` |

À compter dans la documentation de l'hébergeur, ou en lui demandant.

- Une valeur trop **grande** laisse un attaquant choisir son adresse et
  contourner la limitation.
- Une valeur trop **petite** fait partager la même adresse, celle du proxy,
  à tous les visiteurs : cinq échecs de l'un bloquent la connexion pour
  tous.
- Une valeur qui n'est pas un entier empêche le démarrage.

**Contrôle.** Depuis deux réseaux différents (par exemple le Wi-Fi et le
téléphone en 4G) : cinq mauvais mots de passe depuis le premier ne bloquent
pas une connexion correcte depuis le second.

## 9. Contrôles de la section 7

Les huit contrôles de la section 7 de
[PROTOCOLE-TRAVAIL-LYNXA.md](../PROTOCOLE-TRAVAIL-LYNXA.md) sont rejoués
après la mise en service, puis après chaque mise en production. Tout point
en échec bloque la clôture.

1. `https://<domaine>/api/health` répond `200`, base comprise.
2. Une requête métier sans connexion est refusée : `curl -s -o /dev/null -w
   '%{http_code}\n' https://<domaine>/api/trpc/business.dashboard` rend
   `401`.
3. Le principal se connecte et voit le tableau de bord.
4. Un devis validé s'ouvre à l'impression avec ses totaux.
5. La réponse d'impression ne contient ni coût, ni marge, ni commission.
6. Le registre Annulations s'affiche.
7. La dernière sauvegarde date de moins de 24 heures.
8. Le certificat TLS de `<domaine>` est valide pour plus de quinze jours.

Juste après l'installation, la base est vide : les points 4 à 6 se vérifient
dès le premier devis validé, et le point 7 dès la première sauvegarde. Ils
restent ouverts jusque-là.

## 10. Retour arrière

**Application.** Chaque image porte le SHA de `main` dont elle est issue.
Revenir à la version précédente, c'est arrêter le conteneur et relancer
l'image précédente, avec les mêmes variables :

```sh
docker rm -f akw
docker run -d --name akw --restart unless-stopped --env-file ~/secrets/akw/akw.env \
  -p 127.0.0.1:3000:3000 akw-gestion:<SHA précédent>
```

**Base.** Les migrations ne se défont pas. Si la version à abandonner a
appliqué une migration, le retour arrière de la base passe par la
restauration de la sauvegarde faite à l'étape 3
([SAUVEGARDE-MYSQL.md](SAUVEGARDE-MYSQL.md)), dans une base neuve, vers
laquelle `DATABASE_URL` est ensuite repointée. Les écritures faites entre la
sauvegarde et le retour arrière sont perdues : elles sont relevées avant.

**Première installation.** Rien à préserver : arrêter le conteneur,
supprimer la base `akw` et recommencer à l'étape 1.
