import { expect, test, type Locator, type Page } from "@playwright/test";
import {
  expectAccessible,
  expectVisibleFocus,
  linkSentTo,
  signIn,
  visit,
} from "./helpers.ts";

const upload = (name: string, document: unknown) => ({
  name,
  mimeType: "application/json",
  buffer: Buffer.from(JSON.stringify(document)),
});

/** The page does not scroll sideways. A failure names what sticks out. */
const noOverflow = async (page: Page) =>
  expect(
    await page.evaluate(() => {
      const width = document.documentElement.clientWidth;
      if (document.documentElement.scrollWidth <= width) return [];
      return [location.pathname].concat(
        [...document.querySelectorAll("body *")]
          .filter((element) => element.getBoundingClientRect().right > width + 1)
          .map((element) => `${element.tagName} ${(element.textContent ?? "").slice(0, 40)}`)
          .slice(-4),
      );
    }),
  ).toEqual([]);

/** Presses Tab, or Shift+Tab, until the element holds the focus. */
async function tabTo(page: Page, target: Locator, key: "Tab" | "Shift+Tab" = "Tab") {
  for (let presses = 0; presses < 60; presses += 1) {
    if (await target.evaluate((element) => element === document.activeElement)) return;
    await page.keyboard.press(key);
  }
  await expect(target).toBeFocused();
}

/** What the browser computes for the text of an element. */
const typography = (target: Locator) =>
  target.evaluate((element) => {
    const style = getComputedStyle(element);
    return {
      family: style.fontFamily,
      letterSpacing: parseFloat(style.letterSpacing) || 0,
      wordSpacing: parseFloat(style.wordSpacing) || 0,
      lineHeight: parseFloat(style.lineHeight) / parseFloat(style.fontSize),
      align: style.textAlign,
    };
  });

