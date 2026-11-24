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

async function stateConfidence(page: Page, label: string) {
  await page.getByLabel(label, { exact: true }).check();
  await page.getByRole("button", { name: "Valider ma confiance" }).click();
  await expect(page.getByText(`Ta confiance : ${label}`)).toBeVisible();
}

test("a student goes through a Today session, leaves and resumes it, saves the reflection, and the next session opens with recall", async ({
  page,
  browser,
}) => {
  test.setTimeout(240_000);
  const stamp = Date.now();
  const teacher = `seance-prof-${stamp}@example.test`;
  // The e2e database keeps earlier runs. Of two programmes for one subject
  // and year, the student follows the one whose key sorts first: this run's.
  const key = `seance-${9_999_999_999_999 - stamp}`;
  // A subject no other browser test loads; the student's other spécialité
  // has no programme at all. The session holds this run's items only.
  const programme = {
    key,
    subject: "nsi-specialite",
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
  // Asked in the order of their refs.
  const batch = {
    programme: key,
    items: [
      {
        ref: `seance-${stamp}-a`,
        type: "qcm",
        ...credits,
        body: {
          prompt: "Dans une pile, quel élément sort en premier ?",
          choices: ["le premier entré", "le dernier entré", "le plus petit"],
          correct: 1,
        },
      },
      {
        ref: `seance-${stamp}-b`,
        type: "short-answer",
        ...credits,
        body: {
          prompt: "Quel sigle anglais désigne le fonctionnement d'une file ?",
          answer: "FIFO",
          accept: { kind: "text", answers: ["fifo"] },
        },
      },
      {
        ref: `seance-${stamp}-c`,
        type: "recall",
        ...credits,
        body: {
          prompt: "Que signifie LIFO ?",
          answer: "Dernier entré, premier sorti.",
        },
      },
    ],
  };

  // An admin loads the programme; a reviewer signs it off.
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

  // A student on a phone, before any question exists.
  const studentPage = await (await browser.newContext()).newPage();
  await studentPage.setViewportSize({ width: 375, height: 800 });
  await signIn(studentPage, `seance-eleve-${stamp}@example.test`);
  await studentPage.getByLabel("Pseudo").fill("Léa");
  await studentPage.getByLabel("Mois").selectOption("6");
  await studentPage
    .getByLabel("Année", { exact: true })
    .selectOption(String(new Date().getFullYear() - 17));
  await studentPage.getByLabel("Première spécialité").selectOption("nsi");
  await studentPage.getByLabel("Deuxième spécialité").selectOption("si");
  await studentPage.getByLabel(/J'accepte/).check();
  await studentPage.getByRole("button", { name: "Créer mon profil" }).click();
  const todayLink = studentPage.getByRole("link", { name: "Ma séance du jour" });
  const start = studentPage.getByRole("button", { name: "Commencer ma séance" });
  await todayLink.click();
  // Opening the page creates nothing: the student starts the session.
  await expect(studentPage.getByRole("heading", { name: "Ma séance du jour" })).toBeVisible();
  await start.click();
  await expect(studentPage.getByText("Aucune question n'est disponible")).toBeVisible();
  await expect(studentPage.getByRole("link", { name: "Voir mon programme" })).toBeVisible();
  await noOverflow(studentPage);

  // The items arrive and are approved.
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

  // The first session of a new student: no recall yet, the new notion.
  await studentPage.goto("/");
  await todayLink.click();
  await start.click();
  // Each step has its own heading, which takes the focus, and its own title.
  const progress = studentPage.getByRole("heading", { level: 1 });
  const feedback = studentPage.getByRole("status");
  const validate = studentPage.getByRole("button", { name: "Valider", exact: true });
  const onwards = studentPage.getByRole("link", { name: "Continuer" });
  await expect(progress).toHaveText("Question 1 sur 3 · Nouvelle notion");
  await expect(progress).toBeFocused();
  await expect(studentPage).toHaveTitle(/Question 1 sur 3 · Nouvelle notion/);
  // A QCM, a short answer, and a recall: 60 + 90 + 45 seconds.
  await expect(studentPage.getByText("environ 3 minutes")).toBeVisible();
  await expect(studentPage.getByText("Dans une pile")).toBeVisible();
  await expect(studentPage.getByText("Vérifié par un enseignant")).toBeVisible();
  await noOverflow(studentPage);
  await expectAccessible(studentPage);
  await stateConfidence(studentPage, "Assez sûr");
  await expectAccessible(studentPage);
  await studentPage.getByRole("radio", { name: "le dernier entré" }).check();
  await validate.click();
  await expect(feedback.getByRole("heading")).toHaveText("Bonne réponse");
  await expect(feedback).toBeFocused();
  await expect(progress).toContainText("Question 1 sur 3");
  await expectAccessible(studentPage);
  await onwards.click();

  // The second question: the student states a confidence, then leaves.
  await expect(progress).toHaveText("Question 2 sur 3 · Nouvelle notion");
  await expect(progress).toBeFocused();
  await expect(studentPage).toHaveTitle(/Question 2 sur 3/);
  await expect(studentPage.getByText("Quel sigle anglais")).toBeVisible();
  await stateConfidence(studentPage, "Pas sûr");
  await studentPage.getByRole("link", { name: "Terminer plus tard" }).click();
  await expect(studentPage.getByRole("heading", { name: "Bonjour Léa" })).toBeVisible();

  // Back later: the same session, the same question, as it was left.
  await todayLink.click();
  await expect(progress).toContainText("Question 2 sur 3");
  await expect(studentPage.getByText("Quel sigle anglais")).toBeVisible();
  await expect(studentPage.getByText("Ta confiance : Pas sûr")).toBeVisible();
  await studentPage.getByLabel("Ta réponse").fill("LIFO");
  await validate.click();
  await expect(feedback.getByRole("heading")).toHaveText("Ce n'est pas la bonne réponse");
  await expect(feedback).toContainText("La bonne réponse : FIFO");
  await onwards.click();

  // The recall question closes the session.
  await expect(progress).toContainText("Question 3 sur 3");
  await expect(studentPage.getByText("Que signifie LIFO")).toBeVisible();
  await stateConfidence(studentPage, "Certain");
  await studentPage.getByRole("button", { name: "Je le savais" }).click();
  await expect(feedback.getByRole("heading")).toHaveText("Tu le savais");
  await onwards.click();

  // The reflection: required, then saved. A refusal names its field and
  // keeps what was typed.
  const hardest = studentPage.getByLabel("Qu'est-ce qui a été le plus difficile ?");
  const next = studentPage.getByLabel("Que vas-tu revoir ensuite ?");
  const save = studentPage.getByRole("button", { name: "Enregistrer et terminer" });
  await expect(progress).toHaveText("Bilan de la séance");
  await expect(progress).toBeFocused();
  await expect(hardest).toBeVisible();
  await noOverflow(studentPage);
  await expectAccessible(studentPage);
  await hardest.fill("   ");
  await next.fill("Les files.");
  await save.click();
  const alert = studentPage.getByRole("alert").filter({ hasText: "ce qui a été le plus difficile" });
  await expect(alert).toBeVisible();
  await expect(hardest).toHaveAttribute("aria-invalid", "true");
  await expect(hardest).toHaveAttribute("aria-describedby", "hardest-error");
  await expect(alert).toHaveAttribute("id", "hardest-error");
  await expect(next).toHaveValue("Les files.");
  await hardest.fill("Distinguer pile et file.");
  await save.click();
  await expect(progress).toHaveText("Séance terminée");
  await expect(studentPage.getByText("Tu as répondu à 3 questions sur 3.")).toBeVisible();
  await expect(studentPage.getByText("Le plus difficile : Distinguer pile et file.")).toBeVisible();
  await expect(studentPage.getByText("À revoir ensuite : Les files.")).toBeVisible();
  await noOverflow(studentPage);
  await expectAccessible(studentPage);
  await studentPage.getByRole("link", { name: "Retour à l'accueil" }).click();
  await expect(studentPage.getByRole("heading", { name: "Bonjour Léa" })).toBeVisible();

  // The day's session is done: coming back shows its summary and starts
  // nothing. Another session is the student's choice; now that three
  // questions were answered it opens with recall, and cannot be stopped
  // before the recall is done.
  await todayLink.click();
  await expect(progress).toHaveText("Séance terminée");
  await studentPage.getByRole("button", { name: "Faire une autre séance" }).click();
  await expect(progress).toHaveText("Question 1 sur 3 · Rappel");
  await expect(studentPage.getByText("Dans une pile")).toBeVisible();
  await expect(studentPage.getByRole("button", { name: "Arrêter la séance ici" })).toHaveCount(0);
});
