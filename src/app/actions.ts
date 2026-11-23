"use server";

import { redirect } from "next/navigation";
import { getApp } from "../server/runtime.ts";
import {
  clearSessionToken,
  readSessionToken,
  writeSessionToken,
} from "./session.ts";

export async function requestLink(form: FormData): Promise<void> {
  const result = await getApp().requestSignInLink(String(form.get("email") ?? ""));
  redirect(result.ok ? "/sign-in/sent" : "/sign-in?error=invalid-email");
}

export async function confirmSignIn(form: FormData): Promise<void> {
  const result = await getApp().signInWithLink(String(form.get("token") ?? ""));
  if (!result.ok) redirect(`/sign-in?error=${result.reason}`);
  await writeSessionToken(result.sessionToken);
  redirect("/");
}

export async function signOut(): Promise<void> {
  const token = await readSessionToken();
  if (token) await getApp().signOut(token);
  await clearSessionToken();
  redirect("/");
}
