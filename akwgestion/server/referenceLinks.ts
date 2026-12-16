import { eq } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import { z } from "zod";
import type { getDb } from "./db";
import type { RecordData, RecordKind } from "../shared/akw";
import { partyBinding } from "../shared/parties";
import { akwClients, akwSuppliers } from "../drizzle/partySchema";
import { akwArticles } from "../drizzle/catalogSchema";

type Db = NonNullable<Awaited<ReturnType<typeof getDb>>>;
type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
const uuid = z.string().uuid();
const bad = (message: string): never => {
  throw new TRPCError({ code: "BAD_REQUEST", message });
};

// Check only new links under the document transaction. Existing links are stable
// snapshots: editing/archiving a master entry never changes a saved document.
export async function validateReferenceLinks(
  tx: Tx,
  kind: RecordKind,
  data: RecordData,
  previous?: RecordData
) {
  for (const key of ["clientId", "supplierId", "articleId"]) {
    const value = data[key];
    if (
      value !== undefined &&
      value !== null &&
      value !== "" &&
      !uuid.safeParse(value).success
    )
      bad("La référence de fiche ou d’article est invalide.");
  }
  const binding = partyBinding(kind, data);
  if (binding) {
    const opposite = binding.idKey === "clientId" ? "supplierId" : "clientId";
    if (data[opposite])
      bad("Choisissez une fiche dans le bon répertoire client ou fournisseur.");
    const id = data[binding.idKey];
    if (typeof id === "string" && id && id !== previous?.[binding.idKey]) {
      const table = binding.type === "client" ? akwClients : akwSuppliers;
      const [row] = await tx
        .select()
        .from(table)
        .where(eq(table.id, id))
        .limit(1)
        .for("update");
      if (!row || row.archived)
        bad(
          "Cette fiche est introuvable ou archivée. Choisissez une fiche active du bon répertoire."
        );
    }
  }
  const articleId = data.articleId;
  if (
    (kind === "cotation" || kind === "chiffrage") &&
    typeof articleId === "string" &&
    articleId &&
    articleId !== previous?.articleId
  ) {
    const [row] = await tx
      .select()
      .from(akwArticles)
      .where(eq(akwArticles.id, articleId))
      .limit(1)
      .for("update");
    if (!row || row.archived)
      bad(
        "Cet article est introuvable ou archivé. Choisissez un article actif du catalogue."
      );
  }
}
