import type { Metadata, Viewport } from "next";
import Link from "next/link";
import { connection } from "next/server";
import type { ReactNode } from "react";
// Bundled with its fonts: no formula asks a third party for anything.
import "katex/dist/katex.min.css";
// OpenDyslexic, from the @fontsource/opendyslexic package (SIL Open Font
// License 1.1): bundled, and served from this site. The browser fetches the
// file only when the dyslexia-friendly display is on.
import "@fontsource/opendyslexic/latin-400.css";
import "@fontsource/opendyslexic/latin-700.css";
import "./globals.css";
import { getApp } from "../server/runtime.ts";
import { RouteFocus } from "./focus.tsx";
import { readSessionToken } from "./session.ts";

const siteMetadata: Metadata = {
  // Each page names itself; the site's name follows.
  title: { default: "Assistant Terminale", template: "%s · Assistant Terminale" },
  description: "Révise le programme de Terminale générale.",
  applicationName: "Assistant Terminale",
  icons: {
    icon: [
      { url: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
      { url: "/icons/icon-512.png", sizes: "512x512", type: "image/png" },
    ],
    apple: [{ url: "/icons/apple-touch-icon.png", sizes: "180x180", type: "image/png" }],
  },
};

// While sign-up is closed, every page asks search engines to keep out.
// Read per request, never at build: an admin opening sign-up changes it at once.
export async function generateMetadata(): Promise<Metadata> {
  await connection();
  const { indexable } = await getApp().searchIndexing();
  return indexable ? siteMetadata : { ...siteMetadata, robots: { index: false, follow: false } };
}

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: "#1d4ed8",
};

export default async function RootLayout({ children }: { children: ReactNode }) {
  // Read on the server, so that the page arrives in the student's display:
  // nothing changes under their eyes once it has loaded.
  const { dyslexiaFriendly } = await getApp().displayPreference(await readSessionToken());
  return (
    <html lang="fr">
      <body className={dyslexiaFriendly ? "dyslexia" : undefined}>
        {/* The first thing the Tab key reaches on every page. */}
        <a className="skip-link" href="#contenu">
          Aller au contenu
        </a>
        <header className="site-header">
          <nav aria-label="Navigation principale">
            <Link href="/">Accueil</Link>
          </nav>
        </header>
        <main id="contenu" tabIndex={-1}>
          {children}
        </main>
        <footer className="site-footer">
          <Link href="/confidentialite">Confidentialité</Link>
          <span aria-hidden="true"> · </span>
          <Link href="/mentions-legales">Mentions légales</Link>
        </footer>
        <RouteFocus />
      </body>
    </html>
  );
}
