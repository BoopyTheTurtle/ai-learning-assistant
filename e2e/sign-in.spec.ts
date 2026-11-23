import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";

/** The newest sign-in link sent to the address, read from the dev outbox. */
async function linkSentTo(address: string): Promise<string> {
  const lines = (await readFile(".outbox/e2e/emails.jsonl", "utf8"))
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line) as { to: string; text: string });
  const message = lines.reverse().find((line) => line.to === address);
  const link = message?.text.match(/https?:\/\/\S+/)?.[0];
  if (!link) throw new Error(`No link was sent to ${address}`);
  return link;
}

test("a student signs in with an emailed link, then signs out", async ({
  page,
}) => {
  const address = `eleve-${Date.now()}@example.test`;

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
  await expect(page.getByText(address)).toBeVisible();

  // The link is single-use.
  await page.goto(link);
  await page.getByRole("button", { name: "Continuer" }).click();
  await expect(page.getByText("Ce lien a déjà été utilisé")).toBeVisible();

  await page.goto("/");
  await page.getByRole("button", { name: "Se déconnecter" }).click();
  await expect(page.getByRole("link", { name: "Se connecter" })).toBeVisible();
});
