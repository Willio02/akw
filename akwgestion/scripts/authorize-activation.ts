import { authorizeActivationDigest } from "../server/activation";
import { getDb } from "../server/db";
async function run() {
  try {
    const digest = process.argv[2];
    if (!digest) throw new Error("Condensat requis.");
    console.log(await authorizeActivationDigest(digest));
  } catch {
    console.error(
      "L’invitation n’a pas pu être autorisée. Aucun jeton ou identifiant n’est affiché."
    );
    process.exitCode = 1;
  } finally {
    const db = await getDb();
    if (db) await db.$client.end();
  }
}
void run();
