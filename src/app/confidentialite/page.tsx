import type { Metadata } from "next";
import Link from "next/link";
import {
  BACKUP_DAYS,
  CONVERSATION_DAYS,
  IDLE_LIMIT_MONTHS,
  SIGN_UP_DAYS,
  WARNING_DAYS,
} from "../../server/app.ts";
import { PLACEHOLDER_CONTACT } from "../../server/contact.ts";
import { Purpose } from "../purpose.tsx";
import { contactEmailFromEnv } from "../../server/runtime.ts";

// The privacy notice, for students. Public: no session is read.
//
// AWAITING LEGAL REVIEW. This wording was written by the developers from the
// spec and the code; a lawyer has not checked it against the GDPR and French
// law yet. Keep it in step with the spec's retention list and with
// `parentNotice` in src/server/profile.ts.

export const metadata: Metadata = { title: "Confidentialité" };

export default function Privacy() {
  const contact = contactEmailFromEnv();

  return (
    <>
      <h1>Tes données et ta vie privée</h1>
      <p>
        Cette page explique ce qu&apos;École Online garde sur toi, pourquoi, et
        combien de temps.
      </p>
      <Purpose />
      <p>
        L&apos;application ne sert à rien d&apos;autre : ni publicité, ni traceur d&apos;une
        autre entreprise, ni profil en dehors de tes révisions.
      </p>

      <h2>Ce que l&apos;application enregistre</h2>
      <ul>
        <li>ton adresse e-mail, pour t&apos;envoyer tes liens de connexion ;</li>
        <li>ton mois et ton année de naissance, pour savoir si un parent doit donner son accord ;</li>
        <li>ton année de bac, tes deux spécialités et tes options, pour te montrer ton programme ;</li>
        <li>un pseudo que tu choisis, jamais ton vrai nom ;</li>
        <li>ton réglage d&apos;affichage (police adaptée à la dyslexie) ;</li>
        <li>
          tes réponses aux exercices, avec ton niveau de confiance, les indices demandés et
          les erreurs que tu as classées, tes bilans de séance et tes tests de la semaine :
          c&apos;est ce qui permet de choisir tes prochaines révisions ;
        </li>
        <li>tes conversations avec le tuteur, et les signalements que tu envoies ;</li>
        <li>
          si tu as moins de 15 ans, l&apos;adresse e-mail d&apos;un parent et la date de son
          accord, pour garder la trace de cet accord.
        </li>
      </ul>
      <p>
        L&apos;application ne te demande ni ton nom, ni ton lycée, ni ta photo, ni ta
        localisation. Pour fonctionner, elle garde aussi ta session de connexion, le
        nombre de messages envoyés au tuteur chaque jour, et pour chaque appel à
        l&apos;intelligence artificielle sa date, son objet et son coût.
      </p>
      <p>
        L&apos;application et ses données sont hébergées en Allemagne, chez Hetzner Online
        GmbH.
      </p>
      <p>
        Pour t&apos;envoyer tes liens de connexion et les messages du service, ton adresse
        e-mail est transmise à Brevo, un prestataire d&apos;envoi d&apos;e-mails établi en
        France. Il reçoit ton adresse et le texte de ces messages, rien d&apos;autre.
      </p>

      <h2>Le tuteur et l&apos;intelligence artificielle</h2>
      <p>
        Le tuteur est une intelligence artificielle. Quand tu lui écris, ton message est
        envoyé à un fournisseur d&apos;IA externe, avec les derniers messages de la même
        conversation, l&apos;énoncé de l&apos;exercice en cours et des extraits du
        programme. Ton nom, ton adresse e-mail et ta date de naissance ne lui sont jamais
        envoyés. N&apos;écris pas dans tes messages ce qui permettrait de te reconnaître.
      </p>
      <p>
        Tes conversations avec le tuteur sont effacées {CONVERSATION_DAYS} jours après
        avoir été écrites.
      </p>

      <h2>Qui lit quoi</h2>
      <p>
        Des enseignants relecteurs lisent les réponses du tuteur que tu signales, avec la
        question qui les précède, et les messages qu&apos;une vérification automatique a
        repérés comme un possible signe de détresse. Ils les lisent sans ton compte : ni
        ton adresse, ni ton pseudo. Personne d&apos;autre ne lit tes conversations.
      </p>

      <h2>Combien de temps</h2>
      <ul>
        <li>
          Un compte resté {IDLE_LIMIT_MONTHS} mois sans connexion est supprimé, avec tout ce
          qu&apos;il contient. Un e-mail te prévient au moins {WARNING_DAYS} jours avant :
          il suffit de te connecter pour garder ton compte.
        </li>
        <li>
          Une inscription inachevée est supprimée au bout de {SIGN_UP_DAYS} jours : un
          profil jamais rempli, ou l&apos;accord d&apos;un parent qui n&apos;est pas venu
          dans les {SIGN_UP_DAYS} jours qui suivent le profil.
        </li>
        <li>Le reste est gardé tant que ton compte existe.</li>
        <li>
          Une sauvegarde de la base est faite chaque nuit et gardée {BACKUP_DAYS} jours, pour
          réparer une panne. Ce qui est supprimé y reste donc au plus {BACKUP_DAYS} jours,
          puis disparaît.
        </li>
      </ul>

      <h2>Tes droits</h2>
      <p>
        Depuis la page <Link href="/account">Mes données et mon compte</Link>, tu peux
        télécharger tout ce que l&apos;application garde sur toi, et supprimer ton compte
        à tout moment : la suppression est immédiate, et les sauvegardes l&apos;effacent au
        plus tard {BACKUP_DAYS} jours après.
      </p>
      <p>
        Pour toute question, pour corriger une donnée ou pour qu&apos;un parent retire son
        accord, écris à{" "}
        <a href={`mailto:${contact}`}>{contact}</a>
        {contact === PLACEHOLDER_CONTACT && " (adresse provisoire, à remplacer avant l'ouverture)"}.
      </p>

      <p>
        Qui publie et qui héberge l&apos;application :{" "}
        <Link href="/mentions-legales">Mentions légales</Link>.
      </p>

      <p>
        <Link href="/">Retour</Link>
      </p>
    </>
  );
}
