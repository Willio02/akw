import { router } from "./_core/trpc";
import { authRouter } from "./accounts";
import { businessRouter } from "./business";
import { documentsRouter } from "./documents";
import { notificationsRouter } from "./notifications";
import { partiesRouter } from "./parties";
import { catalogRouter } from "./catalog";

export const appRouter = router({
  auth: authRouter,
  business: businessRouter,
  documents: documentsRouter,
  notifications: notificationsRouter,
  parties: partiesRouter,
  catalog: catalogRouter,
});
export type AppRouter = typeof appRouter;
