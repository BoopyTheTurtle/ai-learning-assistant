import { expect, test } from "@playwright/test";

/** The width and height a PNG file declares in its header. */
function pngSize(body: Buffer): { width: number; height: number } {
  expect([...body.subarray(0, 8)]).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  return { width: body.readUInt32BE(16), height: body.readUInt32BE(20) };
}

test("the site declares itself as an installable web app, with its icons", async ({
  page,
  request,
}) => {
  // The page links the manifest and the icon a phone's home screen shows.
  await page.goto("/");
  await expect(page.locator('link[rel="manifest"]')).toHaveAttribute(
    "href",
    "/manifest.webmanifest",
  );
  await expect(page.locator('link[rel="apple-touch-icon"]')).toHaveAttribute(
    "href",
    "/icons/apple-touch-icon.png",
  );
  await expect(page.locator('meta[name="theme-color"]')).toHaveAttribute("content", "#1d4ed8");
  await expect(page.locator('meta[name="viewport"]')).toHaveAttribute(
    "content",
    /width=device-width/,
  );

  const response = await request.get("/manifest.webmanifest");
  expect(response.status()).toBe(200);
  expect(response.headers()["content-type"]).toContain("application/manifest+json");
  const manifest = await response.json();
  expect(manifest).toMatchObject({
    name: "Assistant Terminale",
    short_name: "Terminale",
    lang: "fr",
    start_url: "/",
    display: "standalone",
    theme_color: "#1d4ed8",
    background_color: "#ffffff",
  });
  expect(manifest.icons).toEqual([
    { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
    { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
    {
      src: "/icons/icon-maskable-512.png",
      sizes: "512x512",
      type: "image/png",
      purpose: "maskable",
    },
  ]);

  const sizes: Record<string, number> = {
    "/icons/icon-192.png": 192,
    "/icons/icon-512.png": 512,
    "/icons/icon-maskable-512.png": 512,
    "/icons/apple-touch-icon.png": 180,
  };
  for (const [path, side] of Object.entries(sizes)) {
    const icon = await request.get(path);
    expect(icon.status(), path).toBe(200);
    expect(icon.headers()["content-type"], path).toBe("image/png");
    expect(pngSize(await icon.body()), path).toEqual({ width: side, height: side });
  }

  // No service worker: nothing of a signed-in page is kept on a shared phone.
  expect(await page.evaluate(() => navigator.serviceWorker.getRegistrations())).toEqual([]);
});
