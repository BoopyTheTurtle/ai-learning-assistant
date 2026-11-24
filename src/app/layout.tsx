import type { Metadata } from "next";
import type { ReactNode } from "react";
// Bundled with its fonts: no formula asks a third party for anything.
import "katex/dist/katex.min.css";
import "./globals.css";

export const metadata: Metadata = {
  title: "Assistant Terminale",
  description: "Révise le programme de Terminale générale.",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="fr">
      <body>
        <main>{children}</main>
      </body>
    </html>
  );
}
