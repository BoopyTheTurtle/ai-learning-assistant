import type { Metadata } from "next";
import Link from "next/link";
import { LINK_LIFETIME_MINUTES } from "../../../server/app.ts";

export const metadata: Metadata = { title: "Lien de connexion envoyé" };

export default function Sent() {
  return (
    <>
      <h1>Regarde ta boîte mail</h1>
      <p>
        Si l&apos;adresse est correcte, un lien de connexion vient de partir. Il
        est valable {LINK_LIFETIME_MINUTES} minutes et ne fonctionne qu&apos;une fois.
      </p>
      <p className="muted">
        Rien reçu ? Vérifie tes courriers indésirables, ou{" "}
        <Link href="/sign-in">demande un nouveau lien</Link>.
      </p>
    </>
  );
}
