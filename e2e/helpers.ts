import { readFile } from "node:fs/promises";
import { expect, type Page } from "@playwright/test";

/** The newest link emailed to the address, read from the dev outbox. */
export async function linkSentTo(address: string): Promise<string> {
  const lines = (await readFile(".outbox/e2e/emails.jsonl", "utf8"))
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line) as { to: string; text: string });
  const message = lines.reverse().find((line) => line.to === address);
  const link = message?.text.match(/https?:\/\/\S+/)?.[0];
  if (!link) throw new Error(`No link was sent to ${address}`);
  return link;
}

export async function signIn(page: Page, address: string): Promise<string> {
  await page.goto("/");
  await page.getByRole("link", { name: "Se connecter" }).click();
  await page.getByLabel("Adresse e-mail").fill(address);
  await page.getByRole("button", { name: "Recevoir le lien" }).click();
  await expect(
    page.getByRole("heading", { name: "Regarde ta boîte mail" }),
  ).toBeVisible();
  const link = await linkSentTo(address);
  await page.goto(link);
  await page.getByRole("button", { name: "Continuer" }).click();
  // The session cookie is set by the time the confirmation page is left.
  await page.waitForURL((url) => !url.pathname.startsWith("/sign-in"));
  return link;
}
