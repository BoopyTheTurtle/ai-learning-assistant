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

async function stateConfidence(page: Page, label: string) {
  await page.getByLabel(label, { exact: true }).check();
  await page.getByRole("button", { name: "Valider ma confiance" }).click();
  await expect(page.getByText(`Ta confiance : ${label}`)).toBeVisible();
}

test("a student types two wrong answers by cause, reads the error log and the calibration table, and works the targeted set", async ({
  page,
  browser,
}) => {
  test.setTimeout(240_000);
  const stamp = Date.now();
  const teacher = `erreurs-prof-${stamp}@example.test`;
  // The e2e database keeps earlier runs. Of two programmes for one subject
  // and year, the student follows the one whose key sorts first: this run's.
  const key = `erreurs-${9_999_999_999_999 - stamp}`;
  // A subject no other browser test loads.
  const programme = {
    key,
    subject: "svt-specialite",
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
        code: "GE",
        type: "theme",
        wording: "Génétique",
        children: [
          {
            code: "GE.1",
            type: "chapter",
            wording: "Brassage génétique",
            children: [{ code: "GE.1.C1", type: "notion", wording: "La méiose." }],
          },
        ],
      },
    ],
  };
  const credits = {
    nodes: ["GE.1.C1"],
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
        ref: `erreurs-${stamp}-a`,
        type: "qcm",
        ...credits,
        body: {
          prompt: "Combien de divisions compte la méiose ?",
          choices: ["une", "deux", "quatre"],
          correct: 1,
        },
      },
      {
        ref: `erreurs-${stamp}-b`,
        type: "short-answer",
        ...credits,
        body: {
          prompt: "Comment appelle-t-on une cellule à n chromosomes ?",
          answer: "Une cellule haploïde.",
          accept: { kind: "text", answers: ["haploïde", "une cellule haploïde"] },
        },
      },
      {
        ref: `erreurs-${stamp}-c`,
        type: "qcm",
        ...credits,
        body: {
          prompt: "La méiose produit des cellules :",
          choices: ["haploïdes", "diploïdes"],
          correct: 0,
        },
      },
    ],
  };

  // An admin loads the programme and the items; a reviewer signs both off.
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
  await expect(teacherPage.getByText("3 contenus.")).toBeVisible();
  const approve = teacherPage.getByRole("button", { name: "Approuver" });
  for (let left = 2; left >= 0; left -= 1) {
    await approve.first().click();
    await expect(approve).toHaveCount(left);
  }

  // A student on a phone.
  const studentPage = await (await browser.newContext()).newPage();
  await studentPage.setViewportSize({ width: 375, height: 800 });
  await signIn(studentPage, `erreurs-eleve-${stamp}@example.test`);
  await studentPage.getByLabel("Pseudo").fill("Léa");
  await studentPage.getByLabel("Mois").selectOption("6");
  await studentPage
    .getByLabel("Année", { exact: true })
    .selectOption(String(new Date().getFullYear() - 17));
  await studentPage.getByLabel("Première spécialité").selectOption("svt");
  await studentPage.getByLabel("Deuxième spécialité").selectOption("hlp");
  await studentPage.getByLabel(/J'accepte/).check();
  await studentPage.getByRole("button", { name: "Créer mon profil" }).click();

  // Before any answer the log is empty, and the table says so in words.
  await studentPage.getByRole("link", { name: "Mes erreurs" }).click();
  await expect(studentPage.getByRole("heading", { name: "Mes erreurs" })).toBeVisible();
  await expect(studentPage.getByText("Aucune erreur pour l'instant")).toBeVisible();
  await expect(studentPage.getByRole("row", { name: /Certain/ })).toContainText(
    "Pas encore assez de réponses",
  );
  await noOverflow(studentPage);

  await studentPage.goto("/programme");
  await studentPage.getByRole("link", { name: "S'entraîner : Brassage génétique" }).click();
  const feedback = studentPage.getByRole("status");
  const validate = studentPage.getByRole("button", { name: "Valider", exact: true });
  const cause = studentPage.getByLabel(/quelle est la cause|Changer la cause/);

  // A wrong QCM answer: a cause is proposed, and the student changes it.
  await expect(studentPage.getByText("Combien de divisions")).toBeVisible();
  await stateConfidence(studentPage, "Certain");
  await studentPage.getByRole("radio", { name: "quatre" }).check();
  await validate.click();
  await expect(feedback.getByRole("heading")).toHaveText("Ce n'est pas la bonne réponse");
  await expect(feedback).toContainText("Cause proposée pour cette erreur : Notion mal comprise.");
  await expect(cause).toHaveValue("concept");
  await noOverflow(studentPage);
  await cause.selectOption({ label: "Énoncé mal lu" });
  await studentPage.getByRole("button", { name: "Enregistrer la cause" }).click();
  await expect(feedback).toContainText("Tu as classé cette erreur : Énoncé mal lu.");
  await studentPage.getByRole("link", { name: "Question suivante" }).click();

  // A wrong typed answer is put down to written expression; the student keeps it.
  await expect(studentPage.getByText("Comment appelle-t-on")).toBeVisible();
  await stateConfidence(studentPage, "Assez sûr");
  await studentPage.getByLabel("Ta réponse").fill("diploïde");
  await validate.click();
  await expect(feedback).toContainText(
    "Cause proposée pour cette erreur : Rédaction ou expression.",
  );

  // The log ranks the causes; the table sets confidence against results.
  await studentPage.goto("/");
  await studentPage.getByRole("link", { name: "Mes erreurs" }).click();
  const subject = studentPage
    .locator("section")
    .filter({ has: studentPage.getByRole("heading", { name: `Programme ${key}` }) });
  await expect(subject).toContainText("2 erreurs");
  await expect(subject.locator("ol.ranking li")).toHaveText([
    "Énoncé mal lu : 1 fois, dont 1 confirmée",
    "Rédaction ou expression : 1 fois, dont 0 confirmée",
  ]);
  const recent = studentPage
    .locator("section")
    .filter({ has: studentPage.getByRole("heading", { name: "Erreurs récentes" }) });
  await expect(recent.locator("li")).toHaveText([
    /Rédaction ou expression \(type proposé\).*La méiose\./,
    /Énoncé mal lu.*La méiose\./,
  ]);
  const table = studentPage.getByRole("table");
  await expect(table.getByRole("columnheader")).toHaveText([
    "Confiance",
    "Réponses",
    "Réussite",
    "Lecture",
  ]);
  await expect(table.getByRole("row", { name: /Certain/ }).getByRole("cell")).toHaveText([
    "1",
    /^0,0\s%$/,
    "Pas encore assez de réponses",
  ]);
  await expect(table.getByRole("row", { name: /Je ne sais pas/ }).getByRole("cell")).toHaveText([
    "0",
    "—",
    "Pas encore assez de réponses",
  ]);
  await noOverflow(studentPage);

  // The targeted set: the two questions answered today are behind; the
  // third of the same notion is asked.
  await studentPage
    .getByRole("link", { name: /Travailler mon erreur la plus fréquente/ })
    .click();
  await expect(studentPage.getByRole("heading", { name: "Série ciblée" })).toBeVisible();
  await expect(studentPage.getByText("La méiose produit des cellules")).toBeVisible();
  await stateConfidence(studentPage, "Pas sûr");
  await studentPage.getByRole("radio", { name: "haploïdes" }).check();
  await validate.click();
  await expect(feedback.getByRole("heading")).toHaveText("Bonne réponse");
  await expect(cause).toHaveCount(0);
  await studentPage.getByRole("link", { name: "Question suivante" }).click();
  await expect(
    studentPage.getByText("Tu as travaillé aujourd'hui toutes les questions de cette série."),
  ).toBeVisible();
  await expect(studentPage.getByText("Énoncé mal lu")).toBeVisible();
  await noOverflow(studentPage);
});
