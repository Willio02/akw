// node dist/migrate.js : applique les migrations de drizzle/ avec le
// migrateur de drizzle-orm, sans drizzle-kit. Même table de suivi que
// drizzle-kit migrate (__drizzle_migrations) : une migration déjà appliquée,
// par l'une ou l'autre commande, n'est jamais rejouée. Jamais lancée par le
// serveur.
import "dotenv/config";
import path from "node:path";
import { drizzle } from "drizzle-orm/mysql2";
import { migrate } from "drizzle-orm/mysql2/migrator";
import { createConnection, type Connection } from "mysql2/promise";
import { fail } from "./ops-errors";

// scripts/migrate.ts et dist/migrate.js sont tous deux à un niveau sous la
// racine de l'application, où se trouve drizzle/.
const migrationsFolder = path.resolve(import.meta.dirname, "..", "drizzle");

async function appliedCount(connection: Connection): Promise<number> {
  try {
    const [rows] = await connection.query(
      "SELECT COUNT(*) AS n FROM `__drizzle_migrations`"
    );
    return Number((rows as Array<{ n: number }>)[0].n);
  } catch (error) {
    if ((error as { code?: string }).code === "ER_NO_SUCH_TABLE") return 0;
    throw error;
  }
}

async function run() {
  const url = process.env.DATABASE_URL;
  if (!url) return fail("Migration impossible : DATABASE_URL absente");
  let connection: Connection | undefined;
  try {
    connection = await createConnection(url);
    const before = await appliedCount(connection);
    await migrate(drizzle(connection), { migrationsFolder });
    const after = await appliedCount(connection);
    console.log(
      `Migrations : ${after - before} appliquée(s), ${after} en place au total.`
    );
  } catch (error) {
    fail("Migration impossible", error);
  } finally {
    await connection?.end().catch(() => undefined);
  }
}

await run();
