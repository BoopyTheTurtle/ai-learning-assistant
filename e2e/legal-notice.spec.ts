import { expect, test } from "@playwright/test";
import { expectAccessible, visit } from "./helpers.ts";

test("the footer leads to the legal notice, which names the publisher and the host", async ({
  page,
}) => {
  await visit(page, "/confidentialite");
  await page.getByRole("contentinfo").getByRole("link", { name: "Mentions légales" }).click();

  await expect(page).toHaveTitle(/^Mentions légales/);
  await expect(page.getByRole("heading", { level: 1, name: "Mentions légales" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Éditeur" })).toBeVisible();
  await expect(page.getByText("Hetzner Online GmbH")).toBeVisible();
  await expect(page.getByText("Industriestr. 25, 91710 Gunzenhausen, Allemagne")).toBeVisible();
  await expectAccessible(page);
});
