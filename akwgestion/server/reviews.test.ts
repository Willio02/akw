import { describe, expect, it } from "vitest";
import { TRPCError } from "@trpc/server";
import type { AkwRecord, RecordData } from "../shared/akw";
import {
  assertConfirmed,
  resetReview,
  reviewDigest,
  sameQuoteFields,
} from "./reviews";

const data = (
  extra: Record<string, string | number | boolean | null> = {}
): RecordData => ({
  date: "2026-12-14",
  client: "Client test",
  clientAddress: "Adresse",
  activity: "Autre",
  subject: "Prestation",
  stage: "Chiffrage",
  quoteReference: "DEV-1",
  quoteDate: "2026-12-14",
  quoteVatRate: 0,
  ...extra,
});

function record(overrides: Partial<AkwRecord> = {}): AkwRecord {
  return {
    id: "00000000-0000-4000-8000-000000000001",
    kind: "affaire",
    affairId: null,
    reference: "AFF-1",
    data: data(),
    version: 1,
    archived: false,
    createdBy: 1,
    updatedBy: 1,
    createdAt: new Date("2026-12-14T00:00:00.000Z"),
    updatedAt: new Date("2026-12-14T00:00:00.000Z"),
    ...overrides,
  };
}

function line(overrides: Partial<AkwRecord> = {}): AkwRecord {
  return record({
    id: "00000000-0000-4000-8000-000000000002",
    kind: "chiffrage",
    affairId: "00000000-0000-4000-8000-000000000001",
    reference: "CH-1",
    data: {
      subject: "Article",
      quantity: 2,
      unit: "u",
      supplier: "Fournisseur",
      supplierQuote: "OFF-1",
      buyPrice: 100,
      fees: 10,
      sellPrice: 150,
    },
    ...overrides,
  });
}

describe("review helpers", () => {
  it("treats a new or reset review as draft and removes server metadata", () => {
    expect(
      resetReview({
        subject: "x",
        _reviewState: "approved",
        _reviewDigest: "bad",
      })
    ).toEqual({
      subject: "x",
      _reviewState: "draft",
    });
  });

  it("changes the affair quote fingerprint when a line is added or modified", () => {
    const affair = record();
    const first = reviewDigest(affair, [affair, line()]);
    const added = line({
      id: "00000000-0000-4000-8000-000000000003",
      reference: "CH-2",
    });
    expect(reviewDigest(affair, [affair, line(), added])).not.toBe(first);
    expect(
      reviewDigest(affair, [
        affair,
        line({ data: { ...line().data, fees: 11 } }),
      ])
    ).not.toBe(first);
  });

  it("ignores review metadata but not business content in the fingerprint", () => {
    const affair = record({
      data: { ...data(), _reviewState: "pending", _reviewDigest: "old" },
    });
    const clean = record();
    expect(reviewDigest(affair, [affair, line()])).toBe(
      reviewDigest(clean, [clean, line()])
    );
    expect(
      reviewDigest(record({ data: { ...data(), subject: "Autre objet" } }), [
        line(),
      ])
    ).not.toBe(reviewDigest(clean, [line()]));
  });

  it("covers the linked client even when two clients have identical printed details", () => {
    const first = record({
      data: data({ clientId: "00000000-0000-4000-8000-000000000010" }),
    });
    const second = record({
      data: data({ clientId: "00000000-0000-4000-8000-000000000011" }),
    });
    expect(sameQuoteFields(first.data, second.data)).toBe(false);
    expect(reviewDigest(first, [line()])).not.toBe(
      reviewDigest(second, [line()])
    );
    const approved = {
      ...first,
      data: {
        ...first.data,
        _reviewState: "approved",
        _reviewBy: "Principal",
        _reviewDate: "2026-12-14T12:00:00Z",
        _reviewDigest: reviewDigest(first, [line()]),
      },
    };
    expect(() =>
      assertConfirmed(
        {
          ...approved,
          data: { ...approved.data, clientId: second.data.clientId },
        },
        [line()]
      )
    ).toThrow(TRPCError);
  });

  it("preserves historical approval when an absent client link becomes explicitly null", () => {
    const historical = record();
    const approved = {
      ...historical,
      data: {
        ...historical.data,
        _reviewState: "approved",
        _reviewBy: "Principal",
        _reviewDate: "2026-12-14T12:00:00Z",
        _reviewDigest: reviewDigest(historical, [line()]),
      },
    };
    const normalized = {
      ...approved,
      data: { ...approved.data, clientId: null },
    };
    expect(sameQuoteFields(historical.data, normalized.data)).toBe(true);
    expect(reviewDigest(normalized, [line()])).toBe(
      reviewDigest(historical, [line()])
    );
    expect(() => assertConfirmed(normalized, [line()])).not.toThrow();
  });

  it("rejects unapproved, new, and modified approvals", () => {
    const affair = record();
    expect(() => assertConfirmed(affair, [affair, line()])).toThrow(TRPCError);
    const digest = reviewDigest(affair, [affair, line()]);
    const approved = record({
      data: {
        ...affair.data,
        _reviewState: "approved",
        _reviewDigest: digest,
        _reviewBy: "Principal",
        _reviewDate: "2026-12-14T12:00:00Z",
      },
    });
    expect(() => assertConfirmed(approved, [approved, line()])).not.toThrow();
    const changedLine = line({ data: { ...line().data, fees: 12 } });
    expect(() => assertConfirmed(approved, [approved, changedLine])).toThrow(
      TRPCError
    );
  });

  it("requires an attributed and dated decision even when the fingerprint matches", () => {
    const affair = record();
    const reviewed = record({
      data: {
        ...affair.data,
        _reviewState: "approved",
        _reviewDigest: reviewDigest(affair, [affair, line()]),
      },
    });
    expect(() => assertConfirmed(reviewed, [reviewed, line()])).toThrow(
      TRPCError
    );
    reviewed.data._reviewBy = "Principal";
    reviewed.data._reviewDate = "date incorrecte";
    expect(() => assertConfirmed(reviewed, [reviewed, line()])).toThrow(
      TRPCError
    );
  });

  it("does not let a rejected decision pass without a new submission", () => {
    const affair = record();
    const rejected = record({
      data: {
        ...affair.data,
        _reviewState: "rejected",
        _reviewDigest: reviewDigest(affair, [affair, line()]),
        _reviewReason: "Corriger le prix",
      },
    });
    expect(() => assertConfirmed(rejected, [rejected, line()])).toThrow(
      TRPCError
    );
  });
});
