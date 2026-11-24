import { redirect } from "next/navigation";
import type { Account, AccountStatus } from "../server/app.ts";
import { currentAccount } from "./session.ts";

const homeOf: Record<AccountStatus, string> = {
  "needs-profile": "/onboarding",
  "awaiting-parent": "/locked",
  active: "/",
  waitlisted: "/waitlist",
};

/**
 * The signed-in account, guaranteed to be in the given status. Anyone else
 * is sent to the page that fits their own status, or to sign-in.
 */
export async function requireAccount(status: AccountStatus): Promise<Account> {
  const account = await currentAccount();
  if (!account) redirect("/sign-in");
  if (account.status !== status) redirect(homeOf[account.status]);
  return account;
}
