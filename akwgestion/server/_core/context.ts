import type { CreateExpressContextOptions } from "@trpc/server/adapters/express";
import type { AccountView } from "@shared/akw";
import { authenticateContext, type AuthSessionContext } from "../accounts";

export type TrpcContext = {
  req: CreateExpressContextOptions["req"];
  res: CreateExpressContextOptions["res"];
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
    account: auth.account,
    csrf: auth.csrf,
    authSession: auth.session,
  };
}
