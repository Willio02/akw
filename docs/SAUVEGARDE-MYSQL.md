# Sauvegarde MySQL vérifiée avant toute migration — AKW

Équivalent MySQL de la section 9 de
[PROTOCOLE-TRAVAIL-LYNXA.md](../PROTOCOLE-TRAVAIL-LYNXA.md), pour la base
d'AKW Gestion sur le nouvel hébergement. Les garanties sont les mêmes :

- une migration sans sauvegarde restaurable est une opération sans retour
  arrière, elle n'a pas lieu ;
- **Cellou exécute, l'agent écrit.** L'agent n'a aucun accès à la production.
  Il peut écrire ou corriger ce document et les commandes, il ne les lance
  pas ;
- aucune chaîne de connexion, aucun mot de passe n'apparaît dans ce document,
  dans un rapport, un commentaire de PR, un journal ou un historique de shell.

Cette procédure ne vise pas la base Manus, qui reste interdite.

Les commandes sont écrites pour un shell POSIX (Git Bash sous Windows,
macOS, Linux). Elles supposent les clients `mysql` et `mysqldump` de la même
version majeure que le serveur de production.

Les accès d'abord, puis cinq étapes, dans cet ordre : les dumps, le comptage,
la restauration, le stockage, le rangement.

## 1. Les accès

Ils vivent dans un fichier d'options MySQL dédié,
`~/secrets/akw/prod.cnf`, en droits `600`. Cellou le remplit lui-même ; le
modèle ci-dessous ne contient que des emplacements à remplacer :

```ini
[client]
host=<hôte>
port=<port>
user=<utilisateur de sauvegarde>
password=<mot de passe>
ssl-mode=REQUIRED
```

```sh
chmod 700 ~/secrets ~/secrets/akw
chmod 600 ~/secrets/akw/prod.cnf
```

Sous Windows, `chmod` est sans effet réel : restreindre le fichier au seul
compte de Cellou avec `icacls`, par exemple
`icacls %USERPROFILE%\secrets\akw\prod.cnf /inheritance:r /grant:r "%USERNAME%:F"`.

Le fichier est toujours passé par `--defaults-extra-file`, **en première
option**. Le mot de passe n'est jamais écrit sur la ligne de commande (`-p…`),
jamais exporté dans une variable (`MYSQL_PWD`), jamais affiché.

```sh
CNF=~/secrets/akw/prod.cnf
BASE=<nom de la base>
```

Aucun `set -x`, aucun `cat` ni `echo` du fichier d'options pendant toute
l'opération. L'utilisateur de sauvegarde n'a besoin que de la lecture
(`SELECT`, `SHOW VIEW`, `TRIGGER`, `EVENT`, `LOCK TABLES`).

Relever la version du serveur, utile à l'étape 4 :

```sh
mysql --defaults-extra-file="$CNF" -N -B -e 'SELECT VERSION()'
```

### Connexion de l'application : TLS vérifié

Les clients `mysql` et `mysqldump` lisent `ssl-mode` dans le fichier
d'options ci-dessus. L'application, elle, se connecte par `DATABASE_URL`,
avec le pilote mysql2. Celui-ci refuse l'authentification
`caching_sha2_password` de MySQL 8 sur une connexion sans TLS
(`PUBLIC_KEY_RETRIEVAL_NOT_ALLOWED`) :

- **production** : TLS avec vérification du certificat et du nom du serveur. Cellou
  ajoute `?ssl=%7B%22rejectUnauthorized%22%3Atrue%2C%22verifyIdentity%22%3Atrue%7D` à la fin de
  `DATABASE_URL` (soit `ssl={"rejectUnauthorized":true,"verifyIdentity":true}`) ;
- `allowPublicKeyRetrieval=true` est réservé au poste local et au contrôle
  GitHub, sur des bases jetables. **Jamais en production.**

## 2. Les dumps

Deux dumps, le schéma puis les données, pris dans une transaction cohérente
(`--single-transaction`, tables InnoDB) sans bloquer l'application.

```sh
D=~/Sauvegardes-Lynxa/akw/$(date +%Y-%m-%d)
mkdir -p "$D"
chmod 700 ~/Sauvegardes-Lynxa ~/Sauvegardes-Lynxa/akw "$D"
cd "$D"

COMMUN="--single-transaction --set-gtid-purged=OFF --hex-blob \
  --default-character-set=utf8mb4 --no-tablespaces"

mysqldump --defaults-extra-file="$CNF" $COMMUN \
  --no-data --routines --triggers --events \
  "$BASE" > schema.sql

mysqldump --defaults-extra-file="$CNF" $COMMUN \
  --no-create-info --skip-triggers \
  "$BASE" > data.sql

chmod 600 schema.sql data.sql
sha256sum schema.sql data.sql | tee sommes.txt
```

- `--set-gtid-purged=OFF` : le dump ne réécrit pas l'historique GTID de la
  base où il sera rejoué.
- `--hex-blob` : les colonnes binaires et JSON sortent sans altération.
- `--no-tablespaces` : évite le privilège `PROCESS`, souvent absent sur un
  hébergement géré.

