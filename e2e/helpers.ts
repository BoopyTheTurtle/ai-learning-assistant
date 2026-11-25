import { readFile } from "node:fs/promises";
import AxeBuilder from "@axe-core/playwright";
import { expect, type Locator, type Page } from "@playwright/test";

/** The newest link emailed to the address, read from the dev outbox. */
export async function linkSentTo(address: string): Promise<string> {
  const lines = (await readFile(".outbox/e2e/emails.jsonl", "utf8"))
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line) as { to: string; text: string });
  const message = lines.reverse().find((line) => line.to === address);
  const link = message?.text.match(/https?:\/\/\S+/)?.[0];
  if (!link) throw new Error(`No link was sent to ${address}`);
  return link;
}

export async function signIn(page: Page, address: string): Promise<string> {
  await page.goto("/");
  await page.getByRole("link", { name: "Se connecter" }).click();
  await page.getByLabel("Adresse e-mail").fill(address);
  await page.getByRole("button", { name: "Recevoir le lien" }).click();
  await expect(
    page.getByRole("heading", { name: "Regarde ta boîte mail" }),
  ).toBeVisible();
  const link = await linkSentTo(address);
  await page.goto(link);
  await page.getByRole("button", { name: "Continuer" }).click();
  // The session cookie is set by the time the confirmation page is left.
  await page.waitForURL((url) => !url.pathname.startsWith("/sign-in"));
  return link;
}

/**
 * Runs the automated WCAG 2.1 A and AA checks on the page as it stands and
 * fails on any violation. axe-core is bundled with the tests: nothing is
 * fetched. No rule is disabled.
 */
export async function expectAccessible(page: Page): Promise<void> {
  const { violations } = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
    .analyze();
  expect(
    violations.map((violation) => ({
      rule: violation.id,
      help: violation.help,
      nodes: violation.nodes.map((node) => node.target.join(" ")),
    })),
  ).toEqual([]);
}

/** The element holds the keyboard focus and shows it: a solid outline at least 2 px wide. */
export async function expectVisibleFocus(target: Locator): Promise<void> {
  await expect(target).toBeFocused();
  const outline = await target.evaluate((element) => {
    const style = getComputedStyle(element);
    return { style: style.outlineStyle, width: parseFloat(style.outlineWidth) };
  });
  expect(outline.style).toBe("solid");
  expect(outline.width).toBeGreaterThanOrEqual(2);
}

/**
 * Opens the address and waits until the page's scripts have taken over (the
 * layout then marks `<html>`): a key pressed earlier would be handled by the
 * browser alone, and the focus the page sets after a move would not follow.
 */
export async function visit(page: Page, url: string): Promise<void> {
  await page.goto(url);
  await page.locator("html[data-ready]").waitFor({ state: "attached" });
}
