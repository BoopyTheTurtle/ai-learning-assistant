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

test("a student states confidence, answers a QCM, a text, a maths, and a recall question, sees each graded, flags one, and finds the map updated", async ({
  page,
  browser,
}) => {
  test.setTimeout(240_000);
  const stamp = Date.now();
  const teacher = `pratique-prof-${stamp}@example.test`;
  // The e2e database keeps earlier runs. Of two programmes for one subject
  // and year, the student follows the one whose key sorts first: this run's.
  const key = `pratique-${9_999_999_999_999 - stamp}`;
  // Followed through the maths expertes option, which the maths spécialité
  // allows; the other browser tests load the maths spécialité itself.
  const programme = {
    key,
    subject: "maths-expertes",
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
        code: "SU",
        type: "theme",
        wording: "Suites",
        children: [
          {
            code: "SU.1",
            type: "chapter",
            wording: "Suites numériques",
            children: [
              {
                code: "SU.1.C1",
                type: "notion",
                wording: "La suite $(u_n)$ tend vers $+\\infty$.",
              },
            ],
          },
          {
            code: "SU.2",
            type: "chapter",
            wording: "Suites et récurrence",
            children: [
              { code: "SU.2.C1", type: "notion", wording: "Raisonnement par récurrence." },
            ],
          },
        ],
      },
    ],
    prerequisites: [{ node: "SU.2", requires: "SU.1" }],
  };
  // Made-up exam specs for the maths expertes option, one per session a new
  // student may choose. The last day of a year to come is never behind us.
  const year = new Date().getFullYear();
  const exams = {
    specs: [year, year + 1, year + 2].map((sessionYear) => ({
      sessionYear,
      subject: "maths-expertes",
      coefficient: 2,
      writtenExamDate: `${sessionYear}-12-31`,
      durationMinutes: 60,
      format: "Épreuve d'essai",
      calculatorRule: "Sans objet",
    })),
  };
  const credits = {
    nodes: ["SU.1.C1"],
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
        ref: `pratique-${stamp}-a`,
        type: "qcm",
        ...credits,
        body: {
          prompt: "La suite $u_n = n^2$ est :",
          choices: ["convergente", "divergente vers $+\\infty$", "bornée"],
          correct: 1,
          explanation: "Elle dépasse tout réel $A$ à partir d'un certain rang.",
        },
      },
      {
        ref: `pratique-${stamp}-b`,
        type: "short-answer",
        ...credits,
        body: {
          prompt: "Comment appelle-t-on une suite qui admet une limite finie ?",
          answer: "Une suite convergente.",
          accept: { kind: "text", answers: ["convergente", "une suite convergente"] },
        },
      },
      {
        ref: `pratique-${stamp}-c`,
        type: "short-answer",
        ...credits,
        body: {
          prompt: "Simplifie $\\frac{6 \\times 2^{n}}{2}$.",
          answer: "$3 \\times 2^n$",
          accept: { kind: "maths", expected: "3*2^n" },
          explanation: "On divise $6$ par $2$.",
        },
      },
      {
        ref: `pratique-${stamp}-d`,
        type: "recall",
        ...credits,
        body: {
          prompt: "Que signifie $u_n \\to +\\infty$ ?",
          answer: "Tout intervalle $[A, +\\infty[$ contient tous les termes à partir d'un certain rang.",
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
  // The reviewer reads the official wording with its formulas rendered.
  await expect(teacherPage.locator("li.node .katex").first()).toBeVisible();
  await teacherPage.getByLabel(/J'ai comparé/).check();
  await teacherPage.getByRole("button", { name: "Valider le programme" }).click();
  await expect(teacherPage.getByText(`Validé par ${teacher}`)).toBeVisible();

  // The admin records the exam: its date and coefficient are data.
  await page.goto("/review/programmes");
  await page.getByLabel("Fichier des épreuves").setInputFiles(upload("epreuves.json", exams));
  await page.getByRole("button", { name: "Enregistrer les épreuves" }).click();
  await expect(page.getByText("Les épreuves sont enregistrées")).toBeVisible();
  // A file with a bad field is refused, and the page says where.
  await page
    .getByLabel("Fichier des épreuves")
    .setInputFiles(
      upload("epreuves.json", { specs: [{ ...exams.specs[0], coefficient: 0 }] }),
    );
  await page.getByRole("button", { name: "Enregistrer les épreuves" }).click();
  await expect(
    page.getByRole("alert").filter({ hasText: "Rien n'a été enregistré" }),
  ).toContainText("specs[0].coefficient");

  await page.goto("/review/items");
  await page.getByLabel("Fichier du lot").setInputFiles(upload("lot.json", batch));
  await page.getByRole("button", { name: "Importer le lot" }).click();
  await expect(page.getByText("Lot importé : 4 nouveau(x)")).toBeVisible();

  await teacherPage.goto("/review/items");
  await teacherPage.getByLabel("Programme").selectOption({ label: `Programme ${key}` });
  await teacherPage.getByRole("button", { name: "Filtrer" }).click();
  await expect(teacherPage.getByText("4 contenus.")).toBeVisible();
  await expect(teacherPage.locator("article.item .katex").first()).toBeVisible();
  const approve = teacherPage.getByRole("button", { name: "Approuver" });
  for (let left = 3; left >= 0; left -= 1) {
    await approve.first().click();
    await expect(approve).toHaveCount(left);
  }

  // A student with the maths spécialité, on a phone.
  const studentPage = await (await browser.newContext()).newPage();
  await studentPage.setViewportSize({ width: 375, height: 800 });
  await signIn(studentPage, `pratique-eleve-${stamp}@example.test`);
  await studentPage.getByLabel("Pseudo").fill("Léa");
  await studentPage.getByLabel("Mois").selectOption("6");
  await studentPage
    .getByLabel("Année", { exact: true })
    .selectOption(String(new Date().getFullYear() - 17));
  await studentPage.getByLabel("Première spécialité").selectOption("maths");
  await studentPage.getByLabel("Deuxième spécialité").selectOption("physique-chimie");
  await studentPage.getByLabel("Mathématiques expertes").check();
  await studentPage.getByLabel(/J'accepte/).check();
  await studentPage.getByRole("button", { name: "Créer mon profil" }).click();
  await studentPage.getByRole("link", { name: "Mon programme" }).click();
  await expect(studentPage.getByRole("heading", { name: `Programme ${key}` })).toBeVisible();
  await noOverflow(studentPage);

  // The map before any answer: the countdown, the states in words, the lock.
  const subject = studentPage
    .locator("section")
    .filter({ has: studentPage.getByRole("heading", { name: `Programme ${key}` }) });
  const countdown = subject.locator(".countdown");
  // The innermost node of the tree that holds the text.
  const node = (text: string) => subject.locator("li.node").filter({ hasText: text }).last();
  const practise = studentPage.getByRole("link", { name: "S'entraîner : Suites numériques" });
  const chapterState = subject
    .locator("li.node")
    .filter({ has: practise })
    .last()
    .locator("summary .state")
    .first();
  // The days left change with the date, and on the day the wording does
  // too: only what holds on any day is checked.
  await expect(countdown).toContainText("l'épreuve écrite");
  await expect(countdown).toContainText(
    "· coefficient 2 · 2 notions pas encore travaillées",
  );
  await expect(studentPage.getByRole("heading", { name: "Légende" })).toBeVisible();
  await expect(studentPage.locator("ul.legend .state")).toHaveText([
    /Solide/,
    /Fragile/,
    /Pas encore travaillé/,
    /À revoir/,
  ]);
  await expect(node("tend vers").locator(".state")).toHaveText(/Pas encore travaillé/);
  await expect(chapterState).toHaveText(/Pas encore travaillé/);
  await expect(node("Suites et récurrence")).toContainText(
    "Verrouillé : maîtrise d'abord Suites numériques",
  );
  await expect(
    studentPage.getByRole("link", { name: "S'entraîner : Suites et récurrence" }),
  ).toHaveCount(0);
  await practise.click();

  const next = () => studentPage.getByRole("link", { name: "Question suivante" }).click();
  // The verdict is a status region: a screen reader announces it.
  const feedback = studentPage.getByRole("status");
  const verdict = feedback.getByRole("heading");

  // The QCM: the formula is rendered, and the choices wait for the confidence.
  await expect(studentPage.getByText("La suite")).toBeVisible();
  await expect(studentPage.locator(".question .katex")).toBeVisible();
  await expect(studentPage.locator(".question")).not.toContainText("$");
  await expect(studentPage.getByText("Vérifié par un enseignant")).toBeVisible();
  await expect(studentPage.getByText("Licence : CC BY 4.0")).toBeVisible();
  // Every question can be reported, before it is answered and after.
  const flag = studentPage.getByText("Signaler un problème");
  await expect(flag).toBeVisible();
  const right = studentPage.getByRole("radio", { name: /divergente vers/ });
  await expect(right).toBeDisabled();
  await expect(studentPage.getByRole("button", { name: "Valider", exact: true })).toBeDisabled();
  await noOverflow(studentPage);
  await expectAccessible(studentPage);
  await stateConfidence(studentPage, "Assez sûr");
  await expectAccessible(studentPage);
  await right.check();
  await studentPage.getByRole("button", { name: "Valider", exact: true }).click();
  await expect(verdict).toHaveText("Bonne réponse");
  await expect(feedback.getByRole("img", { name: "Correct", exact: true })).toBeVisible();
  await expect(feedback).toContainText("La bonne réponse : divergente vers");
  await expect(feedback).toContainText("Elle dépasse tout réel");
  await expect(feedback.locator(".katex").first()).toBeVisible();
  await noOverflow(studentPage);
  await expectAccessible(studentPage);
  await next();

  // The text answer, wrong this time.
  await expect(studentPage.getByText("Comment appelle-t-on")).toBeVisible();
  await expect(studentPage.getByLabel("Ta réponse")).toBeDisabled();
  await stateConfidence(studentPage, "Pas sûr");
  await studentPage.getByLabel("Ta réponse").fill("Divergente");
  await studentPage.getByRole("button", { name: "Valider", exact: true }).click();
  await expect(verdict).toHaveText("Ce n'est pas la bonne réponse");
  await expect(feedback.getByRole("img", { name: "Incorrect", exact: true })).toBeVisible();
  await expect(feedback).toContainText("La bonne réponse : Une suite convergente.");
  await next();

  // The maths answer, typed partly with the keypad and checked by the real service.
  await expect(studentPage.getByText("Simplifie")).toBeVisible();
  const field = studentPage.getByLabel("Ta réponse");
  const insert = (token: string) =>
    studentPage.getByRole("button", { name: `Insérer ${token} (`, exact: false });
  await expect(field).toBeDisabled();
  await expect(insert("sqrt(")).toBeDisabled();
  await stateConfidence(studentPage, "Certain");
  for (const button of await studentPage.locator(".keypad button").all()) {
    expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  }
  await noOverflow(studentPage);
  // The maths field and its keypad, ready to be used.
  await expectAccessible(studentPage);
  // The keys work from the keyboard too, and keep the focus to be pressed again.
  await insert("pi").focus();
  await studentPage.keyboard.press("Enter");
  await expect(field).toHaveValue("pi");
  await expect(insert("pi")).toBeFocused();
  await studentPage.getByRole("button", { name: "Effacer le caractère précédent" }).focus();
  await studentPage.keyboard.press("Enter");
  await studentPage.keyboard.press("Enter");
  await expect(field).toHaveValue("");
  await field.fill("6*2");
  await insert("^").click();
  await insert("(").click();
  await expect(field).toHaveValue("6*2^(");
  // Not yet an expression: refused, and what was typed stays.
  await studentPage.getByRole("button", { name: "Valider", exact: true }).click();
  await expect(
    studentPage.getByRole("alert").filter({ hasText: "Je n'arrive pas à lire" }),
  ).toBeVisible();
  await expect(field).toHaveValue("6*2^(");
  // The refusal is tied to the field, before the reminder of the syntax.
  await expect(field).toHaveAttribute(
    "aria-describedby",
    "maths-answer-error maths-answer-syntax",
  );
  await expect(field).toHaveAttribute("aria-invalid", "true");
  await expectAccessible(studentPage);
  await insert("n").click();
  await field.pressSequentially("-1");
  await insert(")").click();
  await insert("x").click();
  await studentPage.getByRole("button", { name: "Effacer le caractère précédent" }).click();
  await expect(field).toHaveValue("6*2^(n-1)");
  await studentPage.getByRole("button", { name: "Valider", exact: true }).click();
  await expect(verdict).toHaveText("Bonne réponse");
  await expect(feedback).toContainText("On divise");
  await expect(feedback.locator(".katex").first()).toBeVisible();
  await next();

  // The recall question shows its answer once the confidence is stated.
  await expect(studentPage.getByText("Que signifie")).toBeVisible();
  await expect(studentPage.getByText("Tout intervalle")).toHaveCount(0);
  await expect(studentPage.getByText("La réponse s'affichera")).toBeVisible();
  await stateConfidence(studentPage, "Je ne sais pas");
  await expect(studentPage.getByText("Tout intervalle")).toBeVisible();
  await noOverflow(studentPage);
  await studentPage.getByRole("button", { name: "Je ne le savais pas" }).click();
  await expect(verdict).toHaveText("À revoir");
  await expect(feedback.getByRole("img", { name: "Incorrect", exact: true })).toBeVisible();

  // The student reports this question, with a short reason.
  await flag.click();
  const reason = studentPage.getByLabel("Qu'est-ce qui est faux ou peu clair ?");
  await reason.fill("La réponse ne dit pas ce qu'est A.");
  await noOverflow(studentPage);
  await studentPage.getByRole("button", { name: "Envoyer le signalement" }).click();
  await expect(studentPage.getByText("Signalement enregistré.")).toBeVisible();
  await expect(reason).toHaveCount(0);
  await expect(flag).toHaveCount(0);
  // The reviewer reads the reason, not who sent it.
  await teacherPage.goto("/review/items");
  await teacherPage.getByLabel("Programme").selectOption({ label: `Programme ${key}` });
  await teacherPage.getByLabel("État").selectOption("flagged");
  await teacherPage.getByRole("button", { name: "Filtrer" }).click();
  await expect(teacherPage.getByText("1 contenu.")).toBeVisible();
  const flags = teacherPage.locator("section.flags");
  await expect(flags.getByRole("heading")).toHaveText(
    "Signalements d'élèves sur la version 1 : 1",
  );
  await expect(flags).toContainText("La réponse ne dit pas ce qu'est A.");
  await expect(flags).not.toContainText("Léa");
  await expect(flags).not.toContainText("pratique-eleve");
  await expect(teacherPage.getByText(/Signalés au moins une fois : [1-9]/)).toBeVisible();
  // One flag leaves the question in circulation.
  await studentPage.reload();
  await expect(studentPage.getByText("Signalement enregistré.")).toBeVisible();
  await next();

  // Everything is answered for today; the student may start again.
  await expect(
    studentPage.getByText("Tu as répondu à toutes les questions de cette partie aujourd'hui."),
  ).toBeVisible();
  await studentPage.getByRole("link", { name: "Recommencer" }).click();
  await expect(studentPage.getByText("La suite")).toBeVisible();
  await expect(studentPage.getByText("Avant de répondre")).toBeVisible();

  // Back on the map: two right and two wrong answers leave the notion and
  // its chapter fragile, and one notion is still to be started.
  await studentPage.getByRole("link", { name: "Retour au programme" }).click();
  await expect(node("tend vers").locator(".state")).toHaveText(/Fragile/);
  await expect(chapterState).toHaveText(/Fragile/);
  await expect(countdown).toContainText("1 notion pas encore travaillée");
  await expect(node("Raisonnement par récurrence").locator(".state")).toHaveText(
    /Pas encore travaillé/,
  );
  await expect(node("Suites et récurrence")).toContainText("Verrouillé");
  await noOverflow(studentPage);

  // Every answer was scheduled for a later day: nothing is due yet.
  await studentPage.getByRole("link", { name: "Aucune révision en attente" }).click();
  await expect(studentPage.getByRole("heading", { name: "Mes révisions" })).toBeVisible();
  await expect(studentPage.getByText("Aucune révision à faire pour l'instant")).toBeVisible();
  await noOverflow(studentPage);
});
