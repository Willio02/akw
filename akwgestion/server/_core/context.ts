import type { CreateExpressContextOptions } from "@trpc/server/adapters/express";
import type { User } from "../../drizzle/schema";
import type { AccountView } from "@shared/akw";
import { authenticateContext, type AuthSessionContext } from "../accounts";

export type TrpcContext = {
  req: CreateExpressContextOptions["req"];
  res: CreateExpressContextOptions["res"];
  // Kept for starter compatibility; AKW authentication never populates the Manus user.
  user: User | null;
  account: AccountView | null;
  csrf: string;
  authSession?: AuthSessionContext | null;
};

export async function createContext(
  opts: CreateExpressContextOptions
): Promise<TrpcContext> {
  const auth = await authenticateContext(opts.req, opts.res);
  return {
    req: opts.req,
    res: opts.res,
    user: null,
    account: auth.account,
    csrf: auth.csrf,
    authSession: auth.session,
  };
}
