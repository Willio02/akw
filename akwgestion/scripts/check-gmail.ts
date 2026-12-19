// node dist/check-gmail.js : vérifie la connexion SMTP de l'adresse Gmail
// configurée, sans envoyer de message. Jamais lancée par le serveur.
import "dotenv/config";
import { verifyGmailConnection } from "../server/reviewMail";
import { fail } from "./ops-errors";

try {
  const result = await verifyGmailConnection();
  if (result.ok) console.log("Gmail prêt");
  else fail(`Gmail échec ${result.errorCode ?? "unknown"}`);
} catch (error) {
  fail("Gmail échec", error);
}