// The site runs with the scripted model of development (TUTOR_MODEL=fake).
test("a student signs up, goes through a Today session and the weekly checkpoint, opens a notion on the map, practises, writes to the tutor, and changes a setting by keyboard alone; the map and the formulas are announced; the dyslexia-friendly display holds and reflows", async ({
  page,
  browser,
}) => {
  test.setTimeout(360_000);
  const stamp = Date.now();
  const teacher = `clavier-prof-${stamp}@example.test`;
  const address = `clavier-eleve-${stamp}@example.test`;
  // The e2e database keeps earlier runs. Of two programmes for one subject
  // and year, the student follows the one whose key sorts first: this run's.
  const key = `clavier-${9_999_999_999_999 - stamp}`;
  // A subject no other browser test loads, and that no other test's student follows.
  const programme = {
    key,
    subject: "biologie-ecologie-specialite",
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
        code: "EC",
        type: "theme",
        wording: "Dynamique des populations",
        children: [
          {
            code: "EC.1",
            type: "chapter",
            wording: "Croissance d'une population",
            children: [
              {
                code: "EC.1.C1",
                type: "notion",
                wording: "Modèle exponentiel : $N_{t+1} = 2N_t$.",
              },
            ],
          },
          {
            code: "EC.2",
            type: "chapter",
            wording: "Régulation d'une population",
            children: [
              { code: "EC.2.C1", type: "notion", wording: "Capacité de charge du milieu." },
            ],
          },
        ],
      },
    ],
    prerequisites: [{ node: "EC.2", requires: "EC.1" }],
  };
  const credits = {
    nodes: ["EC.1.C1"],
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
        ref: `clavier-${stamp}-a`,
        type: "qcm",
        ...credits,
        body: {
          prompt: "Si $N_{t+1} = 2N_t$ et $N_0 = 5$, alors $N_2$ vaut :",
          choices: ["10", "20", "25"],
          correct: 1,
          explanation: "On double deux fois : $5 \\times 2 \\times 2 = 20$.",
        },
      },
      {
        ref: `clavier-${stamp}-b`,
        type: "short-answer",
        ...credits,
        body: {
          prompt: "Comment appelle-t-on une croissance où l'effectif double à chaque génération ?",
          answer: "Une croissance exponentielle.",
          accept: { kind: "text", answers: ["exponentielle", "croissance exponentielle"] },
        },
      },
      {
        ref: `clavier-${stamp}-c`,
        type: "short-answer",
        ...credits,
        body: {
          prompt: "Simplifie $\\frac{4n}{2}$.",
          answer: "$2n$",
          accept: { kind: "maths", expected: "2*n" },
        },
      },
    ],
  };

  // Set-up, with the mouse: an admin loads the programme and the items, a
  // reviewer signs both off, and the tutor is opened.
  const teacherPage = await (await browser.newContext()).newPage();
  await signIn(teacherPage, teacher);
  await signIn(page, "admin-e2e@example.test");
  await page.goto("/admin");
  await page.getByLabel("Adresse e-mail du compte").fill(teacher);
  await page.getByRole("button", { name: "Enregistrer" }).click();
  await expect(page.getByText("Le rôle est enregistré")).toBeVisible();
  await page.goto("/review/distress");
  const approve = page.getByRole("button", { name: "Approuver cette formulation" });
  await expect(
    page.getByRole("heading", { name: "Message d'aide en cas de détresse" }),
  ).toBeVisible();
  if ((await approve.count()) > 0) {
    await page.getByLabel(/J'ai relu ce texte/).check();
    await approve.click();
    await expect(page.getByText("La formulation est approuvée")).toBeVisible();
  }
  await page.goto("/admin");
  await page.getByLabel("Plafond mensuel de dépense d'IA, en euros").fill("1000");
  await page.getByLabel("Messages au tuteur par élève et par jour (1 à 200)").fill("30");
  await page.getByRole("button", { name: "Valider les limites" }).click();
  await expect(page.getByText("Le tuteur répond.")).toBeVisible();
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
  const approveItem = teacherPage.getByRole("button", { name: "Approuver" });
  for (let left = 2; left >= 0; left -= 1) {
    await approveItem.first().click();
    await expect(approveItem).toHaveCount(left);
  }

  // The student, on a phone. From the first page to the settings, the
  // keyboard alone: Tab, Shift+Tab, Enter, Space, and the arrows.
  const student = await (await browser.newContext()).newPage();
  await student.setViewportSize({ width: 375, height: 800 });
  // The browser talks to the site only: fonts and icons included.
  const elsewhere: string[] = [];
  student.on("request", (request) => {
    const url = new URL(request.url());
    if (url.hostname !== "localhost" && url.protocol !== "data:") elsewhere.push(request.url());
  });
  const heading = student.getByRole("heading", { level: 1 });
  const verdict = student.locator("#verdict");
  const validate = student.getByRole("button", { name: "Valider", exact: true });
  /** Tab to the element, check that the focus shows, and press the key. */
  const press = async (target: Locator, key: "Enter" | "Space") => {
    await tabTo(student, target);
    await expectVisibleFocus(target);
    await student.keyboard.press(key);
  };
  /** Chooses an option of a closed list with the arrow keys. */
  const choose = async (select: Locator, value: string) => {
    await tabTo(student, select);
    for (let presses = 0; presses < 40 && (await select.inputValue()) !== value; presses += 1) {
      await student.keyboard.press("ArrowDown");
    }
    await expect(select).toHaveValue(value);
  };
  /** States a confidence: Tab reaches the group, the arrows choose in it. */
  const confidence = async (label: string) => {
    const wanted = student.getByRole("radio", { name: label, exact: true });
    await tabTo(student, student.getByRole("radio", { name: "Je ne sais pas" }));
    await student.keyboard.press("Space");
    for (let presses = 0; presses < 3 && !(await wanted.isChecked()); presses += 1) {
      await student.keyboard.press("ArrowDown");
    }
    await expect(wanted).toBeChecked();
    await press(student.getByRole("button", { name: "Valider ma confiance" }), "Enter");
    await expect(student.getByText(`Ta confiance : ${label}`)).toBeVisible();
  };
  /**
   * Answers the question shown, whichever of the three it is: the QCM with
   * Space and the arrows, the maths answer partly with the keypad, the text
   * typed and sent with Enter.
   */
  const answer = async () => {
    const choices = student.getByRole("group", { name: "Ta réponse" }).getByRole("radio");
    const keypad = student.getByRole("group", { name: "Clavier de maths" });
    const field = student.getByLabel("Ta réponse");
    if ((await choices.count()) > 0) {
      // The choices come in an order of their own.
      const right = student.getByRole("radio", { name: "20" });
      await tabTo(student, choices.first());
      await expectVisibleFocus(choices.first());
      await student.keyboard.press("Space");
      for (let presses = 0; presses < 2 && !(await right.isChecked()); presses += 1) {
        await student.keyboard.press("ArrowDown");
      }
      await expect(right).toBeChecked();
      await press(validate, "Enter");
      return "qcm";
    }
    if ((await keypad.count()) > 0) {
      await tabTo(student, field);
      await student.keyboard.type("2*");
      // A key of the keypad, reached with Tab, inserts at the caret and
      // keeps the focus.
      const key = keypad.getByRole("button", { name: "Insérer n (" });
      await press(key, "Enter");
      await expect(field).toHaveValue("2*n");
      await expect(key).toBeFocused();
      await press(validate, "Enter");
      return "maths";
    }
    await tabTo(student, field);
    await expectVisibleFocus(field);
    await student.keyboard.type("Exponentielle");
    await student.keyboard.press("Enter");
    return "text";
  };

  await visit(student, "/");
  await expect(student.locator("html")).toHaveAttribute("lang", "fr");
  await expect(student).toHaveTitle("Accueil · Assistant Terminale");

  // The first stop of the Tab key is the skip link, which leads to the content.
  await student.keyboard.press("Tab");
  const skip = student.getByRole("link", { name: "Aller au contenu" });
  await expectVisibleFocus(skip);
  await expect(skip).toBeInViewport();
  await student.keyboard.press("Enter");
  await expect(student.locator("main")).toBeFocused();
  // The landmarks: one navigation, one main.
  await expect(student.getByRole("navigation", { name: "Navigation principale" })).toHaveCount(1);
  await expect(student.getByRole("main")).toHaveCount(1);

  // Signing in.
  await press(student.getByRole("link", { name: "Se connecter" }), "Enter");
  await expect(heading).toHaveText("Se connecter");
  // After the move, the focus is on the new page's heading, and shows.
  await expectVisibleFocus(heading);
  await expect(student).toHaveTitle("Se connecter · Assistant Terminale");
  const email = student.getByLabel("Adresse e-mail");
  await tabTo(student, email);
  await expectVisibleFocus(email);
  await student.keyboard.type(address);
  await student.keyboard.press("Enter");
  await expect(heading).toHaveText("Regarde ta boîte mail");
  // The link arrives by email: opening it is the mail application's part.
  await visit(student, await linkSentTo(address));
  await press(student.getByRole("button", { name: "Continuer" }), "Space");

  // Signing up: the profile, field by field.
  await expect(heading).toHaveText("Ton profil");
  await expectVisibleFocus(heading);
  await tabTo(student, student.getByLabel("Pseudo"));
  await student.keyboard.type("Léa");
  await choose(student.getByLabel("Mois"), "6");
  await choose(
    student.getByLabel("Année", { exact: true }),
    String(new Date().getFullYear() - 17),
  );
  await choose(student.getByLabel("Première spécialité"), "biologie-ecologie");
  await choose(student.getByLabel("Deuxième spécialité"), "eppcs");
  const consent = student.getByLabel(/J'accepte/);
  await press(consent, "Space");
  await expect(consent).toBeChecked();
  await press(student.getByRole("button", { name: "Créer mon profil" }), "Enter");
  await expect(heading).toHaveText("Bonjour Léa");
  await expectVisibleFocus(heading);

  // The Today session: three questions, then the reflection.
  await press(student.getByRole("link", { name: "Ma séance du jour" }), "Enter");
  await expect(heading).toHaveText("Ma séance du jour");
  await press(student.getByRole("button", { name: "Commencer ma séance" }), "Enter");
  await expect(heading).toHaveText(/Question 1 sur 3/);
  await expectVisibleFocus(heading);
  // The control that reports a question: opened, filled, and sent.
  await press(student.getByText("Signaler un problème"), "Enter");
  const reason = student.getByLabel("Qu'est-ce qui est faux ou peu clair ?");
  await tabTo(student, reason);
  await expectVisibleFocus(reason);
  await student.keyboard.type("L'énoncé me semble ambigu.");
  await press(student.getByRole("button", { name: "Envoyer le signalement" }), "Enter");
  await expect(student.getByText("Signalement enregistré.")).toBeVisible();
  const answered: string[] = [];
  for (let question = 1; question <= 3; question += 1) {
    await expect(heading).toHaveText(new RegExp(`Question ${question} sur 3`));
    await confidence(question === 1 ? "Assez sûr" : "Je ne sais pas");
    answered.push(await answer());
    // The verdict is a polite status region; it takes the focus, and shows it.
    await expect(verdict.getByRole("heading")).toHaveText("Bonne réponse");
    await expect(verdict).toHaveAttribute("role", "status");
    await expect(verdict.getByRole("img", { name: "Correct", exact: true })).toBeVisible();
    await expectVisibleFocus(verdict);
    await press(student.getByRole("link", { name: "Continuer" }), "Enter");
  }
  expect(answered.sort()).toEqual(["maths", "qcm", "text"]);
  await expect(heading).toHaveText("Bilan de la séance");
  await expectVisibleFocus(heading);
  await tabTo(student, student.getByLabel("Qu'est-ce qui a été le plus difficile ?"));
  await student.keyboard.type("Le calcul avec le clavier.");
  await press(student.getByRole("button", { name: "Enregistrer et terminer" }), "Enter");
  await expect(heading).toHaveText("Séance terminée");
  await expect(student.getByText("Tu as répondu à 3 questions sur 3.")).toBeVisible();
  await press(student.getByRole("link", { name: "Retour à l'accueil" }), "Enter");
  await expect(heading).toHaveText("Bonjour Léa");

  // The weekly checkpoint: the same three questions, no verdict on the way.
  await press(student.getByRole("link", { name: "Test de la semaine" }), "Enter");
  await expect(heading).toHaveText("Test de la semaine");
  await press(student.getByRole("button", { name: "Commencer le test" }), "Enter");
  for (let question = 1; question <= 3; question += 1) {
    await expect(heading).toHaveText(`Test de la semaine · Question ${question} sur 3`);
    await expectVisibleFocus(heading);
    await answer();
  }
  await expect(heading).toHaveText("Résultat du test de la semaine");
  await expectVisibleFocus(heading);
  await expect(student.getByText("Ton score : 3 sur 3 (100 %).")).toBeVisible();

  // The map: a chapter opens from the keyboard, and its notion shows.
  await press(student.getByRole("link", { name: "Retour à l'accueil" }), "Enter");
  await expect(heading).toHaveText("Bonjour Léa");
  await press(student.getByRole("link", { name: "Mon programme" }), "Enter");
  await expect(heading).toHaveText("Mon programme");
  await expectVisibleFocus(heading);
  await expect(student).toHaveTitle("Mon programme · Assistant Terminale");
  const subject = student
    .locator("section")
    .filter({ has: student.getByRole("heading", { name: `Programme ${key}` }) });
  const chapter = subject.locator("summary").filter({ hasText: "Croissance d'une population" });
  const notion = subject.locator("li.node").filter({ hasText: "Modèle exponentiel" }).last();
  await expect(notion).toBeHidden();
  await press(chapter, "Enter");
  await expect(notion).toBeVisible();
  await expectAccessible(student);

  // Every state of the map is said in words; its symbol is hidden from a
  // screen reader, which reads the words alone.
  const legend = student.locator("ul.legend");
  for (const words of [
    "Solide",
    "Fragile",
    "Pas encore travaillé",
    "À revoir",
    "Verrouillé",
    "Hors épreuve",
  ]) {
    await expect(legend).toContainText(words);
  }
  for (const state of await student.locator(".state").all()) {
    const spoken = await state.evaluate((element) => {
      const copy = element.cloneNode(true) as HTMLElement;
      for (const hidden of copy.querySelectorAll('[aria-hidden="true"]')) hidden.remove();
      return copy.textContent?.trim() ?? "";
    });
    expect(spoken).toMatch(/^(Solide|Fragile|Pas encore travaillé|À revoir|Hors épreuve \d{4})$/);
  }

  // The formula of the notion, in the accessibility tree: MathML, read by a
  // screen reader; the drawn formula is hidden from it.
  await expect(notion.locator(".katex-html")).toHaveAttribute("aria-hidden", "true");
  await expect(notion.locator(".katex-mathml math")).toHaveCount(1);
  const tree = await notion.ariaSnapshot();
  expect(tree).toContain("math");
  expect(tree).toContain("Modèle exponentiel");

  // Practice, from the map: everything was answered today, so once more.
  await press(
    student.getByRole("link", { name: "S'entraîner : Croissance d'une population" }),
    "Enter",
  );
  await expect(heading).toHaveText("Entraînement");
  await expect(student).toHaveTitle("Entraînement · Assistant Terminale");
  await press(student.getByRole("link", { name: "Recommencer" }), "Enter");
  await expect(student.getByText("Vérifié par un enseignant")).toBeVisible();
  await confidence("Certain");
  await answer();
  await expect(verdict.getByRole("heading")).toHaveText("Bonne réponse");
  await expectVisibleFocus(verdict);
  await expectAccessible(student);

  // Back to the home page through the navigation, going backwards.
  const home = student
    .getByRole("navigation", { name: "Navigation principale" })
    .getByRole("link", { name: "Accueil" });
  await tabTo(student, home, "Shift+Tab");
  await expectVisibleFocus(home);
  await student.keyboard.press("Enter");
  await expect(heading).toHaveText("Bonjour Léa");
  await expectVisibleFocus(heading);

  // The tutor: a message is typed and sent, and the reply arrives.
  await press(student.getByRole("link", { name: "Tuteur" }), "Enter");
  await expect(heading).toHaveText("Tuteur");
  const message = student.getByLabel("Ton message");
  await tabTo(student, message);
  await expectVisibleFocus(message);
  await student.keyboard.type("Qu'est-ce que la capacité de charge du milieu ?");
  await press(student.getByRole("button", { name: "Envoyer", exact: true }), "Enter");
  await expect(
    student.locator('[aria-live="polite"] article.tutor-reply'),
  ).toContainText("Réponse d'essai du tuteur.");
  await expect(
    student.getByText("Il te reste 29 messages au tuteur aujourd'hui, sur 30."),
  ).toBeVisible();
  await expectAccessible(student);

  // Settings: the dyslexia-friendly display is turned on with Space.
  await tabTo(student, home, "Shift+Tab");
  await student.keyboard.press("Enter");
  await expect(heading).toHaveText("Bonjour Léa");
  await press(student.getByRole("link", { name: "Réglages" }), "Enter");
  await expect(heading).toHaveText("Réglages");
  await expectAccessible(student);
  const body = student.locator("body");
  const before = await typography(body);
  expect(before.family).not.toContain("OpenDyslexic");
  const option = student.getByLabel("Affichage adapté à la dyslexie");
  await expect(option).not.toBeChecked();
  await press(option, "Space");
  await expect(option).toBeChecked();
  await press(student.getByRole("button", { name: "Valider l'affichage" }), "Enter");
  // The page comes back on the same address: the message that says it is
  // saved takes the focus, so that it is read.
  const saved = student.getByRole("status").filter({ hasText: "L'affichage est enregistré." });
  await expectVisibleFocus(saved);
  await expect(option).toBeChecked();
  await expect(body).toHaveClass(/\bdyslexia\b/);
  // The keyboard part ends here.

  const after = await typography(body);
  expect(after.family).toMatch(/^"?OpenDyslexic"?, Verdana, Tahoma, "Trebuchet MS", sans-serif$/);
  expect(after.letterSpacing).toBeGreaterThan(before.letterSpacing);
  expect(after.wordSpacing).toBeGreaterThan(before.wordSpacing);
  expect(after.lineHeight).toBeGreaterThan(before.lineHeight);
  expect(after.align).toBe("left");
  // The font is the site's own file, and it has loaded.
  expect(
    await student.evaluate(async () => {
      await document.fonts.ready;
      return document.fonts.check('16px "OpenDyslexic"');
    }),
  ).toBe(true);
  // Paragraphs stand further apart.
  const paragraph = student.locator("main p").last();
  expect(
    await paragraph.evaluate(
      (element) =>
        parseFloat(getComputedStyle(element).marginTop) /
        parseFloat(getComputedStyle(element).fontSize),
    ),
  ).toBeGreaterThanOrEqual(1.5);
  await expectAccessible(student);
  await noOverflow(student);

  // It survives a reload: the page arrives with it, from the server.
  await student.reload();
  await expect(body).toHaveClass(/\bdyslexia\b/);
  expect(await (await student.request.get("/settings")).text()).toContain(
    '<body class="dyslexia">',
  );
  // On the map, the text follows; a formula keeps KaTeX's own font.
  await visit(student, "/programme");
  await chapter.click();
  await expect(notion).toBeVisible();
  expect((await typography(notion)).family).toContain("OpenDyslexic");
  const formula = await typography(notion.locator(".katex").first());
  expect(formula.family).toContain("KaTeX_Main");
  expect(formula.family).not.toContain("OpenDyslexic");
  expect(formula.letterSpacing).toBe(0);
  await expectAccessible(student);
  await noOverflow(student);

  // Back and Forward return to a page as it was left: the focus is not
  // moved to the heading, and the browser restores the scroll position.
  await student.getByRole("link", { name: "Retour", exact: true }).click();
  await expect(heading).toHaveText("Bonjour Léa");
  await student.goBack();
  await expect(heading).toHaveText("Mon programme");
  await expect(heading).not.toBeFocused();

  // It follows the student to another device: a new browser, the same account.
  const phone = await (await browser.newContext()).newPage();
  await signIn(phone, address);
  await expect(phone.locator("body")).toHaveClass(/\bdyslexia\b/);
  await phone.close();
  // And another account is not affected.
  await page.reload();
  await expect(page.locator("body")).not.toHaveClass(/\bdyslexia\b/);

  // Reflow, in either display: no sideways scrolling at 320 px wide, nor
  // with the text at 200%.
  const practice = "/practice/EC.1?again=1";
  for (const display of ["dyslexia", "default"]) {
    if (display === "default") {
      await visit(student, "/settings");
      await option.uncheck();
      await student.getByRole("button", { name: "Valider l'affichage" }).click();
      await expect(saved).toBeVisible();
      await expect(body).not.toHaveClass(/\bdyslexia\b/);
    }
    await student.setViewportSize({ width: 320, height: 640 });
    for (const path of [
      "/",
      "/programme",
      "/tutor",
      "/settings",
      "/account",
      "/checkpoint",
      "/today",
      practice,
    ]) {
      await student.goto(path);
      await expect(heading).toBeVisible();
      if (path === practice) await expect(student.getByText("Vérifié par")).toBeVisible();
      await noOverflow(student);
    }
    if (display === "dyslexia") {
      // Another session, question by question, the maths keypad included,
      // in the wider font.
      await visit(student, "/today");
      await student.getByRole("button", { name: "Faire une autre séance" }).click();
      const seen: string[] = [];
      for (let question = 1; question <= 3; question += 1) {
        await expect(heading).toHaveText(new RegExp(`Question ${question} sur 3`));
        await noOverflow(student);
        await student.getByLabel("Certain", { exact: true }).check();
        await student.getByRole("button", { name: "Valider ma confiance" }).click();
        await expect(student.getByText("Ta confiance : Certain")).toBeVisible();
        const keypad = student.getByRole("group", { name: "Clavier de maths" });
        if ((await keypad.count()) > 0) {
          seen.push("maths");
          // Every key stays within the screen, large enough for a finger.
          for (const key of await keypad.getByRole("button").all()) {
            const box = (await key.boundingBox())!;
            expect(box.x + box.width).toBeLessThanOrEqual(320);
            expect(box.height).toBeGreaterThanOrEqual(44);
          }
          await noOverflow(student);
          await expectAccessible(student);
          await student.getByLabel("Ta réponse").fill("2*n");
        } else if ((await student.getByRole("radio", { name: "20" }).count()) > 0) {
          await student.getByRole("radio", { name: "20" }).check();
        } else {
          await student.getByLabel("Ta réponse").fill("Exponentielle");
        }
        await noOverflow(student);
        await validate.click();
        await expect(verdict.getByRole("heading")).toHaveText("Bonne réponse");
        await noOverflow(student);
        await student.getByRole("link", { name: "Continuer" }).click();
      }
      expect(seen).toEqual(["maths"]);
      await expect(heading).toHaveText("Bilan de la séance");
      await noOverflow(student);
    }
    await student.setViewportSize({ width: 640, height: 800 });
    for (const path of ["/", "/programme", "/tutor", "/settings"]) {
      await student.goto(path);
      await student.addStyleTag({ content: "html { font-size: 200% !important; }" });
      await expect(heading).toBeVisible();
      await noOverflow(student);
    }
  }

  // The pages before an account exists, at 320 px.
  const visitor = await (await browser.newContext()).newPage();
  await visitor.setViewportSize({ width: 320, height: 640 });
  await visitor.goto("/sign-in?error=expired");
  await expect(visitor.getByRole("heading", { name: "Se connecter" })).toBeVisible();
  // Arriving with a refusal, the page gives it the focus: it is read first.
  await expect(visitor.locator("#sign-in-error")).toBeFocused();
  await noOverflow(visitor);
  // The privacy notice is public, linked from every page's footer.
  await visitor.getByRole("contentinfo").getByRole("link", { name: "Confidentialité" }).click();
  await expect(
    visitor.getByRole("heading", { name: "Tes données et ta vie privée" }),
  ).toBeVisible();
  await expectAccessible(visitor);
  await noOverflow(visitor);
  await signIn(visitor, `clavier-visiteur-${stamp}@example.test`);
  await expect(visitor.getByRole("heading", { name: "Ton profil" })).toBeVisible();
  await noOverflow(visitor);
  await visitor.close();

  // A student who asked the system for less motion gets none.
  await student.emulateMedia({ reducedMotion: "reduce" });
  await student.goto("/programme");
  expect(
    await student.evaluate(() => {
      const probe = document.createElement("div");
      probe.style.transition = "opacity 2s";
      probe.style.animation = "spin 2s infinite";
      document.body.append(probe);
      const style = getComputedStyle(probe);
      return {
        transition: style.transitionDuration,
        animation: style.animationDuration,
        repeats: style.animationIterationCount,
        running: document.getAnimations().length,
      };
    }),
  ).toEqual({ transition: "1e-05s", animation: "1e-05s", repeats: "1", running: 0 });

  expect(elsewhere).toEqual([]);
});
