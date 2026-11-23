import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";

/** The newest link emailed to the address, read from the dev outbox. */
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

async function signIn(page: Page, address: string): Promise<string> {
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
  return link;
}

async function fillProfile(page: Page, age: number) {
  await expect(page.getByRole("heading", { name: "Ton profil" })).toBeVisible();
  await page.getByLabel("Pseudo").fill("Léa");
  await page.getByLabel("Mois").selectOption("6");
  await page
    .getByLabel("Année", { exact: true })
    .selectOption(String(new Date().getFullYear() - age));
  await page.getByLabel("Première spécialité").selectOption("maths");
  await page.getByLabel("Deuxième spécialité").selectOption("physique-chimie");
  await page.getByLabel("Mathématiques expertes").check();
  await page.getByLabel(/J'accepte/).check();
}

test("a student signs in with an emailed link, creates a profile, then signs out", async ({
  page,
}) => {
  const address = `eleve-${Date.now()}@example.test`;
  const link = await signIn(page, address);

  await fillProfile(page, 17);
  await page.getByRole("button", { name: "Créer mon profil" }).click();
  await expect(page.getByRole("heading", { name: "Bonjour Léa" })).toBeVisible();
  await expect(page.getByText(address)).toBeVisible();

  // The sign-in link is single-use.
  await page.goto(link);
  await page.getByRole("button", { name: "Continuer" }).click();
  await expect(page.getByText("Ce lien a déjà été utilisé")).toBeVisible();

  // Settings keep the choices and accept a correction.
  await page.goto("/settings");
  await expect(page.getByLabel("Mathématiques expertes")).toBeChecked();
  await page.getByLabel("Deuxième spécialité").selectOption("ses");
  await page.getByRole("button", { name: "Enregistrer" }).click();
  await expect(page.getByText("Tes choix sont enregistrés")).toBeVisible();

  await page.goto("/");
  await page.getByRole("button", { name: "Se déconnecter" }).click();
  await expect(page.getByRole("link", { name: "Se connecter" })).toBeVisible();
});

test("a student under 15 stays locked until a parent confirms", async ({
  page,
  browser,
}) => {
  const stamp = Date.now();
  const address = `jeune-${stamp}@example.test`;
  const parent = `parent-${stamp}@example.test`;
  await signIn(page, address);

  await fillProfile(page, 13);
  await page.getByRole("button", { name: "Créer mon profil" }).click();
  await expect(page.getByText("Tu as moins de 15 ans : indique")).toBeVisible();

  await fillProfile(page, 13);
  await page.getByLabel("Adresse e-mail d'un parent").fill(parent);
  await page.getByRole("button", { name: "Créer mon profil" }).click();
  await expect(
    page.getByRole("heading", { name: "En attente de l'accord d'un parent" }),
  ).toBeVisible();

  // A locked student cannot reach the app.
  await page.goto("/settings");
  await expect(page).toHaveURL(/\/locked/);

  // The parent confirms from another browser.
  const parentPage = await (await browser.newContext()).newPage();
  await parentPage.goto(await linkSentTo(parent));
  await parentPage.getByRole("button", { name: "Je donne mon accord" }).click();
  await expect(parentPage.getByRole("heading", { name: "Merci" })).toBeVisible();

  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Bonjour Léa" })).toBeVisible();
});

test("an admin grants the reviewer role; a student cannot open the admin page", async ({
  page,
  browser,
}) => {
  const teacher = `prof-${Date.now()}@example.test`;
  const teacherPage = await (await browser.newContext()).newPage();
  await signIn(teacherPage, teacher);
  await expect(teacherPage.getByRole("heading", { name: "Ton profil" })).toBeVisible();
  await teacherPage.goto("/admin");
  await expect(teacherPage).not.toHaveURL(/\/admin/);

  await signIn(page, "admin-e2e@example.test");
  await page.getByRole("link", { name: "Administration" }).click();
  await page.getByLabel("Adresse e-mail du compte").fill(teacher);
  await page.getByLabel("Rôle").selectOption("reviewer");
  await page.getByRole("button", { name: "Enregistrer" }).click();
  await expect(page.getByText("Le rôle est enregistré")).toBeVisible();
  await expect(page.getByText(`${teacher} : Relecteur`)).toBeVisible();

  // A reviewer needs no student profile.
  await teacherPage.goto("/");
  await expect(teacherPage.getByRole("heading", { name: `Bonjour ${teacher}` })).toBeVisible();
});
