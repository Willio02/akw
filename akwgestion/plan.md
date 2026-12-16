# AKW Gestion — fonctionnement et accès

L’application remplacera les copies du classeur par une base de données commune. Elle sera accessible depuis un navigateur sur téléphone ou ordinateur. Le classeur déjà fourni reste un outil indépendant ; aucune donnée financière réelle n’est à importer à ce stade.

## Connexion et compte principal

L’utilisateur a choisi des comptes AKW avec e-mail et mot de passe, sans connexion Manus obligatoire. Les mots de passe sont hachés avec un sel individuel et scrypt côté serveur ; leur valeur brute n’est pas enregistrée en base. Les sessions utilisent des jetons aléatoires dont seul le condensat est enregistré en base, avec expiration, révocation et protection contre les requêtes intersites. La connexion seule ne donne pas accès aux données de l’entreprise si le compte est suspendu ou doit changer son mot de passe provisoire.

Un administrateur principal est créé une seule fois dans la page `/installation`, après autorisation d’une invitation temporaire à usage unique. Le 27 octobre 2026, l’utilisateur a validé cette procédure alternative : les identifiants sont choisis directement dans l’application, sans dépendre du chargement des identifiants initiaux de la plateforme. Aucun premier visiteur ne devient administrateur automatiquement, aucun mot de passe par défaut n’est admis et aucun compte existant n’est réinitialisé au redémarrage.

Le navigateur préparé pour l’utilisateur génère un jeton aléatoire de 256 bits conservé uniquement en mémoire. Seul son condensat SHA-256 est transmis à l’opérateur du projet pour autorisation en base ; aucun endpoint public ne permet d’autoriser une invitation. L’invitation expire après 30 minutes, doit être présentée avec la protection CSRF normale et est consommée atomiquement lors de la création du principal. Un verrou en base interdit la double activation et toute création supplémentaire après l’initialisation. Le mot de passe de 12 à 128 caractères est haché côté serveur ; la confirmation est vérifiée dans le formulaire. Après activation, une véritable session AKW permet d’ouvrir les données.

Le principal pourra créer les comptes de l’équipe, attribuer un rôle, suspendre un membre et réinitialiser son accès. Un mot de passe provisoire choisi dans un formulaire protégé devra être changé à la première connexion. Il n’y a pas d’inscription publique ni d’envoi d’e-mail automatique sans service de messagerie configuré. La récupération d’un compte d’équipe passe par le principal, après confirmation de l’identité du membre. Les rôles proposés sont :

- **Administrateur principal** : accès complet, gestion de l’équipe, validation financière et export des données.
- **Gestionnaire opérations** : affaires, cotations, chiffrage, devis, commandes et livraisons ; aucune validation de commission ni saisie de règlement.
- **Finance** : consultation des affaires, factures, frais, encaissements, règlements et commissions ; aucune administration des comptes.
- **Lecture seule** : consultation de tous les domaines métier, y compris des marges et des pièces financières, sans modification ni gestion de l’équipe. N’attribuer ce rôle qu’à une personne autorisée à consulter ces informations.

Les contrôles de rôle sont exécutés sur chaque opération du serveur, et pas seulement sur les boutons de l’interface. L’activation ou la suspension est relue depuis la base pour prendre effet sur les sessions existantes. Les droits affichés et les droits serveur restent concordants.

## Suivi métier partagé

Un identifiant stable relie chaque affaire aux demandes de cotation fournisseurs, aux lignes de chiffrage, au devis client, aux commandes client/fournisseur, aux livraisons et aux pièces financières. Les réceptions, livraisons et prestations peuvent être partielles et conservent leurs dates et références justificatives.

Les factures clients et fournisseurs distinguent les factures et les avoirs. Une facture accepte plusieurs règlements ; chaque paiement est affecté à une pièce identifiée et à la même affaire. Les frais sont enregistrés séparément pour ne pas compter deux fois une dépense fournisseur. Une référence ou une affectation incohérente est refusée côté serveur.

Les montants de gestion sont en GNF. Aucun taux de TVA, taux de change ou délai fiscal n’est supposé. Les taux et les coûts fiscaux non récupérables sont renseignés explicitement. L’application est un outil de suivi ; elle ne certifie pas la conformité fiscale d’une facture et ne réalise aucun virement bancaire.

La commission de l’apporteur de marché est paramétrée par affaire : montant fixe, pourcentage du CA HT net ou pourcentage de la marge avant commission, avec une base proportionnelle minimale de zéro. L’accord et la condition de paiement sont conservés. La commission calculée reste distincte du montant cumulé validé et du montant payé. La validation financière appartient au principal ou au rôle Finance ; une commission calculée ne devient jamais automatiquement payable.

Le tableau de bord sépare CA HT, coûts retenus, marge avant/après commission, créances clients, dettes fournisseurs et trésorerie réelle. Les résultats restent provisoires tant que les factures et coûts de l’affaire ne sont pas complets. Les frais généraux non affectés et les impôts hors coûts saisis ne sont pas inclus dans la marge de gestion.

