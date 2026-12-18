import { eq, sql } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import { akwDocumentSequences } from "../drizzle/numberingSchema";
import { akwRecords } from "../drizzle/akwSchema";
import { getDb } from "./db";
import {
  formatDocumentReference,
  referenceYear,
  type DocumentSeries,
} from "../shared/numbering";

type Db = NonNullable<Awaited<ReturnType<typeof getDb>>>;
type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

// Call only inside the same transaction that inserts the numbered document.
export async function allocateReference(
  tx: Tx,
  series: DocumentSeries,
  date?: string
): Promise<string> {
  const year = referenceYear(date);
  const id = `${series}-${year}`;
  await tx
    .insert(akwDocumentSequences)
    .values({ id, value: 0 })
    .onDuplicateKeyUpdate({ set: { id: sql`${akwDocumentSequences.id}` } });
  const counter = (
    await tx
      .select()
      .from(akwDocumentSequences)
      .where(eq(akwDocumentSequences.id, id))
      .limit(1)
      .for("update")
  )[0];
  if (!counter)
    throw new TRPCError({
      code: "INTERNAL_SERVER_ERROR",
      message: "Compteur de documents indisponible.",
    });

  let value = counter.value;
  // Bootstrap from existing numbers, archives included. This also honours legacy
  // references entered before automatic numbering; nothing existing is renamed.
  if (value === 0) {
    const prefix = `${series}-AKW-${year}-`;
    // Lecture simple, sans FOR UPDATE : le verrou du compteur (ci-dessus)
    // suffit à sérialiser les allocations de cette série et de cette année.
    // Un FOR UPDATE ici verrouillait toutes les lignes parcourues, dont
    // l'affaire déjà verrouillée par une autre transaction qui attend le
    // compteur : interblocage (ER_LOCK_DEADLOCK).
    const existing = await tx
      .select({ reference: akwRecords.reference, data: akwRecords.data })
      .from(akwRecords)
      .where(
        sql`${akwRecords.reference} like ${prefix + "%"} or json_unquote(json_extract(${akwRecords.data}, '$.quoteReference')) like ${prefix + "%"} or json_unquote(json_extract(${akwRecords.data}, '$.receipt')) like ${prefix + "%"}`
      );
    const pattern = new RegExp(`^${prefix}(\\d{4,})$`, "i");
    for (const record of existing) {
      for (const reference of [
        record.reference,
        record.data.quoteReference,
        record.data.receipt,
      ]) {
        const match =
          typeof reference === "string" ? pattern.exec(reference) : null;
        if (match) value = Math.max(value, Number(match[1]));
      }
    }
  }
  if (!Number.isSafeInteger(value) || value >= 2147483646)
    throw new TRPCError({
      code: "CONFLICT",
      message: "La série de numérotation est épuisée.",
    });
  const next = value + 1;
  await tx
    .update(akwDocumentSequences)
    .set({ value: next })
    .where(eq(akwDocumentSequences.id, id));
  return formatDocumentReference(series, year, next);
}
