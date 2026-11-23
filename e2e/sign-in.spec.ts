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
  // The session cookie is set by the time the confirmation page is left.
  await page.waitForURL((url) => !url.pathname.startsWith("/sign-in"));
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

test("an admin loads a programme and a reviewer signs it off", async ({
  page,
  browser,
}) => {
  const teacher = `relecteur-${Date.now()}@example.test`;
  const teacherPage = await (await browser.newContext()).newPage();
  await signIn(teacherPage, teacher);

  const key = `essai-${Date.now()}`;
  const document = {
    key,
    subject: "maths-specialite",
    track: "generale",
    level: "terminale",
    title: `Programme ${key}`,
    boReference: "BO d'essai",
    nor: "ESSAI0000000A",
    sourceUrl: "https://example.test/programme.pdf",
    firstSchoolYear: 2020,
    lastSchoolYear: null,
    nodes: [
      {
        code: "AN",
        type: "theme",
        wording: "Analyse",
        page: 9,
        transcribed: false,
        children: [
          { code: "AN.C1", type: "notion", wording: "Limite de $u_n$.", page: 9, transcribed: true },
        ],
      },
    ],
  };

  await signIn(page, "admin-e2e@example.test");
  await page.goto("/admin");
  await page.getByLabel("Adresse e-mail du compte").fill(teacher);
  await page.getByRole("button", { name: "Enregistrer" }).click();
  await expect(page.getByText("Le rôle est enregistré")).toBeVisible();
  await page.goto("/");
  await page.getByRole("link", { name: "Programmes officiels" }).click();
  await page.getByLabel("Fichier du programme").setInputFiles({
    name: "programme.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(document)),
  });
  await page.getByRole("button", { name: "Charger en brouillon" }).click();

  await expect(page.getByRole("heading", { name: `Programme ${key}` })).toBeVisible();
  await expect(page.getByText("brouillon")).toBeVisible();
  await expect(page.getByText("Limite de $u_n$.")).toBeVisible();
  await expect(page.getByText("formule transcrite à la main")).toBeVisible();

  // The admin who loaded it cannot sign it off.
  await page.getByLabel(/J'ai comparé/).check();
  await page.getByRole("button", { name: "Valider le programme" }).click();
  await expect(page.getByText("la validation doit venir d'une autre personne")).toBeVisible();

  await teacherPage.goto(page.url().split("?")[0]!);
  await teacherPage.getByLabel(/J'ai comparé/).check();
  await teacherPage.getByRole("button", { name: "Valider le programme" }).click();
  await expect(teacherPage.getByText("en vigueur")).toBeVisible();
  await expect(teacherPage.getByText(`Validé par ${teacher}`)).toBeVisible();
  await expect(
    teacherPage.getByRole("button", { name: "Valider le programme" }),
  ).toHaveCount(0);
});

test("a student with the maths spécialité sees the signed-off programme on a phone", async ({
  page,
}) => {
  // Relies on the programme signed off by the test above.
  await page.setViewportSize({ width: 375, height: 800 });
  await signIn(page, `carte-${Date.now()}@example.test`);
  await fillProfile(page, 17);
  await page.getByRole("button", { name: "Créer mon profil" }).click();
  await page.getByRole("link", { name: "Mon programme" }).click();

  await expect(page.getByRole("heading", { name: "Mon programme" })).toBeVisible();
  await expect(page.getByText("Analyse", { exact: true })).toBeVisible();
  await expect(page.getByText("Limite de $u_n$.")).toBeVisible();
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
  );
  expect(overflow).toBe(false);
});
