# Hypothèses écartées

Section 6 de [PROTOCOLE-TRAVAIL-LYNXA.md](../PROTOCOLE-TRAVAIL-LYNXA.md) :
chaque hypothèse écartée est écrite ici, avec la preuve qui l'écarte, pour
qu'elle ne soit pas réexaminée plus tard.

La plus récente en haut.

---

## 2026-12-18 — `check-vat.py` : « l'application présélectionne un taux de TVA »

**Symptôme.** `akwgestion/scripts/check-vat.py` échoue. Le script vérifie
notamment que le sélecteur de TVA est vide à l'ouverture
(`assert select.input_value() == ''`, ligne 21). Un échec à cet endroit
pouvait laisser croire que l'application choisit un taux à la place de
l'utilisateur.

**Hypothèse écartée.** L'application ne présélectionne aucun taux de TVA.

**Preuve.**

- `akwgestion/client/src/akw/VatChoice.tsx`, ligne 52 : la valeur affichée est
  `""` tant qu'aucun taux numérique n'est fourni ; ligne 63, la première
  option est `Choisir Oui ou Non…`, de valeur vide ; aucune valeur par défaut
  n'est passée à `onChange`. Le texte d'aide (lignes 73-74) le dit : « Aucun
  choix n'est appliqué sans votre sélection. »
- Relevé de Claude, en exécutant le script : au passage de `vat-client` vers
  `vat-supplier`, le champ vaut `'0'` à la première lecture, puis `''` après
  500 ms. Avec cette attente, le script réussit à 390 et à 1280 px. L'échec
  vient donc du script, qui lit l'écran trop tôt, avant que React ait rendu le
  nouvel état.

Dans le script, les lectures qui n'attendent pas le rendu sont :

- ligne 21, après `setDirectoryMode(mode)` : `wait_for()` rend la main dès
  qu'un `#field-vatRate` existe, y compris celui du mode précédent
  (`vat-client` puis `vat-supplier` utilisent le même identifiant), qui porte
  encore la valeur `0` choisie juste avant ;
- lignes 25 et 31 : `totals.inner_text()` est lu juste après
  `select_option`, sans attendre le nouveau total.

**Conclusion.** Le défaut est dans le script, pas dans l'application. Ne pas
corriger `VatChoice` pour faire passer ce script. Le script n'a pas été
corrigé : ce sera un travail séparé, avec son propre test.

**Limite.** Le relevé n'a pas été refait sur le poste de Cellou, où Python et
Playwright ne sont pas installés.

### Même famille, cause non démontrée : `check-submissions.py`

`akwgestion/scripts/check-submissions.py` est instable lui aussi, **y compris
sur `main`**. Il n'est donc pas lié au travail en cours. Sa cause n'est pas
encore démontrée : la ressemblance avec `check-vat.py` (lecture de
`input_value()` juste après un changement d'état, lignes 19, 23, 27, 38, 55)
est une piste, pas une preuve. Aucune hypothèse n'est écartée ni retenue pour
ce script tant que l'échec n'a pas été reproduit et expliqué.