Les comptes et leurs droits ne sont pas dans ces dumps. Ils sont recréés par
l'hébergeur ; ce n'est pas une donnée d'AKW.

Les deux sommes de contrôle sont reportées dans le rapport.

## 3. Le comptage de référence

Il se fait **juste après les dumps**, sur la production, pour que les deux
mesures portent sur le même état. Il compte chaque table avec `COUNT(*)` :
la colonne `TABLE_ROWS` d'`information_schema` n'est qu'une estimation sous
InnoDB et ne sert pas de preuve.

La requête qui fabrique le comptage :

```sh
cat > "$D/generer-comptage.sql" <<'EOF'
SELECT CONCAT('SELECT ''', table_name, ''', COUNT(*) FROM `',
              table_name, '`;')
FROM information_schema.tables
WHERE table_schema = DATABASE()
  AND table_type = 'BASE TABLE'
ORDER BY table_name;
EOF
```

Puis le comptage lui-même :

```sh
mysql --defaults-extra-file="$CNF" -N -B "$BASE" < generer-comptage.sql > comptage.sql
mysql --defaults-extra-file="$CNF" -N -B "$BASE" < comptage.sql > comptage-production.txt
chmod 600 comptage.sql comptage-production.txt
```

Le résultat, une ligne par table avec son nombre de lignes, reste à côté des
dumps.

## 4. La preuve de restauration

Un fichier non restauré n'est pas une sauvegarde, c'est un espoir.

La restauration se fait dans un serveur MySQL **local et jetable**, de la même
version majeure que la production (relevée à l'étape 1), jamais dans une base
existante. Par exemple avec Docker, écoutant sur la seule interface locale :

```sh
docker run -d --rm --name akw-restauration \
  -e MYSQL_ALLOW_EMPTY_PASSWORD=yes \
  -p 127.0.0.1:3307:3306 \
  mysql:<version majeure de la production>
```

Ce serveur ne contient rien d'autre et disparaît à la fin ; il n'écoute pas
sur le réseau. Attendre qu'il réponde :

```sh
until mysql -h 127.0.0.1 -P 3307 -u root -e 'SELECT 1' >/dev/null 2>&1; do sleep 2; done
```

Vérifier les fichiers, puis restaurer :

```sh
cd "$D"
sha256sum -c sommes.txt

LOCAL="-h 127.0.0.1 -P 3307 -u root --default-character-set=utf8mb4"
mysql $LOCAL -e "CREATE DATABASE akw_restauration CHARACTER SET utf8mb4"
mysql $LOCAL akw_restauration < schema.sql
mysql $LOCAL akw_restauration < data.sql
```

Le client `mysql` en mode lot s'arrête à la première erreur et rend un code
non nul : une restauration qui se termine sans message est complète. MySQL
n'annule pas un schéma déjà créé : après la moindre erreur, le conteneur est
détruit et la restauration reprend de zéro, jamais d'une base à moitié
remplie.

Le même comptage est rejoué sur la base restaurée, et les deux tableaux sont
comparés ligne à ligne :

```sh
mysql $LOCAL -N -B akw_restauration < comptage.sql > comptage-restauration.txt
diff comptage-production.txt comptage-restauration.txt && echo "Comptages identiques."
```

Un écart expliqué par une écriture survenue entre le dump et le comptage est
admis, et l'explication est écrite. Un écart non expliqué invalide la
sauvegarde, et la migration n'a pas lieu.

Le résultat du `diff` est joint au rapport. Le serveur jetable est ensuite
détruit :

```sh
docker stop akw-restauration
rm -f comptage-restauration.txt
```

## 5. Les fichiers du stockage

AKW ne stocke **aucun fichier**. Les pièces (justificatifs, bons de commande,
factures, preuves de paiement) sont des **liens** saisis dans des champs de
type `url` (`akwgestion/shared/akw.ts`, champs `attachment`), conservés dans
la base et donc dans `data.sql`. Les fichiers eux-mêmes vivent chez leur
hébergeur d'origine et ne font pas partie de cette sauvegarde.

Le module `akwgestion/server/storage.ts` hérité de Manus n'est appelé que par
`server/_core/imageGeneration.ts`, que n'utilise aucun écran d'AKW.

Le rapport de sauvegarde le dit explicitement : « Aucun fichier stocké par
AKW ; liens conservés dans data.sql. » Si un jour AKW se met à stocker des
fichiers, cette section est réécrite avant la migration suivante.

## 6. Rangement

Les dumps restent dans `~/Sauvegardes-Lynxa/akw/`, hors de tout dépôt, en
droits `700` sur `~/Sauvegardes-Lynxa`, `700` sur `akw`, `700` sur le dossier
daté et `600` sur les fichiers (sous Windows, mêmes restrictions par
`icacls`). Un dump contient toutes les données clients en clair : il n'entre
jamais dans un dépôt, même privé, même ignoré par `.gitignore`. Il n'est
jamais transmis à l'agent.

Le fichier `~/secrets/akw/prod.cnf` n'est jamais rangé avec les dumps.

Une migration appliquée sans ces étapes est une infraction au protocole, même
si elle réussit.
