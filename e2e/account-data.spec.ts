import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { expectAccessible, signIn } from "./helpers.ts";

test("a student downloads their data from settings, deletes the account, and signs up again from nothing", async ({
  page,
  playwright,
  baseURL,
}) => {
  const address = `donnees-${Date.now()}@example.test`;
  await page.setViewportSize({ width: 375, height: 800 });
  await signIn(page, address);
  await page.getByLabel("Pseudo").fill("Léa");
  await page.getByLabel("Mois").selectOption("6");
  await page
    .getByLabel("Année", { exact: true })
    .selectOption(String(new Date().getFullYear() - 17));
  // Spécialités no browser test loads a programme for.
  await page.getByLabel("Première spécialité").selectOption("arts");
  await page.getByLabel("Deuxième spécialité").selectOption("eppcs");
  await page.getByLabel(/J'accepte/).check();
  await page.getByRole("button", { name: "Créer mon profil" }).click();
  await expect(page.getByRole("heading", { name: "Bonjour Léa" })).toBeVisible();

  // The export is a file, in UTF-8, that holds the profile.
  await page.getByRole("link", { name: "Réglages" }).click();
  await page.getByRole("link", { name: "Mes données et mon compte" }).click();
  await expect(page.getByRole("heading", { name: "Mes données", exact: true })).toBeVisible();
  await expectAccessible(page);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
    ),
  ).toBe(false);
  const downloading = page.waitForEvent("download");
  await page.getByRole("link", { name: "Télécharger mes données (fichier JSON)" }).click();
  const download = await downloading;
  expect(download.suggestedFilename()).toBe("mes-donnees.json");
  const data = JSON.parse(await readFile(await download.path(), "utf8")) as {
    account: { email: string };
    profile: { displayName: string; specialities: string[] };
    learningEvents: unknown[];
  };
  expect(data.account.email).toBe(address);
  expect(data.profile).toMatchObject({ displayName: "Léa", specialities: ["arts", "eppcs"] });
  expect(data.learningEvents).toEqual([]);
  const served = await page.request.get("/settings/export");
  expect(served.headers()["content-type"]).toBe("application/json; charset=utf-8");
  expect(served.headers()["content-disposition"]).toBe(
    'attachment; filename="mes-donnees.json"',
  );
  // Without a session the route gives nothing.
  const stranger = await playwright.request.newContext({ baseURL });
  expect((await stranger.get("/settings/export")).status()).toBe(401);
  await stranger.dispose();

  // Deletion takes one confirmation: the account's own address.
  const confirmation = page.getByLabel(/Pour confirmer, écris l'adresse e-mail/);
  const remove = page.getByRole("button", { name: "Supprimer définitivement mon compte" });
  await confirmation.fill("autre@example.test");
  await remove.click();
  await expect(
    page.getByRole("alert").filter({ hasText: "Ton compte n'est pas supprimé" }),
  ).toBeVisible();
  await page.getByLabel(/Pour confirmer, écris l'adresse e-mail/).fill(address);
  await remove.click();
  await expect(page.getByRole("status")).toHaveText(
    "Ton compte et toutes tes données sont supprimés.",
  );
  await expect(page.getByRole("link", { name: "Se connecter" })).toBeVisible();
  await page.goto("/account");
  await expect(page).toHaveURL(/\/sign-in/);

  // The same address signs up again, as a new account with no profile.
  await signIn(page, address);
  await expect(page.getByLabel("Pseudo")).toBeVisible();
  await expect(page.getByLabel("Pseudo")).toHaveValue("");
  await expect(page.getByText("inachevée pendant 30 jours")).toBeVisible();

  // Without a profile the student can still read their data and leave.
  await page.getByRole("link", { name: "Mes données et mon compte" }).click();
  await expect(page.getByRole("heading", { name: "Supprimer mon compte" })).toBeVisible();
  const unfinished = await page.request.get("/settings/export");
  expect(((await unfinished.json()) as { profile: unknown }).profile).toBeNull();
  await page.getByLabel(/Pour confirmer, écris l'adresse e-mail/).fill(address);
  await page.getByRole("button", { name: "Supprimer définitivement mon compte" }).click();
  await expect(page.getByRole("status")).toHaveText(
    "Ton compte et toutes tes données sont supprimés.",
  );
});
