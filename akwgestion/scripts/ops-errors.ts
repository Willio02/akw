import { OperatorRefusal } from "../server/operatorRefusal";

// Motif d'échec affichable par les commandes d'exploitation : seulement un
// code technique (ECONNREFUSED, ER_ACCESS_DENIED_ERROR, ...), jamais le texte
// de l'erreur, qui peut contenir une adresse, un utilisateur ou une requête.
export function failureReason(error: unknown): string {
  let current: unknown = error;
  for (let depth = 0; depth < 5 && current; depth++) {
    const code = (current as { code?: unknown }).code;
    if (typeof code === "string" && /^[A-Z][A-Z0-9_]{1,63}$/.test(code))
      return code;
    current = (current as { cause?: unknown }).cause;
  }
  return "erreur inconnue";
}

/**
 * Termine la commande en échec, code 1. Un refus métier connu
 * (OperatorRefusal) est affiché tel quel ; sinon un message fixe et le seul
 * code de l'erreur.
 */
export function fail(message: string, error?: unknown): void {
  process.exitCode = 1;
  if (error instanceof OperatorRefusal) {
    console.error(error.message);
    return;
  }
  const reason = error === undefined ? "" : ` (${failureReason(error)})`;
  console.error(`${message}${reason}. Aucun identifiant n’est affiché.`);
}
