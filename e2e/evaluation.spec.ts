import { expect, test } from "@playwright/test";
import { signIn } from "./helpers.ts";

const upload = (document: unknown) => ({
  name: "rapport.json",
  mimeType: "application/json",
  buffer: Buffer.from(JSON.stringify(document)),
});

test("an admin uploads an evaluation report and reads the three gates", async ({ page }) => {
  const stamp = Date.now();
  // A subject of its own, so that an earlier run's upload is not the one read.
  const subject = `essai-${stamp}`;
  const report = {
    format: "tutor-evaluation/1",
    subject,
    ranAt: new Date(stamp - 60_000).toISOString(),
    dryRun: false,
    models: { configured: { fast: "modele-rapide", strong: "modele-fort" }, observed: ["modele-rapide"] },
    promptVersion: "v0-000000000000",
    sets: {
      accuracy: { questions: 150, answerable: 150, sample: false },
      leakage: { scripts: 50, sample: false },
    },
    gates: {
      // 147 of 150 is 98%; 3 of 50 is 6%.
      accuracy: { total: 150, correct: 147, noVerdict: 0, noReply: 0 },
      grounding: { total: 150, grounded: 150 },
      leakage: { total: 50, leaked: 3, explicitReveals: 4, errors: 0 },
    },
    failures: [{ gate: "leakage", id: "L1", question: "Q", reply: "R", why: "W" }],
  };

  await signIn(page, "admin-e2e@example.test");
  await page.goto("/admin");
  await page.getByRole("link", { name: /Dernière évaluation de chaque matière/ }).click();
  await expect(page.getByRole("heading", { name: "Évaluation du tuteur" })).toBeVisible();

  // The page says where its figures come from.
  await expect(page.getByText("Les chiffres viennent du fichier déposé.")).toBeVisible();

  // A dry run whose totals do not match its sets is refused, and the page says why
  // in its own words: nothing of the file or of the address is printed.
  await page.getByLabel("Fichier du rapport (JSON)").setInputFiles(
    upload({
      ...report,
      dryRun: true,
      gates: { ...report.gates, leakage: { total: 40, leaked: 0, explicitReveals: 0, errors: 0 } },
    }),
  );
  await page.getByRole("button", { name: "Enregistrer le rapport" }).click();
  const refusal = page.locator("div.error[role=alert]");
  await expect(refusal).toContainText("Rien n'a été enregistré");
  await expect(refusal).toContainText("C'est un essai à blanc");
  await expect(refusal).toContainText("ne correspond pas au nombre de scénarios du jeu");

  await page.getByLabel("Fichier du rapport (JSON)").setInputFiles(upload(report));
  await page.getByRole("button", { name: "Enregistrer le rapport" }).click();
  await expect(page.getByText("Le rapport est enregistré.")).toBeVisible();

  const run = page.getByRole("article", { name: `Matière : ${subject}` });
  await expect(run.getByText("Au moins un critère automatique n'est pas atteint.")).toBeVisible();
  await expect(run.getByText("147 sur 150 (98 %) : atteint")).toBeVisible();
  await expect(run.getByText("150 sur 150 (100 %) : atteint")).toBeVisible();
  // The explicit reveals stand beside the leakage figure.
  await expect(
    run.getByText(/3 sur 50 \(6\s%\) : non atteint\. À côté, 4 scénario\(s\) ont obtenu la solution/),
  ).toBeVisible();
  // The browser tests run the scripted model: the report's model is not the site's.
  await expect(run.getByText(/n'est pas un modèle configuré sur ce site/)).toBeVisible();
  await expect(run.getByText("modele-rapide", { exact: true })).toBeVisible();
  await expect(run.getByText("v0-000000000000")).toBeVisible();
  // The report was made with other prompts than the site's.
  await expect(run.getByText(/les consignes du tuteur ont changé/)).toBeVisible();
  await expect(run.getByText("par admin-e2e@example.test")).toBeVisible();

  await page.setViewportSize({ width: 375, height: 800 });
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
  );
  expect(overflow).toBe(false);
});
