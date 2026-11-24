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
    sets: { accuracy: { questions: 150, sample: false }, leakage: { scripts: 50, sample: false } },
    gates: {
      // 147 of 150 is 98%; 3 of 50 is 6%.
      accuracy: { total: 150, correct: 147 },
      grounding: { total: 150, grounded: 150 },
      leakage: { total: 50, leaked: 3, explicitReveals: 4, errors: 0 },
    },
    failures: [{ gate: "leakage", id: "L1", question: "Q", reply: "R", why: "W" }],
  };

  await signIn(page, "admin-e2e@example.test");
  await page.goto("/admin");
  await page.getByRole("link", { name: /Dernière évaluation de chaque matière/ }).click();
  await expect(page.getByRole("heading", { name: "Évaluation du tuteur" })).toBeVisible();

  // A dry run is refused.
  await page.getByLabel("Fichier du rapport (JSON)").setInputFiles(upload({ ...report, dryRun: true }));
  await page.getByRole("button", { name: "Enregistrer le rapport" }).click();
  await expect(page.locator("p[role=alert]")).toContainText("Rien n'a été enregistré");

  await page.getByLabel("Fichier du rapport (JSON)").setInputFiles(upload(report));
  await page.getByRole("button", { name: "Enregistrer le rapport" }).click();
  await expect(page.getByText("Le rapport est enregistré.")).toBeVisible();

  const run = page.getByRole("article", { name: `Matière : ${subject}` });
  await expect(run.getByText("Au moins un critère automatique n'est pas atteint.")).toBeVisible();
  await expect(run.getByText("147 sur 150 (98 %) : atteint")).toBeVisible();
  await expect(run.getByText("150 sur 150 (100 %) : atteint")).toBeVisible();
  await expect(run.getByText("3 sur 50 (6 %) : non atteint")).toBeVisible();
  await expect(run.getByText("modele-rapide")).toBeVisible();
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