## Partage, traçabilité et justificatifs

Les données sont enregistrées dans la base MySQL gérée du projet, commune à tous les membres autorisés. Une modification vérifie la version du document : si un autre membre l’a modifié entre-temps, l’application refuse l’écrasement et demande un rechargement. Une actualisation régulière des listes présente les données partagées sans promettre un fonctionnement hors connexion.

Les créations, modifications, validations et changements de droits sont attribués à l’utilisateur et horodatés dans un journal. Les pièces ayant des liens comptables sont archivées ou corrigées avec traçabilité, plutôt que supprimées sans contrôle. Un export de gestion permet de conserver une copie des données ; il ne constitue pas une garantie de restauration automatique.

Les liens vers les justificatifs peuvent être conservés. Le téléversement éventuel de fichiers privés exige une autorisation serveur et une limite de taille ; leur téléchargement doit lui aussi contrôler l’accès. Les fichiers ne seront pas rendus volontairement publics pour contourner un problème de stockage.

## Organisation technique

Le modèle préparé utilise React, TypeScript, Tailwind, Express, tRPC et Drizzle. Les contrôles et calculs critiques sont côté serveur ; aucune donnée métier n’est seulement stockée dans le navigateur.

- `client/src/pages/` : accueil/connexion, tableau de bord, listes métier, détail d’une affaire et équipe.
- `client/src/components/` : navigation responsive, formulaires, tableaux et états d’attente/erreur.
- `shared/` : types, constantes métier et fonctions de calcul partagées sans secrets.
- `server/` : procédures métier, autorisations, calculs, journal et accès aux données.
- `drizzle/` : tables et migrations additives des membres, affaires et documents liés.
- `client/public/manus-routes.json` : déclaration synchronisée des pages.

Le serveur fournit également le frontend en production. Les migrations sont finies et traçables ; développement et publication utilisent la même base. Aucun compte fictif, mot de passe prédéfini ni transaction financière de démonstration n’est créé dans les données partagées.

## Direction visuelle

Trois directions envisagées : atelier industriel éditorial — probabilité 0,070 ; registre de gestion suisse — probabilité 0,027 ; interface portuaire sobre — probabilité 0,067. La direction retenue est **atelier industriel éditorial**, cohérente avec les couleurs des documents AKW déjà préparés.

**Mouvement** : modernisme industriel et signalétique d’atelier. **Principes** : hiérarchie lisible, priorité aux informations utiles, statuts explicites et espace de travail calme. **Couleurs** : bleu nuit pour la structure et la confiance, pétrole pour l’action, blanc cassé pour la lecture ; l’ambre et le rouge sont réservés aux alertes. **Couleur signature** : pétrole AKW `#147D78`.

**Disposition** : navigation latérale étroite sur ordinateur et tiroir sur téléphone ; espace de travail large, organisé autour de listes et du dossier d’affaire plutôt qu’une mosaïque centrale. **Signatures** : repères de progression, filet pétrole et montants alignés. **Interaction** : actions contextualisées, confirmation des opérations sensibles, erreurs utiles et conservation de la saisie en cas d’échec. **Animation** : transitions discrètes de 120–180 ms, respect de la réduction de mouvement, aucune animation décorative.

**Typographie** : titres Manrope, texte Source Sans 3, chiffres tabulaires pour les montants ; échelle compacte mais lisible sur mobile. **Marque** : AKW Gestion, un point commun pour suivre chaque marché ; précise, fiable, opérationnelle. **Voix** : « Créer une affaire » et « Vérifier le règlement », sans promesse de résultat financier. **Logotype** : monogramme AKW angulaire avec repère de progression, utilisé comme marque d’application et non comme logo juridique officiellement adopté. Pas d’illustrations décoratives dans cet outil interne.

## Déroulement de réalisation

Après validation du plan et du mode de connexion : formaliser les résultats à livrer dans `TODO.md`, réaliser les tables et migrations, relier authentification/rôles, formulaires et calculs, puis vérifier l’implémentation et enregistrer une version du projet. La publication et la disponibilité effective d’une adresse permanente seront confirmées séparément ; un aperçu ou une version enregistrée ne sera pas présenté comme un service publié.

Le choix e-mail et mot de passe puis l’activation sécurisée directement dans l’application ont été confirmés le 27 octobre 2026. L’utilisateur a créé le compte principal dans le navigateur préparé ; sa session active, l’accès au tableau de bord et la gestion de l’équipe ont été vérifiés, sans lire son mot de passe. Les mots de passe ne doivent jamais être transmis dans la conversation, le code, Git ou les journaux. Les anciennes déclarations d’identifiants initiaux sont désormais inutiles ; les comptes restent persistés en base et ne dépendent pas de ces variables. La publication d’une adresse permanente pour l’équipe reste une étape distincte.
