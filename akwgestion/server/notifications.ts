import { eq } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { akwRecords } from "../drizzle/akwSchema";
import { akwReviewNotifications } from "../drizzle/notificationSchema";
import { FINANCE_KINDS } from "../shared/akw";
import { router, publicProcedure } from "./_core/trpc";
import { requireAccount } from "./accounts";
import { getDb } from "./db";
import { gmailConfigurationReady } from "./reviewMail";
import {
  attemptReviewNotification,
  findReviewNotification,
  notificationView,
} from "./reviewNotifications";

async function database() {
  const db = await getDb();
  if (!db)
    throw new TRPCError({
      code: "INTERNAL_SERVER_ERROR",
      message: "La base de données est indisponible.",
    });
  return db;
}

export const notificationsRouter = router({
  configuration: publicProcedure.query(({ ctx }) => {
    requireAccount(ctx.account, "team", false);
    return {
      configured: gmailConfigurationReady(),
      provider: "Gmail / Google Workspace" as const,
    };
  }),
  status: publicProcedure
    .input(z.object({ recordId: z.string().uuid() }))
    .query(async ({ ctx, input }) => {
      requireAccount(ctx.account, "all", false);
      const db = await database();
      const record = (
        await db
          .select()
          .from(akwRecords)
          .where(eq(akwRecords.id, input.recordId))
          .limit(1)
      )[0];
      if (
        !record ||
        !["affaire", "factureClient", "factureFournisseur"].includes(
          record.kind
        )
      )
        throw new TRPCError({
          code: "NOT_FOUND",
          message: "Document introuvable.",
        });
      requireAccount(
        ctx.account,
        FINANCE_KINDS.includes(record.kind) ? "finance" : "operations",
        false
      );
      if (typeof record.data._reviewSubmittedDate !== "string") return null;
      const row = await findReviewNotification(
        db,
        record.id,
        record.data._reviewSubmittedDate
      );
      return row ? notificationView(row) : null;
    }),
  retry: publicProcedure
    .input(
      z.object({
        id: z.string().regex(/^[a-f0-9]{64}$/),
        confirmUncertain: z.boolean().default(false),
      })
    )
    .mutation(async ({ ctx, input }) => {
      requireAccount(ctx.account, "team", true);
      const db = await database();
      const row = (
        await db
          .select()
          .from(akwReviewNotifications)
          .where(eq(akwReviewNotifications.id, input.id))
          .limit(1)
      )[0];
      if (!row)
        throw new TRPCError({
          code: "NOT_FOUND",
          message: "Notification introuvable.",
        });
      const view = notificationView(row);
      if (!view.canRetry)
        throw new TRPCError({
          code: "CONFLICT",
          message:
            "Cette notification ne peut pas être reprise. Rechargez son état.",
        });
      if (view.status === "uncertain" && !input.confirmUncertain)
        throw new TRPCError({
          code: "BAD_REQUEST",
          message:
            "Confirmez le risque de doublon avant de reprendre cet envoi incertain.",
        });
      try {
        const result = await attemptReviewNotification(
          db,
          row.id,
          input.confirmUncertain
        );
        if (result) return result;
      } catch {
        throw new TRPCError({
          code: "INTERNAL_SERVER_ERROR",
          message:
            "Le résultat de la notification n’est pas confirmé. Rechargez son état avant de réessayer.",
        });
      }
      throw new TRPCError({
        code: "CONFLICT",
        message:
          "Une autre tentative est en cours. Rechargez l’état de la notification.",
      });
    }),
});
