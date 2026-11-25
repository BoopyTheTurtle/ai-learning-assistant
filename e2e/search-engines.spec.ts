import { expect, test } from "@playwright/test";

// The setup project opens sign-up before any spec runs, so this sees the
// open site. The server tests cover the rule in both modes; the closed
// site's output (a noindex tag, everything disallowed) is not exercised here,
// since closing sign-up would disturb the specs running alongside.

test("with sign-up open, search engines may index the public pages and nothing else", async ({
  page,
  request,
}) => {
  await page.goto("/");
  await expect(page.locator('meta[name="robots"]')).toHaveCount(0);

  const robots = await request.get("/robots.txt");
  expect(robots.status()).toBe(200);
  const lines = (await robots.text()).split("\n").map((line) => line.trim());
  expect(lines).toContain("User-Agent: *");
  expect(lines).toContain("Allow: /$");
  expect(lines).toContain("Allow: /confidentialite");
  expect(lines).toContain("Disallow: /");
});
