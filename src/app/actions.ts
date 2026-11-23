"use server";

import { redirect } from "next/navigation";
import { getApp } from "../server/runtime.ts";
import {
  clearSessionToken,
  readSessionToken,
  writeSessionToken,
} from "./session.ts";

const strings = (form: FormData, name: string) =>
  form.getAll(name).map(String).filter(Boolean);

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

export async function completeProfile(form: FormData): Promise<void> {
  const result = await getApp().completeProfile(await readSessionToken(), {
    displayName: String(form.get("displayName") ?? ""),
    birthYear: Number(form.get("birthYear")),
    birthMonth: Number(form.get("birthMonth")),
    sessionYear: Number(form.get("sessionYear")),
    specialities: strings(form, "speciality"),
    options: strings(form, "option"),
    consent: form.get("consent") !== null,
    parentEmail: String(form.get("parentEmail") ?? ""),
  });
  if (!result.ok) {
    redirect(
      result.reason === "not-signed-in"
        ? "/sign-in"
        : `/onboarding?error=${result.reason}`,
    );
  }
  redirect(result.status === "active" ? "/" : "/locked");
}

export async function changeParentEmail(form: FormData): Promise<void> {
  const result = await getApp().changeParentEmail(
    await readSessionToken(),
    String(form.get("parentEmail") ?? ""),
  );
  redirect(result.ok ? "/locked?sent=1" : `/locked?error=${result.reason}`);
}

export async function confirmParentalConsent(form: FormData): Promise<void> {
  const result = await getApp().confirmParentalConsent(
    String(form.get("token") ?? ""),
  );
  redirect(result.ok ? "/parent/confirmed" : "/parent/confirm?error=invalid");
}

export async function changeStudyChoices(form: FormData): Promise<void> {
  const result = await getApp().changeStudyChoices(await readSessionToken(), {
    specialities: strings(form, "speciality"),
    options: strings(form, "option"),
  });
  redirect(result.ok ? "/settings?saved=1" : `/settings?error=${result.reason}`);
}

export async function setRole(form: FormData): Promise<void> {
  const result = await getApp().setRole(
    await readSessionToken(),
    String(form.get("email") ?? ""),
    String(form.get("role") ?? ""),
  );
  if (result.ok) redirect("/admin?done=1");
  redirect(
    result.reason === "forbidden" || result.reason === "not-signed-in"
      ? "/"
      : `/admin?error=${result.reason}`,
  );
}
