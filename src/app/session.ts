import { cookies } from "next/headers";
import { SESSION_LIFETIME_MS, type Account } from "../server/app.ts";
import { getApp } from "../server/runtime.ts";

const COOKIE = "session";

export async function readSessionToken(): Promise<string | undefined> {
  return (await cookies()).get(COOKIE)?.value;
}

export async function writeSessionToken(token: string): Promise<void> {
  (await cookies()).set(COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: SESSION_LIFETIME_MS / 1000,
  });
}

export async function clearSessionToken(): Promise<void> {
  (await cookies()).delete(COOKIE);
}

/** The signed-in account for this request, or null. */
export async function currentAccount(): Promise<Account | null> {
  return getApp().currentAccount(await readSessionToken());
}
