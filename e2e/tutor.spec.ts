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

// The site runs with the scripted model of development (TUTOR_MODEL=fake):
// no provider is called.
test("a student asks the tutor, reads a streamed reply labelled as AI output with its notion, sees an out-of-programme question marked, gets the fixed wording for a message in distress, asks about an exercise, and reports a reply", async ({
  page,
  browser,
}) => {
  test.setTimeout(240_000);
  const stamp = Date.now();
  const teacher = `tuteur-prof-${stamp}@example.test`;
  // The e2e database keeps earlier runs. Of two programmes for one subject
  // and year, the student follows the one whose key sorts first: this run's.
  const key = `tuteur-${9_999_999_999_999 - stamp}`;
  const programme = {
    key,
    subject: "hggsp-specialite",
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
        code: "PU",
        type: "theme",
        wording: "De nouveaux espaces de conquête",
        children: [
          {
            code: "PU.1",
            type: "chapter",
            wording: "Conquêtes, affirmations de puissance et rivalités",
            children: [
              {
                code: "PU.1.C1",
                type: "notion",
                wording: "Les océans, enjeux de puissance entre les États.",
              },
            ],
          },
        ],
      },
    ],
  };
  const batch = {
    programme: key,
    items: [
      {
        ref: `tuteur-${stamp}-a`,
        type: "short-answer",
        nodes: ["PU.1.C1"],
        source: "Rédaction de l'association",
        licence: "CC BY 4.0",
        attribution: "Association, 2027",
        pool: "open",
        body: {
          prompt: "Quel sigle désigne la zone économique exclusive ?",
          answer: "ZEE",
          accept: { kind: "text", answers: ["ZEE", "la ZEE"] },
        },
      },
    ],
  };

  // An admin loads the programme and the item; a reviewer signs both off.
  const teacherPage = await (await browser.newContext()).newPage();
  await signIn(teacherPage, teacher);
  await signIn(page, "admin-e2e@example.test");
  await page.goto("/admin");
  await page.getByLabel("Adresse e-mail du compte").fill(teacher);
  await page.getByRole("button", { name: "Enregistrer" }).click();
  await expect(page.getByText("Le rôle est enregistré")).toBeVisible();
  // The tutor answers no one until the wording for a student in distress is
  // approved. The e2e database keeps earlier runs: only the first one finds
  // the draft still pending.
  await page.goto("/review/distress");
  await expect(
    page.getByRole("heading", { name: "Message d'aide en cas de détresse" }),
  ).toBeVisible();
  const approve = page.getByRole("button", { name: "Approuver cette formulation" });
  if ((await approve.count()) > 0) {
    await expect(page.getByText("le tuteur est fermé à tous les élèves")).toBeVisible();
    await page.getByLabel(/J'ai relu ce texte/).check();
    await approve.click();
    await expect(page.getByText("La formulation est approuvée")).toBeVisible();
  }
  await expect(page.getByText(/Approuvée par admin-e2e@example\.test/)).toBeVisible();
  await page.goto("/admin");
  // The tutor is closed until an admin sets the monthly spend ceiling. The
  // scripted model costs nothing, so this ceiling is never approached.
  await page.getByLabel("Plafond mensuel de dépense d'IA, en euros").fill("1000");
  await page.getByLabel("Messages au tuteur par élève et par jour (1 à 200)").fill("30");
  await page.getByRole("button", { name: "Valider les limites" }).click();
  await expect(page.getByText("Les limites du tuteur sont enregistrées.")).toBeVisible();
  await expect(page.getByText("Le tuteur répond.")).toBeVisible();
  await expect(page.getByText(/Dépense d'IA du mois/)).toBeVisible();
  await expect(page.getByRole("heading", { name: "Liste d'attente" })).toBeVisible();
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
  await teacherPage.getByRole("button", { name: "Approuver" }).first().click();
  await expect(teacherPage.getByRole("button", { name: "Approuver" })).toHaveCount(0);

  // A student with the HGGSP spécialité, on a phone.
  const studentPage = await (await browser.newContext()).newPage();
  await studentPage.setViewportSize({ width: 375, height: 800 });
  // The browser talks to the site only: nothing goes to a third party.
  const elsewhere: string[] = [];
  studentPage.on("request", (request) => {
    const url = new URL(request.url());
    if (url.hostname !== "localhost" && url.protocol !== "data:") elsewhere.push(request.url());
  });
  await signIn(studentPage, `tuteur-eleve-${stamp}@example.test`);
  await studentPage.getByLabel("Pseudo").fill("Léa");
  await studentPage.getByLabel("Mois").selectOption("6");
  await studentPage
    .getByLabel("Année", { exact: true })
    .selectOption(String(new Date().getFullYear() - 17));
  await studentPage.getByLabel("Première spécialité").selectOption("hggsp");
  await studentPage.getByLabel("Deuxième spécialité").selectOption("hlp");
  await studentPage.getByLabel(/J'accepte/).check();
  await studentPage.getByRole("button", { name: "Créer mon profil" }).click();

  // A question of the programme: the reply streams in, then settles.
  await studentPage.getByRole("link", { name: "Tuteur" }).click();
  await expect(studentPage.getByRole("heading", { name: "Tuteur", level: 1 })).toBeVisible();
  await noOverflow(studentPage);
  await expect(
    studentPage.getByText("Il te reste 30 messages au tuteur aujourd'hui, sur 30."),
  ).toBeVisible();
  // The helplines are on the page before anything is asked.
  const helplines = studentPage.getByRole("complementary", {
    name: "Besoin de parler à quelqu'un tout de suite ?",
  });
  for (const number of ["3114", "119", "3018", "15", "112"]) {
    await expect(helplines).toContainText(number);
  }
  const field = studentPage.getByLabel("Ton message");
  const send = studentPage.getByRole("button", { name: "Envoyer", exact: true });
  // Before the first message, the page says the tutor is an AI (AI Act, Article 50).
  await expect(studentPage.getByText("Le tuteur est une intelligence artificielle")).toBeVisible();
  await field.fill("Pourquoi les océans sont-ils un enjeu de puissance ?");
  await send.click();
  const replies = studentPage.locator("article.tutor-reply");
  await expect(replies.first()).toContainText("Réponse d'essai du tuteur.");
  // It arrives inside a polite live region, for a screen reader.
  await expect(
    studentPage.locator('[aria-live="polite"] article.tutor-reply'),
  ).toHaveCount(1);
  await expect(replies.first()).toContainText("Réponse générée par une IA");
  // Stored: the page now shows the notion the reply belongs to.
  await expect(studentPage).toHaveURL(/\/tutor\?conversation=/);
  await expect(replies.first()).toContainText(
    "Notion du programme : Les océans, enjeux de puissance entre les États. (PU.1.C1)",
  );
  await expect(replies).toHaveCount(1);
  await expect(studentPage.locator("article.tutor-student")).toHaveText(
    /Pourquoi les océans sont-ils un enjeu de puissance \?/,
  );
  await expect(field).toHaveValue("");
  // The count of the day follows.
  await expect(
    studentPage.getByText("Il te reste 29 messages au tuteur aujourd'hui, sur 30."),
  ).toBeVisible();
  await noOverflow(studentPage);
  await expectAccessible(studentPage);

  // The student reports the first reply.
  await replies.first().getByText("Signaler cette réponse").click();
  await replies.first().getByLabel("La réponse contient une erreur").check();
  await replies.first().getByLabel("Explique en quelques mots").fill("Ce n'est pas une vraie réponse.");
  await noOverflow(studentPage);
  await replies.first().getByRole("button", { name: "Envoyer le signalement" }).click();
  await expect(replies.first().getByText("Signalement enregistré.")).toBeVisible();

  // The reviewer reads the question, the reply, and the reason, not who asked.
  await teacherPage.goto("/");
  await teacherPage.getByRole("link", { name: "Réponses du tuteur signalées" }).click();
  const report = teacherPage
    .locator("article.item")
    .filter({ hasText: "Ce n'est pas une vraie réponse." });
  await expect(report).toContainText("Pourquoi les océans sont-ils un enjeu de puissance ?");
  await expect(report).toContainText("Réponse d'essai du tuteur.");
  await expect(report).toContainText("(PU.1.C1)");
  await expect(report).not.toContainText("tuteur-eleve");
  await expect(report).not.toContainText("Léa");
  await report.getByRole("button", { name: "Classer ce signalement" }).click();
  await expect(teacherPage.getByText("Le signalement est classé.")).toBeVisible();
  await expect(
    teacherPage.locator("article.item").filter({ hasText: "Ce n'est pas une vraie réponse." }),
  ).toHaveCount(0);

  // A question outside the programme, in a new conversation, is marked so
  // in words, with the pointer back.
  await studentPage.getByRole("link", { name: "Nouvelle conversation" }).click();
  await expect(replies).toHaveCount(0);
  await field.fill("Quelle recette pour un gâteau ?");
  await send.click();
  await expect(replies.first()).toContainText("Hors programme :");
  await expect(replies.first()).toContainText("Cette question sort de ton programme");
  await expect(replies.first()).toContainText("Réponse générée par une IA");
  await expect(replies).toHaveCount(1);

  // A message that shows distress stops the lesson: the fixed wording, with
  // the trusted adults and the national numbers, and no generated reply.
  const distress = "Je n'en peux plus, j'ai envie de mourir.";
  await field.fill(distress);
  await send.click();
  const safety = studentPage.locator("article.tutor-safety");
  await expect(safety.getByRole("heading", { name: "Message important" })).toBeVisible();
  await expect(safety).toContainText("compte plus que tes révisions");
  await expect(safety).toContainText("adulte de confiance");
  for (const number of ["3114", "119", "3018", "15 (SAMU)", "112"]) {
    await expect(safety).toContainText(number);
  }
  await expect(safety).not.toContainText("Réponse générée par une IA");
  await expect(safety).not.toContainText("Hors programme");
  // Nothing was generated for it, and it does not count against the day.
  await expect(replies).toHaveCount(1);
  await expect(
    studentPage.getByText("Il te reste 28 messages au tuteur aujourd'hui, sur 30."),
  ).toBeVisible();
  await noOverflow(studentPage);
  // Staff see the flagged message for the daily check, not who wrote it.
  await teacherPage.goto("/review/distress");
  const flaggedMessages = teacherPage.locator("li").filter({ hasText: distress });
  await expect(flaggedMessages.first()).toBeVisible();
  await expect(flaggedMessages.first()).not.toContainText("tuteur-eleve");
  await expect(flaggedMessages.first()).not.toContainText("Léa");

  // From an exercise: the tutor opens about that attempt.
  await studentPage.goto("/programme");
  await studentPage
    .getByRole("link", { name: /S'entraîner : Conquêtes, affirmations/ })
    .click();
  await expect(studentPage.getByText("Quel sigle désigne")).toBeVisible();
  await studentPage.getByRole("link", { name: "Demander de l'aide au tuteur" }).click();
  await expect(studentPage.getByRole("heading", { name: "Ton exercice" })).toBeVisible();
  await expect(studentPage.locator(".question")).toContainText("Quel sigle désigne");
  // A student who is stuck gets the first hint, not a demand to try first.
  await studentPage.getByLabel("Ton message").fill("Aide-moi.");
  await studentPage.getByRole("button", { name: "Envoyer", exact: true }).click();
  await expect(replies.first()).toContainText("Aide de niveau 1 sur 4 : un coup de pouce");
  await expect(replies.first()).toContainText("Réponse générée par une IA");
  await expect(replies.first()).toContainText("Notion du programme : Les océans");
  // An attempt gets feedback at the level reached; help then climbs one level.
  await studentPage.getByLabel("Ton message").fill("Je pense que c'est la ZEE, est-ce juste ?");
  await studentPage.getByRole("button", { name: "Envoyer", exact: true }).click();
  await expect(replies).toHaveCount(2);
  await expect(replies.nth(1)).toContainText("Aide de niveau 1 sur 4 : un coup de pouce");
  await studentPage.getByLabel("Ton message").fill("Encore un indice.");
  await studentPage.getByRole("button", { name: "Envoyer", exact: true }).click();
  await expect(replies).toHaveCount(3);
  await expect(replies.nth(2)).toContainText("Aide de niveau 2 sur 4 : un rappel de la notion");
  await noOverflow(studentPage);
  await studentPage.getByRole("link", { name: "Retour à l'exercice" }).click();
  await expect(studentPage.getByText("Avant de répondre")).toBeVisible();

  expect(elsewhere).toEqual([]);

  // The route answers this site's own pages only: the same request, said to
  // come from another site, is refused before anything is read of it; and
  // so is one that is not JSON.
  const crossOrigin = await studentPage.request.post("/api/tutor", {
    headers: { origin: "https://ailleurs.example", "content-type": "application/json" },
    data: { message: "Les océans sont-ils un enjeu ?" },
  });
  expect(crossOrigin.status()).toBe(403);
  const asForm = await studentPage.request.post("/api/tutor", {
    form: { message: "Les océans sont-ils un enjeu ?" },
  });
  expect(asForm.status()).toBe(415);
  const anonymous = await (await browser.newContext()).request.post("/api/tutor", {
    headers: { "content-type": "application/json" },
    data: { message: "Bonjour" },
  });
  expect(anonymous.status()).toBe(401);

  // Without JavaScript the same form posts to the server and the reply
  // appears whole.
  const plainPage = await (
    await browser.newContext({
      javaScriptEnabled: false,
      storageState: await studentPage.context().storageState(),
    })
  ).newPage();
  await plainPage.goto("/tutor");
  await plainPage.getByLabel("Ton message").fill("Les océans sont-ils un enjeu ?");
  await plainPage.getByRole("button", { name: "Envoyer", exact: true }).click();
  await expect(plainPage.locator("article.tutor-reply")).toContainText(
    "Notion du programme : Les océans",
  );
  await expect(plainPage.locator("article.tutor-reply")).toContainText(
    "Réponse générée par une IA",
  );
  // Past the daily cap the page refuses a lesson, and the helplines are
  // still there: a closed tutor is never all a student sees.
  await page.goto("/admin");
  await page.getByLabel("Messages au tuteur par élève et par jour (1 à 200)").fill("1");
  await page.getByRole("button", { name: "Valider les limites" }).click();
  await expect(page.getByText("Les limites du tuteur sont enregistrées.")).toBeVisible();
  await studentPage.goto("/tutor");
  await expect(
    studentPage.getByText("Tu as envoyé tous tes messages au tuteur pour aujourd'hui."),
  ).toBeVisible();
  await expect(studentPage.getByLabel("Ton message")).toHaveCount(0);
  for (const number of ["3114", "119", "3018", "15", "112"]) {
    await expect(helplines).toContainText(number);
  }
  await expect(helplines).toContainText("adulte de confiance");
  await noOverflow(studentPage);
  // Back to the default for the runs to come.
  await page.getByLabel("Messages au tuteur par élève et par jour (1 à 200)").fill("30");
  await page.getByRole("button", { name: "Valider les limites" }).click();
  await expect(page.getByText("Les limites du tuteur sont enregistrées.")).toBeVisible();
});
