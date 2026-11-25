import { expect, test as setup } from "@playwright/test";
import { expectAccessible, signIn } from "./helpers.ts";

// Sign-up is by invitation until an admin opens it. Before any spec runs,
// the admin invites one student through the waitlist, then opens sign-up
// to everyone: the specs create students as they go.
setup("by invitation a new student waits and is admitted; then the admin opens sign-up", async ({
  page,
  browser,
}) => {
  const mode = async (name: string, saved: string) => {
    await page.goto("/admin");
    await page.getByRole("radio", { name }).check();
    await page.getByRole("button", { name: "Valider le mode d'inscription" }).click();
    await expect(page.getByText(saved)).toBeVisible();
  };
  await signIn(page, "admin-e2e@example.test");
  await mode("Sur invitation (alpha fermée)", "Les inscriptions se font sur invitation.");
  await expectAccessible(page);

  const address = `invite-${Date.now()}@example.test`;
  const student = await (await browser.newContext()).newPage();
  await signIn(student, address);
  await expect(student.getByRole("heading", { name: "Tu es sur la liste d'attente" })).toBeVisible();
  await expectAccessible(student);

  await page.goto("/admin");
  await page.getByRole("button", { name: `Admettre ${address}` }).click();
  await expect(page.getByText("1 compte admis")).toBeVisible();
  await student.goto("/");
  await expect(student.getByRole("heading", { name: "Ton profil" })).toBeVisible();

  await mode("Ouvertes à tous", "Les inscriptions sont ouvertes à tous.");
});
