import { expect, test } from "@playwright/test";
import { signIn } from "./helpers.ts";

const upload = (name: string, document: unknown) => ({
  name,
  mimeType: "application/json",
  buffer: Buffer.from(JSON.stringify(document)),
});

test("a reviewer sees the check results beside each draft, and the coverage report", async ({
  page,
  browser,
}) => {
  const stamp = Date.now();
  const teacher = `verifications-${stamp}@example.test`;
  const key = `verifications-${stamp}`;
  // A maths subject, for the term list, that no other browser test uses. It is a light one.
  const programme = {
    key,
    subject: "maths-complementaires",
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
        code: "AN",
        type: "theme",
        wording: "Analyse",
        children: [
          {
            code: "AN.1",
            type: "chapter",
            wording: "Suites",
            children: [{ code: "AN.1.C1", type: "notion", wording: "Limite d'une suite." }],
          },
          { code: "AN.2", type: "chapter", wording: "Fonction logarithme" },
        ],
      },
    ],
  };
  const draft = (name: string, type: string, body: unknown) => ({
    ref: `${stamp}-${name}`,
    nodes: ["AN.1.C1"],
    type,
    source: "Rédaction de l'association",
    licence: "CC BY 4.0",
    attribution: "Association, 2027",
    pool: "open",
    body,
  });
  const batch = {
    programme: key,
    items: [
      // The stated answer, 3, is not the expected expression: 6/3 is 2.
      draft("faux", "short-answer", {
        prompt: "Calcule la limite de $\\frac{6n+1}{3n}$.",
        answer: "La limite vaut $3$.",
        accept: { kind: "maths", expected: "6/3" },
      }),
      draft("juste", "short-answer", {
        prompt: "Calcule la limite de $\\frac{4n+1}{2n}$.",
        answer: "La limite vaut $\\frac{4}{2} = 2$.",
        accept: { kind: "maths", expected: "2" },
      }),
      draft("doublon-a", "recall", {
        prompt: "Quand dit-on qu'une suite converge ?",
        answer: "Quand elle admet une limite finie.",
      }),
      draft("doublon-b", "recall", {
        prompt: "Quand dit-on qu'une suite CONVERGE",
        answer: "Quand sa limite est finie.",
      }),
      draft("terme", "recall", {
        prompt: "Exprime la limite à l'aide d'un logarithme.",
        answer: "Une réponse.",
      }),
    ],
  };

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
  await expect(page.getByText("Lot importé : 5 nouveau(x)")).toBeVisible();

  // The reviewer, on a phone, reads the results beside each draft.
  await teacherPage.setViewportSize({ width: 375, height: 800 });
  await teacherPage.goto("/");
  await teacherPage.getByRole("link", { name: "Relecture des contenus" }).click();
  await teacherPage.getByLabel("Programme").selectOption({ label: `Programme ${key}` });
  await teacherPage.getByRole("button", { name: "Filtrer" }).click();
  await expect(teacherPage.getByText("5 contenus.")).toBeVisible();
  const item = (name: string) =>
    teacherPage.getByRole("article", { name: new RegExp(`${stamp}-${name}$`) });

  // The real maths checker finds the wrong answer: the draft is held.
  await expect(item("faux").getByText("Réponses de maths : échouée, contenu bloqué.")).toBeVisible();
  await expect(item("faux").getByText(/La réponse rédigée donne « 3 »/)).toBeVisible();
  await expect(item("faux").getByText("Approbation bloquée")).toBeVisible();
  await expect(item("faux").getByRole("button", { name: "Approuver" })).toHaveCount(0);
  await expect(item("juste").getByText("Réponses de maths : réussie.")).toBeVisible();

  // Both duplicates name each other; a term of another chapter is flagged.
  await expect(
    item("doublon-a").getByRole("link", { name: `${stamp}-doublon-b` }),
  ).toBeVisible();
  await expect(
    item("doublon-b").getByRole("link", { name: `${stamp}-doublon-a` }),
  ).toBeVisible();
  await expect(
    item("terme").getByText("« logarithme » : terme de la section AN.2, Fonction logarithme."),
  ).toBeVisible();
  const overflow = await teacherPage.evaluate(
    () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
  );
  expect(overflow).toBe(false);

  // A duplicate is kept knowingly.
  await item("doublon-a").getByLabel(/J'ai comparé ce contenu avec son doublon/).check();
  await item("doublon-a").getByRole("button", { name: "Approuver" }).click();
  await expect(teacherPage.getByText("Le contenu est approuvé.")).toBeVisible();

  // An edit that leaves the answer wrong is refused; one that fixes it is approved.
  await item("faux").getByText("Modifier").click();
  await item("faux").getByLabel("Réponse", { exact: true }).fill("La limite vaut $4$.");
  await item("faux").getByRole("button", { name: "Enregistrer et approuver" }).click();
  await expect(item("faux").getByRole("alert")).toContainText(
    "Bloqué par la vérification des réponses de maths",
  );
  await expect(item("faux").getByRole("alert")).toContainText("La réponse rédigée donne « 4 »");
  await item("faux").getByText("Modifier").click();
  await item("faux").getByLabel("Réponse", { exact: true }).fill("La limite vaut $2$.");
  await item("faux").getByRole("button", { name: "Enregistrer et approuver" }).click();
  await expect(teacherPage.getByText("La modification est enregistrée")).toBeVisible();

  // The coverage report counts the two approved items against the targets.
  await teacherPage.getByRole("link", { name: "Rapport de couverture de ce programme" }).click();
  await expect(teacherPage.getByRole("heading", { name: "Rapport de couverture" })).toBeVisible();
  await expect(teacherPage.getByText("Critère de couverture non atteint")).toBeVisible();
  // No exam spec is loaded for this subject: every chapter counts, and the page says so.
  await expect(teacherPage.getByText(/Aucune règle d'épreuve n'est chargée/)).toBeVisible();
  const row = teacherPage.getByRole("row", { name: /AN\.1 · Suites/ });
  await expect(row.getByRole("cell", { name: "2 / 20 (manque 18)" })).toBeVisible();
  await expect(row.getByRole("cell", { name: "0 / 1 (manque 1)" })).toBeVisible();
  await expect(row.getByRole("cell", { name: "incomplet" })).toBeVisible();
  const wide = await teacherPage.evaluate(
    () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
  );
  expect(wide).toBe(false);
});
