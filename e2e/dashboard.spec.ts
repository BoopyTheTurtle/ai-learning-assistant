import { expect, test } from "@playwright/test";
import { expectAccessible, signIn } from "./helpers.ts";

test("an admin reads the alpha's dashboard; a student is turned away", async ({ page, browser }) => {
  await signIn(page, "admin-e2e@example.test");
  await page.goto("/admin");
  await page.getByRole("link", { name: /Chiffres de l'alpha/ }).click();

  await expect(page.getByRole("heading", { name: "Tableau de bord de l'alpha" })).toBeVisible();
  for (const section of [
    "Dépense d'IA du mois",
    "Coût et appels par élève actif",
    "Progrès aux tests de la semaine, sur 4 semaines",
    "Séances ouvertes par un rappel",
    "Solutions révélées sans essai",
    "Questions signalées",
    "Retour d'une semaine sur l'autre",
  ]) {
    await expect(page.getByRole("heading", { name: section, exact: true })).toBeVisible();
  }
  // Eight weeks, the current one marked as partial, in each table.
  const costs = page.getByRole("table", { name: "Coût et appels par élève actif, par semaine" });
  await expect(costs.getByRole("row")).toHaveCount(9);
  await expect(costs.getByRole("rowheader").first()).toContainText("en cours, chiffres partiels");
  // The gain says how many students took the test, and how many are compared.
  const gains = page.getByRole("table", {
    name: "Progrès aux tests de la semaine sur 4 semaines, par semaine",
  });
  await expect(gains.getByRole("columnheader")).toHaveText([
    "Semaine du",
    "Élèves avec un test cette semaine",
    "Élèves comparés",
    "Progrès moyen, en points",
  ]);
  await expect(page.getByText("à défaut, celui d'il y a cinq semaines")).toBeVisible();
  await expect(
    page.getByText("Un signalement compte dans la semaine où il est envoyé."),
  ).toBeVisible();
  // The page says where its figures come from, and names no one.
  await expect(page.getByText("aucun service de mesure d'audience n'est utilisé")).toBeVisible();
  await expect(page.locator("main")).not.toContainText("@");
  // On a phone the tables scroll inside their own box, which the keyboard reaches.
  await page.setViewportSize({ width: 375, height: 800 });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
    ),
  ).toBe(false);
  await expectAccessible(page);
  // Nothing is asked of another origin.
  const origins = await page.evaluate(() =>
    performance.getEntriesByType("resource").map((entry) => new URL(entry.name).origin),
  );
  expect(origins.every((origin) => origin === new URL(page.url()).origin)).toBe(true);

  // A student has no such page: the address sends them home.
  const context = await browser.newContext();
  const student = await context.newPage();
  await signIn(student, `dashboard-${Date.now()}@example.test`);
  await student.goto("/admin/dashboard");
  await expect(student).not.toHaveURL(/admin/);
  await expect(student.getByRole("heading", { name: "Tableau de bord de l'alpha" })).toHaveCount(0);
  await context.close();
});
