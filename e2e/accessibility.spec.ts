import { expect, test, type Locator, type Page } from "@playwright/test";
import { expectAccessible, expectVisibleFocus, linkSentTo, signIn } from "./helpers.ts";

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
test("a student signs in, opens a notion on the map, answers a QCM and a short answer, and writes to the tutor by keyboard alone; the map and the formulas are announced; the dyslexia-friendly display holds", async ({
  page,
  browser,
}) => {
  test.setTimeout(240_000);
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
  await expect(page.getByText("Lot importé : 2 nouveau(x)")).toBeVisible();
  await teacherPage.goto("/review/items");
  await teacherPage.getByLabel("Programme").selectOption({ label: `Programme ${key}` });
  await teacherPage.getByRole("button", { name: "Filtrer" }).click();
  const approveItem = teacherPage.getByRole("button", { name: "Approuver" });
  for (let left = 1; left >= 0; left -= 1) {
    await approveItem.first().click();
    await expect(approveItem).toHaveCount(left);
  }

  // The student's account, created once: the profile is not a keyboard flow
  // of its own here. Then the student signs out.
  const student = await (await browser.newContext()).newPage();
  await student.setViewportSize({ width: 375, height: 800 });
  // The browser talks to the site only: fonts and icons included.
  const elsewhere: string[] = [];
  student.on("request", (request) => {
    const url = new URL(request.url());
    if (url.hostname !== "localhost" && url.protocol !== "data:") elsewhere.push(request.url());
  });
  await signIn(student, address);
  await student.getByLabel("Pseudo").fill("Léa");
  await student.getByLabel("Mois").selectOption("6");
  await student
    .getByLabel("Année", { exact: true })
    .selectOption(String(new Date().getFullYear() - 17));
  await student.getByLabel("Première spécialité").selectOption("biologie-ecologie");
  await student.getByLabel("Deuxième spécialité").selectOption("eppcs");
  await student.getByLabel(/J'accepte/).check();
  await student.getByRole("button", { name: "Créer mon profil" }).click();
  await expect(student.getByRole("heading", { name: "Bonjour Léa" })).toBeVisible();
  await student.getByRole("button", { name: "Se déconnecter" }).click();
  await expect(student.getByRole("link", { name: "Se connecter" })).toBeVisible();

  // From here on, the keyboard alone: Tab, Shift+Tab, Enter, Space, arrows.
  const heading = student.getByRole("heading", { level: 1 });
  await student.goto("/");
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
  const signInLink = student.getByRole("link", { name: "Se connecter" });
  await tabTo(student, signInLink);
  await expectVisibleFocus(signInLink);
  await student.keyboard.press("Enter");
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
  await student.goto(await linkSentTo(address));
  const proceed = student.getByRole("button", { name: "Continuer" });
  await tabTo(student, proceed);
  await expectVisibleFocus(proceed);
  await student.keyboard.press("Space");
  await expect(heading).toHaveText("Bonjour Léa");

  // The map: a chapter opens from the keyboard, and its notion shows.
  const mapLink = student.getByRole("link", { name: "Mon programme" });
  await tabTo(student, mapLink);
  await student.keyboard.press("Enter");
  await expect(heading).toHaveText("Mon programme");
  await expectVisibleFocus(heading);
  await expect(student).toHaveTitle("Mon programme · Assistant Terminale");
  const subject = student
    .locator("section")
    .filter({ has: student.getByRole("heading", { name: `Programme ${key}` }) });
  const chapter = subject.locator("summary").filter({ hasText: "Croissance d'une population" });
  const notion = subject.locator("li.node").filter({ hasText: "Modèle exponentiel" }).last();
  await expect(notion).toBeHidden();
  await tabTo(student, chapter);
  await expectVisibleFocus(chapter);
  await student.keyboard.press("Enter");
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
  await expect(notion.locator(".state")).toHaveText(/Pas encore travaillé/);
  await expect(
    subject.locator("li.node").filter({ hasText: "Régulation d'une population" }).last(),
  ).toContainText("Verrouillé : maîtrise d'abord Croissance d'une population");

  // The formula of the notion, in the accessibility tree: MathML, read by a
  // screen reader; the drawn formula is hidden from it.
  await expect(notion.locator(".katex-html")).toHaveAttribute("aria-hidden", "true");
  await expect(notion.locator(".katex-mathml math")).toHaveCount(1);
  const tree = await notion.ariaSnapshot();
  expect(tree).toContain("math");
  expect(tree).toContain("Modèle exponentiel");

  // Practice: the QCM.
  const practise = student.getByRole("link", {
    name: "S'entraîner : Croissance d'une population",
  });
  await tabTo(student, practise);
  await student.keyboard.press("Enter");
  await expect(heading).toHaveText("Entraînement");
  await expect(student.getByText("alors")).toBeVisible();
  await expect(student).toHaveTitle("Entraînement · Assistant Terminale");
  // The confidence: Tab reaches the group, the arrows choose in it.
  const unsure = student.getByRole("radio", { name: "Je ne sais pas" });
  await tabTo(student, unsure);
  await expectVisibleFocus(unsure);
  await student.keyboard.press("ArrowDown");
  await student.keyboard.press("ArrowDown");
  await expect(student.getByRole("radio", { name: "Assez sûr" })).toBeChecked();
  await tabTo(student, student.getByRole("button", { name: "Valider ma confiance" }));
  await student.keyboard.press("Enter");
  await expect(student.getByText("Ta confiance : Assez sûr")).toBeVisible();
  // The answer: Tab reaches the first choice, Space takes it, and the arrows
  // move on to the right one. The choices come in an order of their own.
  const choices = student.getByRole("group", { name: "Ta réponse" }).getByRole("radio");
  const right = student.getByRole("radio", { name: "20" });
  await tabTo(student, choices.first());
  await expectVisibleFocus(choices.first());
  await student.keyboard.press("Space");
  await expect(choices.first()).toBeChecked();
  for (let presses = 0; presses < 2 && !(await right.isChecked()); presses += 1) {
    await student.keyboard.press("ArrowDown");
  }
  await expect(right).toBeChecked();
  const validate = student.getByRole("button", { name: "Valider", exact: true });
  await tabTo(student, validate);
  await expectVisibleFocus(validate);
  await student.keyboard.press("Enter");
  // The verdict is a polite status region; it takes the focus, and shows it.
  const feedback = student.getByRole("status");
  await expect(feedback.getByRole("heading")).toHaveText("Bonne réponse");
  await expect(feedback.getByRole("img", { name: "Correct", exact: true })).toBeVisible();
  await expectVisibleFocus(feedback);
  await expectAccessible(student);

  // The short answer, typed, and sent with Enter.
  const onwards = student.getByRole("link", { name: "Question suivante" });
  await tabTo(student, onwards);
  await student.keyboard.press("Enter");
  await expect(student.getByText("Comment appelle-t-on")).toBeVisible();
  await tabTo(student, unsure);
  await student.keyboard.press("Space");
  await expect(unsure).toBeChecked();
  await tabTo(student, student.getByRole("button", { name: "Valider ma confiance" }));
  await student.keyboard.press("Space");
  await expect(student.getByText("Ta confiance : Je ne sais pas")).toBeVisible();
  const answer = student.getByLabel("Ta réponse");
  await tabTo(student, answer);
  await student.keyboard.type("Exponentielle");
  await student.keyboard.press("Enter");
  await expect(feedback.getByRole("heading")).toHaveText("Bonne réponse");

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
  const tutorLink = student.getByRole("link", { name: "Tuteur" });
  await tabTo(student, tutorLink);
  await student.keyboard.press("Enter");
  await expect(heading).toHaveText("Tuteur");
  const message = student.getByLabel("Ton message");
  await tabTo(student, message);
  await expectVisibleFocus(message);
  await student.keyboard.type("Qu'est-ce que la capacité de charge du milieu ?");
  const send = student.getByRole("button", { name: "Envoyer", exact: true });
  await tabTo(student, send);
  await student.keyboard.press("Enter");
  await expect(
    student.locator('[aria-live="polite"] article.tutor-reply'),
  ).toContainText("Réponse d'essai du tuteur.");
  await expect(
    student.getByText("Il te reste 29 messages au tuteur aujourd'hui, sur 30."),
  ).toBeVisible();
  await expectAccessible(student);

  // The keyboard part is over. The dyslexia-friendly display, from settings.
  await student.goto("/settings");
  await expect(heading).toHaveText("Réglages");
  await expectAccessible(student);
  const body = student.locator("body");
  const before = await typography(body);
  expect(before.family).not.toContain("OpenDyslexic");
  const option = student.getByLabel("Affichage adapté à la dyslexie");
  await expect(option).not.toBeChecked();
  await option.check();
  await student.getByRole("button", { name: "Valider l'affichage" }).click();
  await expect(student.getByText("L'affichage est enregistré.")).toBeVisible();
  await expect(option).toBeChecked();
  await expect(body).toHaveClass(/\bdyslexia\b/);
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
  expect((await student.request.get("/settings")).ok()).toBe(true);
  expect(await (await student.request.get("/settings")).text()).toContain(
    '<body class="dyslexia">',
  );
  // On the map, the text follows; a formula keeps KaTeX's own font.
  await student.goto("/programme");
  await tabTo(student, chapter);
  await student.keyboard.press("Enter");
  await expect(notion).toBeVisible();
  expect((await typography(notion)).family).toContain("OpenDyslexic");
  const formula = await typography(notion.locator(".katex").first());
  expect(formula.family).toContain("KaTeX_Main");
  expect(formula.family).not.toContain("OpenDyslexic");
  expect(formula.letterSpacing).toBe(0);
  await expectAccessible(student);
  await noOverflow(student);

  // It follows the student to another device: a new browser, the same account.
  const phone = await (await browser.newContext()).newPage();
  await signIn(phone, address);
  await expect(phone.locator("body")).toHaveClass(/\bdyslexia\b/);
  await phone.close();
  // And another account is not affected.
  await expect(page.locator("body")).not.toHaveClass(/\bdyslexia\b/);

  // Reflow, in either display: no sideways scrolling at 320 px wide, nor
  // with the text at 200%.
  for (const display of ["dyslexia", "default"]) {
    if (display === "default") {
      await student.goto("/settings");
      await option.uncheck();
      await student.getByRole("button", { name: "Valider l'affichage" }).click();
      await expect(student.getByText("L'affichage est enregistré.")).toBeVisible();
      await expect(body).not.toHaveClass(/\bdyslexia\b/);
    }
    await student.setViewportSize({ width: 320, height: 640 });
    for (const path of ["/", "/programme", "/tutor", "/settings", "/account", "/checkpoint"]) {
      await student.goto(path);
      await expect(heading).toBeVisible();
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
