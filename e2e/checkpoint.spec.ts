import { expect, test, type Page } from "@playwright/test";
import { expectAccessible, signIn } from "./helpers.ts";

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

test("a student takes the weekly checkpoint with the tutor off, then reads the score and the corrections", async ({
  page,
  browser,
}) => {
  test.setTimeout(240_000);
  const stamp = Date.now();
  const teacher = `test-hebdo-prof-${stamp}@example.test`;
  // The e2e database keeps earlier runs: the student follows the programme
  // whose key sorts first, this run's. A subject no other browser test loads.
  const key = `hebdo-${9_999_999_999_999 - stamp}`;
  const programme = {
    key,
    subject: "llcer-specialite",
    track: "generale",
    level: "terminale",
    title: `Programme ${key}`,
    boReference: "BO d'essai",
    nor: "ESSAI0000000H",
    sourceUrl: "https://example.test/programme.pdf",
    firstSchoolYear: 2020,
    lastSchoolYear: null,
    nodes: [
      {
        code: "SD",
        type: "theme",
        wording: "Structures de données",
        children: [
          {
            code: "SD.1",
            type: "chapter",
            wording: "Piles et files",
            children: [{ code: "SD.1.C1", type: "notion", wording: "Pile et file." }],
          },
        ],
      },
    ],
  };
  const credits = {
    nodes: ["SD.1.C1"],
    source: "Rédaction de l'association",
    licence: "CC BY 4.0",
    attribution: "Association, 2027",
    pool: "open",
  };
  // Served in the order of their refs.
  const batch = {
    programme: key,
    items: [
      {
        ref: `hebdo-${stamp}-a`,
        type: "qcm",
        ...credits,
        body: {
          prompt: "Dans une pile, quel élément sort en premier ?",
          choices: ["le premier entré", "le dernier entré", "le plus petit"],
          correct: 1,
        },
      },
      {
        ref: `hebdo-${stamp}-b`,
        type: "short-answer",
        ...credits,
        body: {
          prompt: "Quel sigle anglais désigne le fonctionnement d'une file ?",
          answer: "FIFO",
          accept: { kind: "text", answers: ["fifo"] },
          explanation: "First in, first out.",
        },
      },
      {
        ref: `hebdo-${stamp}-c`,
        type: "qcm",
        ...credits,
        body: {
          prompt: "Dans une file, quel élément sort en premier ?",
          choices: ["le premier entré", "le dernier entré", "le plus grand"],
          correct: 0,
        },
      },
    ],
  };

  // An admin loads the programme and the items; a reviewer approves them.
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
  await expect(page.getByText("Lot importé : 3 nouveau(x)")).toBeVisible();
  await teacherPage.goto("/review/items");
  await teacherPage.getByLabel("Programme").selectOption({ label: `Programme ${key}` });
  await teacherPage.getByRole("button", { name: "Filtrer" }).click();
  const approve = teacherPage.getByRole("button", { name: "Approuver" });
  for (let left = 2; left >= 0; left -= 1) {
    await approve.first().click();
    await expect(approve).toHaveCount(left);
  }

  // A student on a phone who has answered nothing: no test yet.
  const studentPage = await (await browser.newContext()).newPage();
  await studentPage.setViewportSize({ width: 375, height: 800 });
  await signIn(studentPage, `test-hebdo-eleve-${stamp}@example.test`);
  await studentPage.getByLabel("Pseudo").fill("Léa");
  await studentPage.getByLabel("Mois").selectOption("6");
  await studentPage
    .getByLabel("Année", { exact: true })
    .selectOption(String(new Date().getFullYear() - 17));
  await studentPage.getByLabel("Première spécialité").selectOption("llcer");
  await studentPage.getByLabel("Deuxième spécialité").selectOption("llca");
  await studentPage.getByLabel(/J'accepte/).check();
  await studentPage.getByRole("button", { name: "Créer mon profil" }).click();
  const checkpointLink = studentPage.getByRole("link", { name: "Test de la semaine" });
  await expect(studentPage.getByText("disponible dès que tu auras répondu")).toBeVisible();
  await checkpointLink.click();
  await expect(studentPage.getByRole("status")).toContainText(
    "Le test porte sur les notions que tu as déjà travaillées",
  );
  await expect(studentPage.getByRole("button", { name: "Commencer le test" })).toHaveCount(0);

  // One answer in the Today session: its notion is now a studied one.
  await studentPage.goto("/");
  await studentPage.getByRole("link", { name: "Ma séance du jour" }).click();
  await studentPage.getByRole("button", { name: "Commencer ma séance" }).click();
  await expect(studentPage.getByText("Dans une pile")).toBeVisible();
  await studentPage.getByLabel("Assez sûr", { exact: true }).check();
  await studentPage.getByRole("button", { name: "Valider ma confiance" }).click();
  await studentPage.getByRole("radio", { name: "le dernier entré" }).check();
  const validate = studentPage.getByRole("button", { name: "Valider", exact: true });
  await validate.click();
  await expect(studentPage.getByRole("status").getByRole("heading")).toHaveText(
    "Bonne réponse",
  );

  // The test is offered from the home page, and started by the student.
  await studentPage.goto("/");
  await expect(studentPage.getByText("à faire cette semaine")).toBeVisible();
  await checkpointLink.click();
  await expect(studentPage.getByText("Tu as 45 minutes")).toBeVisible();
  await noOverflow(studentPage);
  await expectAccessible(studentPage);
  await studentPage.getByRole("button", { name: "Commencer le test" }).click();
  const progress = studentPage.getByRole("heading", { level: 1 });
  await expect(progress).toHaveText("Test de la semaine · Question 1 sur 3");
  await expect(progress).toBeFocused();
  await expect(studentPage.getByText("Sans tuteur, sans indice")).toBeVisible();
  await expect(studentPage.getByRole("link", { name: /tuteur/i })).toHaveCount(0);
  await noOverflow(studentPage);
  await expectAccessible(studentPage);

  // The tutor is closed while it lasts: the page says so, and the route refuses.
  await studentPage.goto("/tutor");
  await expect(
    studentPage.getByText("Le tuteur est fermé pendant ton test de la semaine"),
  ).toBeVisible();
  await expect(studentPage.getByLabel("Ton message")).toHaveCount(0);
  const refused = await studentPage.request.post("/api/tutor", {
    data: { message: "Quel sigle désigne une file ?" },
  });
  expect(refused.status()).toBe(400);
  expect(await refused.json()).toEqual({ ok: false, reason: "checkpoint-open" });
  await studentPage.goto("/");
  await expect(studentPage.getByText("en cours")).toBeVisible();

  // Each answer is taken without a verdict. The questions never answered
  // come first: the short answer, the second QCM, then the one practised.
  await checkpointLink.click();
  await expect(studentPage.getByText("Quel sigle anglais")).toBeVisible();
  await studentPage.getByLabel("Ta réponse").fill("LIFO");
  await validate.click();
  await expect(progress).toHaveText("Test de la semaine · Question 2 sur 3");
  await expect(studentPage.getByText(/bonne réponse/i)).toHaveCount(0);
  await expect(studentPage.getByText("FIFO")).toHaveCount(0);
  await studentPage.getByRole("radio", { name: "le premier entré" }).check();
  await validate.click();
  await expect(progress).toHaveText("Test de la semaine · Question 3 sur 3");
  await expect(studentPage.getByText("Dans une pile")).toBeVisible();
  await studentPage.getByRole("radio", { name: "le dernier entré" }).check();
  await validate.click();

  // The last answer ends the test: the score, and each correction in words.
  await expect(progress).toHaveText("Résultat du test de la semaine");
  await expect(progress).toBeFocused();
  await expect(studentPage.getByRole("status")).toHaveText("Ton score : 2 sur 3 (66,7 %).");
  await expect(studentPage.getByRole("heading", { level: 2 })).toHaveText([
    "Question 1 · Ce n'est pas la bonne réponse",
    "Question 2 · Bonne réponse",
    "Question 3 · Bonne réponse",
  ]);
  await expect(studentPage.getByText("Ta réponse : LIFO")).toBeVisible();
  await expect(studentPage.getByText("La bonne réponse : FIFO")).toBeVisible();
  await expect(studentPage.getByText("Explication : First in, first out.")).toBeVisible();
  await noOverflow(studentPage);
  await expectAccessible(studentPage);

  // Week after week: one line so far, and no second test this week.
  await studentPage.getByRole("link", { name: "Mes résultats semaine après semaine" }).click();
  await expect(
    studentPage.getByText("Tu as fait le test de cette semaine. Le prochain ouvre lundi."),
  ).toBeVisible();
  const row = studentPage.getByRole("row").nth(1);
  await expect(row).toContainText("2 sur 3 (66,7 %)");
  await expect(row).toContainText("premier test");
  await expect(row.getByRole("link", { name: /Voir la correction/ })).toBeVisible();
  await expect(studentPage.getByRole("button", { name: "Commencer le test" })).toHaveCount(0);
  await noOverflow(studentPage);
  // The table of results, week after week.
  await expectAccessible(studentPage);
  await studentPage.goto("/");
  await expect(studentPage.getByText("fait cette semaine")).toBeVisible();

  // And the tutor is open again, as far as the test is concerned.
  await studentPage.goto("/tutor");
  await expect(
    studentPage.getByText("Le tuteur est fermé pendant ton test de la semaine"),
  ).toHaveCount(0);
});
