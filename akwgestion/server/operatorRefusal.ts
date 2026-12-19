/**
 * Refus métier connu d'une opération d'exploitation (par exemple « le
 * principal est déjà initialisé »). Son texte est écrit par AKW et ne contient
 * ni identifiant, ni adresse, ni requête : les commandes d'exploitation
 * peuvent l'afficher tel quel. Toute autre erreur ne montre que son code.
 */
export class OperatorRefusal extends Error {
  constructor(message: string) {
    super(message);
    this.name = "OperatorRefusal";
  }
}
