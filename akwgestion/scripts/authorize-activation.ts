// node dist/authorize-activation.js <condensat> : autorise pendant 30 min
// l'invitation d'activation du principal dont le navigateur a affiché le
// condensat SHA-256. Jamais lancée par le serveur.
import "dotenv/config";
import { authorizeActivationDigest } from "../server/activation";
import { getDb } from "../server/db";
import { fail } from "./ops-errors";

async function run() {
  const digest = process.argv[2];
  try {
    if (!digest || !/^[a-f0-9]{64}$/.test(digest))
      return fail(
        "Condensat requis : 64 caractères hexadécimaux, affichés par la page d’installation"
      );
    if (!process.env.DATABASE_URL)
      return fail("Autorisation impossible : DATABASE_URL absente");
    const result = await authorizeActivationDigest(digest);
    console.log(
      `Invitation autorisée jusqu’à ${result.expiresAt}. Aucun jeton n’est affiché.`
    );
  } catch (error) {
    fail("L’invitation n’a pas pu être autorisée", error);
  } finally {
    const db = await getDb();
    if (db) await db.$client.end();
  }
}

await run();
