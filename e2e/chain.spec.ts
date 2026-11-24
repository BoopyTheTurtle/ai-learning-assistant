import { expect, test, type Page } from "@playwright/test";
import { signIn } from "./helpers.ts";

const upload = (name: string, document: unknown) => ({
  name,
  mimeType: "application/json",
  buffer: Buffer.from(JSON.stringify(document)),
});

const noOverflow = async (page: Page) =>
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
    ),
  ).toBe(false);

test("a student works through a chain: the worked example, the half-worked one with a wrong step, and the solo exercise", async ({
  page,
  browser,
}) => {
  test.setTimeout(240_000);
  const stamp = Date.now();
  const teacher = `chaine-prof-${stamp}@example.test`;
  // The e2e database keeps earlier runs. Of two programmes for one subject
  // and year, the student follows the one whose key sorts first: this run's.
  const key = `chaine-${9_999_999_999_999 - stamp}`;
  // A subject no other browser test loads.
  const programme = {
    key,
    subject: "physique-chimie-specialite",
    track: "generale",
    level: "terminale",
    title: `Programme ${key}`,
    boReference: "BO d'essai",
    nor: "ESSAI0000000C",
    sourceUrl: "https://example.test/programme.pdf",
    firstSchoolYear: 2020,
    lastSchoolYear: null,
    nodes: [
      {
        code: "SR",
        type: "theme",
        wording: "Modélisation",
        children: [
          {
            code: "SR.1",
            type: "chapter",
            wording: "Suites récurrentes",
            children: [{ code: "SR.1.C1", type: "notion", wording: "Calculer un terme." }],
          },
        ],
      },
    ],
  };
  // The suite u(n+1) = 2 u(n) + 1. From 1: 3, 7. From 2: 5, 11, 23. From 3: 7, 15, 31.
  const title = `Termes d'une suite ${stamp}`;
  const batch = {
    programme: key,
    items: [
      {
        ref: `chaine-${stamp}`,
        type: "chain",
        nodes: ["SR.1.C1"],
        source: "Rédaction de l'association",
        licence: "CC BY 4.0",
        attribution: "Association, 2027",
        pool: "open",
        body: {
          title,
          stages: [
            {
              kind: "worked",
              statement: "$u_0 = 1$ et $u_{n+1} = 2u_n + 1$. Calcule $u_2$.",
              steps: [
                { text: "$u_1 = 2 \\times 1 + 1 = 3$", expected: "3" },
                { text: "$u_2 = 2 \\times 3 + 1 = 7$", expected: "7" },
              ],
            },
            {
              kind: "half",
              statement: "$u_0 = 2$ et $u_{n+1} = 2u_n + 1$. Calcule $u_3$.",
              steps: [
                { text: "$u_1 = 2 \\times 2 + 1 = 5$", expected: "5", given: true },
                { text: "$u_2 = 2 \\times 5 + 1 = 11$", expected: "11" },
                { text: "$u_3 = 2 \\times 11 + 1 = 23$", expected: "23" },
              ],
            },
            {
              kind: "solo",
              statement: "$u_0 = 3$ et $u_{n+1} = 2u_n + 1$. Calcule $u_3$.",
              steps: [
                { text: "$u_1 = 2 \\times 3 + 1 = 7$", expected: "7" },
                { text: "$u_2 = 2 \\times 7 + 1 = 15$", expected: "15" },
                { text: "$u_3 = 2 \\times 15 + 1 = 31$", expected: "31" },
              ],
            },
          ],
        },
      },
    ],
  };

  // An admin loads the programme and the chain; a reviewer signs both off.
  const teacherPage = await (await browser.newContext()).newPage();
  await signIn(teacherPage, teacher);
  await signIn(page, "admin-e2e@example.test");
  await page.goto("/admin");
  await page.getByLabel("Adresse e-mail du compte").fill(teacher);
  await page.getByRole("button", { name: "Enregistrer" }).click();
  await expect(page.getByText("Le rôle est enregistré")).toBeVisible();
  await page.goto("/review/programmes");
  await page
    .getByLabel("Fichier du programme")
    .setInputFiles(upload("programme.json", programme));
  await page.getByRole("button", { name: "Charger en brouillon" }).click();
  await expect(page.getByRole("heading", { name: `Programme ${key}` })).toBeVisible();
  await teacherPage.goto(page.url());
  await teacherPage.getByLabel(/J'ai comparé/).check();
  await teacherPage.getByRole("button", { name: "Valider le programme" }).click();
  await expect(teacherPage.getByText(`Validé par ${teacher}`)).toBeVisible();
  await page.goto("/review/items");
  await page.getByLabel("Fichier du lot").setInputFiles(upload("lot.json", batch));
  await page.getByRole("button", { name: "Importer le lot" }).click();
  await expect(page.getByText("Lot importé : 1 nouveau(x)")).toBeVisible();
  await teacherPage.goto("/review/items");
  await teacherPage.getByLabel("Programme").selectOption({ label: `Programme ${key}` });
  await teacherPage.getByRole("button", { name: "Filtrer" }).click();
  await expect(teacherPage.getByText("1 contenu.")).toBeVisible();
  await teacherPage.getByRole("button", { name: "Approuver" }).click();
  await expect(teacherPage.getByRole("button", { name: "Approuver" })).toHaveCount(0);

  // A student on a phone finds the chain from the programme map.
  const studentPage = await (await browser.newContext()).newPage();
  await studentPage.setViewportSize({ width: 375, height: 800 });
  await signIn(studentPage, `chaine-eleve-${stamp}@example.test`);
  await studentPage.getByLabel("Pseudo").fill("Léa");
  await studentPage.getByLabel("Mois").selectOption("6");
  await studentPage
    .getByLabel("Année", { exact: true })
    .selectOption(String(new Date().getFullYear() - 17));
  await studentPage.getByLabel("Première spécialité").selectOption("physique-chimie");
  await studentPage.getByLabel("Deuxième spécialité").selectOption("svt");
  await studentPage.getByLabel(/J'accepte/).check();
  await studentPage.getByRole("button", { name: "Créer mon profil" }).click();
  await studentPage.getByRole("link", { name: "Mon programme" }).click();
  await studentPage
    .getByRole("link", { name: "Exemples guidés : Suites récurrentes" })
    .click();
  await expect(studentPage.getByRole("heading", { name: "Exemples guidés" })).toBeVisible();
  await expect(studentPage.getByText("Pas encore commencée")).toBeVisible();
  await noOverflow(studentPage);
  await studentPage.getByRole("link", { name: `Commencer : ${title}` }).click();
  // Opening the page starts nothing: the student starts the chain.
  await expect(studentPage.getByRole("heading", { level: 1 })).toHaveText(title);
  await expect(studentPage.locator(".chain-stage")).toHaveCount(0);
  await studentPage.goto("/chains/SR.1");
  await expect(studentPage.getByText("Pas encore commencée")).toBeVisible();
  await studentPage.getByRole("link", { name: `Commencer : ${title}` }).click();
  await studentPage.getByRole("button", { name: "Commencer" }).click();

  // Part 1: the worked example, whole, with its formulas rendered.
  const heading = studentPage.getByRole("heading", { level: 1 });
  await expect(heading).toHaveText(title);
  await expect(studentPage.getByRole("heading", { level: 2 })).toHaveText([
    "Partie 1 sur 3 · Exemple résolu",
  ]);
  await expect(studentPage.getByText("Vérifié par un enseignant")).toBeVisible();
  await expect(studentPage.getByText("Signaler un problème")).toBeVisible();
  await expect(studentPage.locator(".chain-stage .katex").first()).toBeVisible();
  await expect(studentPage.locator(".chain-stage li")).toHaveCount(2);
  await expect(studentPage.locator(".chain-stage")).not.toContainText("$");
  await noOverflow(studentPage);
  await studentPage.getByRole("button", { name: /passer à l'exemple à compléter/ }).click();

  // Part 2: one step is given, two are to find.
  await expect(studentPage.getByRole("heading", { level: 2 })).toHaveText([
    "Partie 1 sur 3 · Exemple résolu",
    "Partie 2 sur 3 · Exemple à compléter",
  ]);
  const half = studentPage.locator("section.chain-stage").nth(1);
  await expect(half.locator("li")).toHaveText([
    /Étape donnée/,
    "À toi : propose cette étape.",
    "Étape à trouver ensuite.",
  ]);
  const field = studentPage.getByLabel(/Ta proposition pour l'étape/);
  const check = studentPage.getByRole("button", { name: "Vérifier cette étape" });
  // After a refused proposal the form settles a moment later: a text filled
  // in that instant is typed again.
  const type = (text: string) =>
    expect(async () => {
      await field.fill(text);
      await expect(field).toHaveValue(text, { timeout: 500 });
    }).toPass();
  const insert = (token: string) =>
    studentPage.getByRole("button", { name: `Insérer ${token} (`, exact: false });
  await noOverflow(studentPage);

  // A wrong step is named as the first wrong one, without the correction;
  // what was typed stays.
  await type("12");
  await check.click();
  const alert = studentPage.getByRole("alert").filter({ hasText: "Première erreur" });
  await expect(alert).toContainText("Première erreur : l'étape 2.");
  await expect(alert).not.toContainText("11");
  await expect(field).toHaveValue("12");
  await expect(half.locator("li").nth(1)).toHaveText("À toi : propose cette étape.");
  await expect(studentPage.getByRole("button", { name: "Afficher cette étape" })).toHaveCount(0);

  // Not an expression: refused by the real checker, nothing lost.
  await type("2*5+");
  await insert("(").click();
  await check.click();
  await expect(
    studentPage.getByRole("alert").filter({ hasText: "Je n'arrive pas à lire" }),
  ).toBeVisible();
  await expect(field).toHaveValue("2*5+(");

  // Another way to write 11 is accepted: the checker compares values.
  await type("2*5+1");
  await check.click();
  await expect(half.locator("li").nth(1)).toContainText("Étape validée");
  await expect(half.locator("li").nth(2)).toHaveText("À toi : propose cette étape.");
  await expect(field).toHaveValue("");
  await type("23");
  await check.click();
  await expect(studentPage.getByText("Exemple complété.")).toBeVisible();
  await studentPage.getByRole("button", { name: "Passer à l'exercice en autonomie" }).click();

  // Part 3: the statement alone. Two wrong proposals allow the step to be shown.
  const solo = studentPage.locator("section.chain-stage").nth(2);
  await expect(solo.getByRole("heading")).toHaveText("Partie 3 sur 3 · Exercice en autonomie");
  await expect(solo.locator("li")).toHaveText(["À toi : propose cette étape."]);
  const reveal = studentPage.getByRole("button", { name: "Afficher cette étape" });
  await type("8");
  await check.click();
  await expect(alert).toContainText("Première erreur : l'étape 1.");
  await expect(reveal).toHaveCount(0);
  await type("9");
  await check.click();
  await expect(reveal).toBeVisible();
  await noOverflow(studentPage);
  await reveal.click();
  await expect(solo.locator("li").first()).toContainText("Étape affichée après deux essais");
  await expect(solo.locator("li").first()).toContainText("résultat attendu : 7");

  // The final answer at once: a valid shortcut over the middle step.
  await type("31");
  await check.click();
  const done = studentPage.getByRole("status");
  await expect(done.getByRole("heading")).toHaveText("Chaîne terminée");
  // One wrong proposal in the half-worked example and two here: three.
  await expect(done).toContainText("la chaîne compte comme une erreur");
  // Done again, it is announced as practice only.
  await done.getByRole("link", { name: "Refaire cette chaîne" }).click();
  await expect(studentPage.getByText("Tu as déjà terminé cette chaîne.")).toBeVisible();
  await expect(studentPage.getByRole("button", { name: "Recommencer" })).toBeVisible();
  await studentPage.goBack();
  await expect(solo.locator("li")).toHaveText([
    /Étape affichée après deux essais/,
    /Étape couverte par ton raccourci/,
    /Étape validée/,
  ]);
  await expect(field).toHaveCount(0);
  await noOverflow(studentPage);

  // The list remembers.
  await studentPage.goto("/chains/SR.1");
  await expect(studentPage.getByText("Terminée")).toBeVisible();
  await expect(studentPage.getByRole("link", { name: `Refaire : ${title}` })).toBeVisible();
});
