import type { Metadata } from "next";
import Link from "next/link";
import { PLACEHOLDER_CONTACT } from "../../server/contact.ts";
import { contactEmailFromEnv, publisherFromEnv } from "../../server/runtime.ts";

// The legal notice French law (LCEN, article 6) requires: who publishes the
// site and who hosts it. Public: no session is read.
//
// AWAITING LEGAL REVIEW, like the privacy notice. The host is the one of
// ADR 0003; its details were checked against Hetzner's own legal notice on
// 25 November 2026. A change of host changes this page.

export const metadata: Metadata = { title: "Mentions légales" };

const HOST = {
  name: "Hetzner Online GmbH",
  address: "Industriestr. 25, 91710 Gunzenhausen, Allemagne",
  phone: "+49 9831 505-0",
};

export default function LegalNotice() {
  const publisher = publisherFromEnv();
  const contact = contactEmailFromEnv();

  return (
    <>
      <h1>Mentions légales</h1>

      <h2>Éditeur</h2>
      {publisher.placeholder && (
        <p>Version de développement : l&apos;éditeur reste à renseigner avant l&apos;ouverture.</p>
      )}
      <p>
        {publisher.name}
        <br />
        {publisher.address}
        <br />
        {publisher.registration}
        <br />
        Téléphone : {publisher.phone}
        <br />
        Contact : <a href={`mailto:${contact}`}>{contact}</a>
        {contact === PLACEHOLDER_CONTACT && " (adresse provisoire, à remplacer avant l'ouverture)"}
      </p>
      <p>Direction de la publication : {publisher.director}</p>

      <h2>Hébergeur</h2>
      <p>
        {HOST.name}
        <br />
        {HOST.address}
        <br />
        Téléphone : {HOST.phone}
      </p>

      <h2>Données personnelles</h2>
      <p>
        Ce que l&apos;application garde, pourquoi et combien de temps :{" "}
        <Link href="/confidentialite">Confidentialité</Link>.
      </p>

      <p>
        <Link href="/">Retour</Link>
      </p>
    </>
  );
}
