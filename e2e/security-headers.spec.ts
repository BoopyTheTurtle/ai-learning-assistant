import { expect, test } from "@playwright/test";
import { visit } from "./helpers.ts";

test("under the policy the page's scripts run and nothing is blocked", async ({ page }) => {
  const blocked: string[] = [];
  page.on("console", (message) => {
    if (/Content Security Policy/i.test(message.text())) blocked.push(message.text());
  });

  // `visit` waits for the layout's script to mark the page ready.
  await visit(page, "/sign-in");
  await visit(page, "/confidentialite");

  expect(blocked).toEqual([]);
});

test("every page is served with the security headers, and the site says nothing of its framework", async ({
  request,
}) => {
  for (const path of ["/", "/sign-in", "/confidentialite"]) {
    const response = await request.get(path);
    const headers = response.headers();

    const policy = headers["content-security-policy"] ?? "";
    expect(policy).toContain("default-src 'self'");
    expect(policy).toContain("frame-ancestors 'none'");
    expect(policy).toContain("form-action 'self'");
    expect(policy).toContain("object-src 'none'");
    expect(headers["x-content-type-options"]).toBe("nosniff");
    expect(headers["referrer-policy"]).toBe("same-origin");
    expect(headers["x-frame-options"]).toBe("DENY");
    expect(headers["permissions-policy"]).toBe("camera=(), microphone=(), geolocation=()");
    expect(headers["x-powered-by"]).toBeUndefined();
    // Over http in development: HSTS is for production alone.
    expect(headers["strict-transport-security"]).toBeUndefined();
  }
});
