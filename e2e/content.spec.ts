import { expect, test } from "@playwright/test";
import { signIn } from "./helpers.ts";

const upload = (name: string, document: unknown) => ({
  name,
  mimeType: "application/json",
  buffer: Buffer.from(JSON.stringify(document)),
});

test("an admin imports a batch; a reviewer approves one item and rejects another", async ({
  page,
  browser,
}) => {
  const stamp = Date.now();
  const teacher = `relecture-${stamp}@example.test`;
  const key = `contenus-${stamp}`;
  // A subject no other browser test's student follows.
  const programme = {
    key,
    subject: "ses-specialite",
    track: "generale",
    level: "terminale",
    title: `Programme ${key}`,
    boReference: "BO d'essai",
    nor: "ESSAI0000000B",
    sourceUrl: "https://example.test/programme.pdf",
    firstSchoolYear: 2020,
    lastSchoolYear: null,
    nodes: [
      {
        code: "EC",
        type: "theme",
        wording: "Science économique",
        children: [
          {
            code: "EC.C1",
            type: "notion",
            wording: "Comprendre le processus de croissance économique.",
          },
        ],
      },
    ],
  };
  const credits = {
    source: "Rédaction de l'association",
    licence: "CC BY 4.0",
    attribution: "Association, 2027",
    pool: "open",
  };
  const batch = {
    programme: key,
    items: [
      {
        ref: `croissance-${stamp}-a`,
        nodes: ["EC.C1"],
        type: "recall",
        ...credits,
        body: { prompt: "Qu'est-ce que le PIB ?", answer: "La somme des valeurs ajoutées." },
      },
      {
        ref: `croissance-${stamp}-b`,
        nodes: ["EC.C1"],
        type: "qcm",
        ...credits,
        licence: "",
        body: {
          prompt: "La croissance se mesure par la variation :",
          choices: ["du PIB en volume", "du taux de change"],
          correct: 0,
        },
      },
    ],
  };

  // Before holding a role, the teacher cannot open the console.
  const teacherPage = await (await browser.newContext()).newPage();
  await signIn(teacherPage, teacher);
  await teacherPage.goto("/review/items");
  await expect(teacherPage).not.toHaveURL(/\/review/);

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

  // The admin imports the batch.
  await page.goto("/");
  await page.getByRole("link", { name: "Relecture des contenus" }).click();
  await page.getByLabel("Fichier du lot").setInputFiles(upload("lot.json", batch));
  await page.getByRole("button", { name: "Importer le lot" }).click();
  await expect(page.getByText("Lot importé : 2 nouveau(x)")).toBeVisible();
  await expect(page.getByText("fermé aux élèves")).toBeVisible();

  // A faulty batch is refused, its problems listed, and none of them in the address.
  await page.getByLabel("Fichier du lot").setInputFiles(
    upload("lot.json", {
      programme: key,
      items: [{ ...batch.items[0], ref: `faux-${stamp}`, pool: "secret" }],
    }),
  );
  await page.getByRole("button", { name: "Importer le lot" }).click();
  await expect(page.getByText(`faux-${stamp}: pool`)).toBeVisible();
  expect(page.url()).not.toContain("faux-");

  // Opening the non-commercial pool takes the lawyer's clearance, and is recorded.
  await page.getByLabel("Un juriste a validé").check();
  await page.getByRole("button", { name: "Ouvrir le lot non commercial" }).click();
  await expect(page.getByText("ouvert aux élèves")).toBeVisible();
  await expect(page.getByText("Dernier changement : admin-e2e@example.test")).toBeVisible();
  await page.getByRole("button", { name: "Refermer le lot non commercial" }).click();
  await expect(page.getByText("fermé aux élèves")).toBeVisible();

  // The reviewer, on a phone, sees each item beside the official wording.
  await teacherPage.setViewportSize({ width: 375, height: 800 });
  await teacherPage.goto("/");
  await teacherPage.getByRole("link", { name: "Relecture des contenus" }).click();
  await teacherPage.getByLabel("Programme").selectOption({ label: `Programme ${key}` });
  await teacherPage.getByRole("button", { name: "Filtrer" }).click();
  await expect(teacherPage.getByText("2 contenus.")).toBeVisible();
  await expect(teacherPage.getByLabel("Fichier du lot")).toHaveCount(0);
  const first = teacherPage.getByRole("article", { name: new RegExp(`${stamp}-a`) });
  const second = teacherPage.getByRole("article", { name: new RegExp(`${stamp}-b`) });
  await expect(
    first.getByText("Comprendre le processus de croissance économique."),
  ).toBeVisible();
  await expect(
    first.getByRole("definition").filter({ hasText: "La somme des valeurs ajoutées." }),
  ).toBeVisible();
  const overflow = await teacherPage.evaluate(
    () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
  );
  expect(overflow).toBe(false);

  await first.getByRole("button", { name: "Approuver" }).click();
  await expect(teacherPage.getByText("Le contenu est approuvé.")).toBeVisible();
  await expect(first).toHaveCount(0);

  // The second item has no licence: it cannot be approved, only rejected.
  await second.getByRole("button", { name: "Approuver" }).click();
  await expect(second.getByRole("alert")).toContainText("Impossible d'approuver");
  await second.getByLabel("Motif du rejet").fill("Licence inconnue.");
  await second.getByRole("button", { name: "Rejeter" }).click();
  await expect(teacherPage.getByText("Le contenu est rejeté.")).toBeVisible();
  await expect(teacherPage.getByText("Aucun contenu ne correspond.")).toBeVisible();

  // An edit adds a version; the history names the reviewer on both.
  await teacherPage.getByLabel("État").selectOption("approved");
  await teacherPage.getByRole("button", { name: "Filtrer" }).click();
  await first.getByText("Modifier").click();
  await first
    .getByLabel("Réponse", { exact: true })
    .fill("La somme des valeurs ajoutées brutes.");
  await first.getByRole("button", { name: "Enregistrer et approuver" }).click();
  await expect(teacherPage.getByText("La modification est enregistrée")).toBeVisible();

  // The reviewer pulls the item from circulation, then puts it back.
  await first.getByText("Retirer de la circulation").click();
  await first.getByLabel("Motif du retrait").fill("Signalé par un élève.");
  await first.getByRole("button", { name: "Retirer" }).click();
  await expect(teacherPage.getByText("Le contenu est retiré de la circulation.")).toBeVisible();
  await expect(first.getByText("Motif : Signalé par un élève.")).toBeVisible();
  await first.getByRole("button", { name: "Remettre en circulation" }).click();
  await expect(teacherPage.getByText("Le contenu est remis en circulation.")).toBeVisible();

  await first.getByRole("link", { name: "Historique" }).click();
  await expect(teacherPage.getByRole("heading", { name: "Version 2 : approuvé" })).toBeVisible();
  await expect(teacherPage.getByRole("heading", { name: "Version 1 : approuvé" })).toBeVisible();
  await expect(teacherPage.getByText(`Approuvée par ${teacher}`)).toHaveCount(2);
  await expect(teacherPage.getByText("La somme des valeurs ajoutées brutes.")).toBeVisible();
});
