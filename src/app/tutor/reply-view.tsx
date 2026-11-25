import type { ReactNode } from "react";
import type { TutorReply } from "../../server/app.ts";
import { ReplyFlagForm } from "./reply-flag.tsx";

/** What each level of help is, in words. */
const levelLabels: Record<number, string> = {
  0: "Aucune aide donnée pour l'instant : le tuteur attend ton essai",
  1: "Aide de niveau 1 sur 4 : un coup de pouce",
  2: "Aide de niveau 2 sur 4 : un rappel de la notion",
  3: "Aide de niveau 3 sur 4 : l'étape suivante",
  4: "Aide de niveau 4 sur 4 : la solution",
};

/**
 * The notion's place on the programme map: its chapter opened, the notion
 * marked, and the chapter's exercises and worked examples beside it.
 */
export function notionHref(code: string): string {
  const encoded = encodeURIComponent(code);
  return `/programme?notion=${encoded}#notion-${encoded}`;
}

/**
 * One reply of the tutor as the student reads it, on the page of a stored
 * conversation and right after it was streamed alike. Who wrote it, the
 * notion it belongs to, and the level of help are all said in words.
 * `children` is the text of the reply; `notion` the wording of its notion.
 */
export function ReplyView({
  reply,
  notion,
  children,
}: {
  reply: TutorReply;
  notion: ReactNode;
  children: ReactNode;
}) {
  if (reply.safetyMessage) {
    // The fixed text for a student in distress: not a lesson reply, not
    // written by the model, and set apart from everything else.
    return (
      <article className="tutor-message tutor-safety">
        <h2 className="tutor-who">Message important</h2>
        <p className="content">{children}</p>
      </article>
    );
  }
  return (
    <article className="tutor-message tutor-reply">
      <h2 className="tutor-who">Tuteur</h2>
      <p className="ai-label">
        {reply.aiGenerated ? "Réponse générée par une IA" : "Message automatique"}
      </p>
      {reply.hintLevel !== null && (
        <p className="notion">
          <strong>{levelLabels[reply.hintLevel]}</strong>
        </p>
      )}
      <p className="content">{children}</p>
      {reply.incomplete && (
        <p className="notion">
          <strong>Réponse interrompue :</strong> le tuteur n&apos;a pas pu la terminer.
          Elle ne compte pas dans tes messages du jour.
        </p>
      )}
      {reply.notion ? (
        <p className="notion">
          <strong>Notion du programme :</strong> {notion}{" "}
          <span className="muted">({reply.notion.code})</span>
          <br />
          <a href={notionHref(reply.notion.code)}>Revoir cette notion</a>
        </p>
      ) : (
        <p className="notion">
          <strong>Hors programme :</strong> cette réponse ne correspond à aucune notion
          de ton programme.
        </p>
      )}
      <ReplyFlagForm key={reply.id} message={reply.id} flagged={reply.flagged} />
    </article>
  );
}
