import type { MetadataRoute } from "next";

/**
 * What a phone needs to put the site on its home screen: served as
 * `/manifest.webmanifest`. The icons come from `tools/icons/generate.ts`.
 * No service worker goes with it: nothing of a signed-in page is kept on
 * the device, which may be shared.
 */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Assistant Terminale",
    short_name: "Terminale",
    description: "Révise le programme de Terminale générale.",
    lang: "fr",
    start_url: "/",
    scope: "/",
    display: "standalone",
    theme_color: "#1d4ed8",
    background_color: "#ffffff",
    icons: [
      { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      {
        src: "/icons/icon-maskable-512.png",
        sizes: "512x512",
        type: "image/png",
        purpose: "maskable",
      },
    ],
  };
}
