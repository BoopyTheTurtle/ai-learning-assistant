import type { Metadata } from "next";

export const metadata: Metadata = { title: "Accord parental enregistré" };

export default function ParentConfirmed() {
  return (
    <>
      <h1>Merci</h1>
      <p>
        Votre accord est enregistré. Le compte de votre enfant est ouvert. Vous
        pouvez fermer cette page.
      </p>
    </>
  );
}
