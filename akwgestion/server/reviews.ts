import { createHash } from "node:crypto";
import { TRPCError } from "@trpc/server";
import {
  QUOTE_FIELDS,
  reviewState,
  type ReviewState,
} from "../shared/documents";
import type { AkwRecord, RecordData } from "../shared/akw";

const REVIEW_PREFIX = "_review";

function withoutReview(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(withoutReview);
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .filter(([key]) => !key.startsWith(REVIEW_PREFIX))
        .sort(([left], [right]) => left.localeCompare(right))
        .map(([key, entry]) => [key, withoutReview(entry)])
    );
  }
  return value;
}

function canonical(value: unknown): string {
  return JSON.stringify(withoutReview(value));
}

function quoteLinePayload(line: AkwRecord) {
  return {
    id: line.id,
    reference: line.reference,
    data: withoutReview(line.data),
  };
}

function payload(record: AkwRecord, all: AkwRecord[]) {
  if (record.kind === "affaire") {
    // Older quotes have no directory link; empty links preserve their digest.
    const quoteData = Object.fromEntries(
      QUOTE_FIELDS.filter(
        key => key !== "clientId" || Boolean(record.data.clientId)
      ).map(key => [key, withoutReview(record.data[key])])
    );
    const lines = all
      .filter(
        line =>
          !line.archived &&
          line.kind === "chiffrage" &&
          line.affairId === record.id
      )
      .map(quoteLinePayload)
      .sort((left, right) => left.id.localeCompare(right.id));
    return {
      kind: record.kind,
      id: record.id,
      reference: record.reference,
      data: quoteData,
      lines,
    };
  }
  return {
    kind: record.kind,
    id: record.id,
    reference: record.reference,
    data: withoutReview(record.data),
  };
}

export function reviewDigest(record: AkwRecord, all: AkwRecord[]): string {
  return createHash("sha256")
    .update(canonical(payload(record, all)), "utf8")
    .digest("hex");
}

export function resetReview(data: RecordData): RecordData {
  const clean = Object.fromEntries(
    Object.entries(data).filter(([key]) => !key.startsWith(REVIEW_PREFIX))
  ) as RecordData;
  return { ...clean, _reviewState: "draft" };
}

export function currentReviewState(
  record: Pick<AkwRecord, "data">
): ReviewState {
  return reviewState(record);
}

export function assertConfirmed(record: AkwRecord, all: AkwRecord[]): void {
  if (record.kind === "affaire" && record.data._quoteCancelled === true) {
    throw new TRPCError({
      code: "FORBIDDEN",
      message:
        "Le devis est annulé et ne peut plus être utilisé comme pièce confirmée.",
    });
  }
  const author = record.data._reviewBy;
  const decidedAt = record.data._reviewDate;
  if (
    reviewState(record) !== "approved" ||
    typeof author !== "string" ||
    !author.trim() ||
    typeof decidedAt !== "string" ||
    !/^\d{4}-\d{2}-\d{2}T/.test(decidedAt) ||
    !Number.isFinite(Date.parse(decidedAt))
  ) {
    throw new TRPCError({
      code: "FORBIDDEN",
      message:
        "La pièce doit être validée par le principal avant cette opération.",
    });
  }
  const digest =
    typeof record.data._reviewDigest === "string"
      ? record.data._reviewDigest
      : "";
  if (!digest || digest !== reviewDigest(record, all)) {
    throw new TRPCError({
      code: "FORBIDDEN",
      message:
        "La validation de cette pièce n’est plus valable : soumettez-la à nouveau.",
    });
  }
}

export function stripReview(data: RecordData): RecordData {
  return Object.fromEntries(
    Object.entries(data).filter(([key]) => !key.startsWith(REVIEW_PREFIX))
  ) as RecordData;
}

export function sameQuoteFields(left: RecordData, right: RecordData): boolean {
  const normalize = (value: RecordData[string]) =>
    value === undefined || value === null || value === "" ? null : value;
  return QUOTE_FIELDS.every(
    key => normalize(left[key]) === normalize(right[key])
  );
}

export function sameBusinessData(left: RecordData, right: RecordData): boolean {
  return canonical(stripReview(left)) === canonical(stripReview(right));
}
