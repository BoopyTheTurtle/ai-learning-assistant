import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import type { TutorConversation, TutorMessage } from "../../server/app.ts";
import { getApp } from "../../server/runtime.ts";
import { Maths } from "../maths.tsx";
import { readSessionToken } from "../session.ts";
import { TutorChat } from "./chat.tsx";
import { Helplines } from "./helplines.tsx";
import { isTutorRefusal, tutorErrors, type TutorRefusal } from "./messages.ts";
import { ReplyFlagForm } from "./reply-flag.tsx";

export const metadata: Metadata = { title: "Tuteur · Assistant Terminale" };

type Query = {
  conversation?: string;
  attempt?: string;
  chain?: string;
  from?: string;
  code?: string;
  error?: string;
};

/** A node code as a path segment: anything else is not carried into a link. */
const isCode = (value: string | undefined): value is string =>
  value !== undefined && /^[A-Za-z0-9.-]{1,40}$/.test(value);

/** What each level of help is, in words. Level 0: the tutor only asked for an attempt. */
const levelLabels: Record<number, string> = {
  0: "Aucune aide donnée pour l'instant : le tuteur attend ton essai",
  1: "Aide de niveau 1 sur 4 : un coup de pouce",
  2: "Aide de niveau 2 sur 4 : un rappel de la notion",
  3: "Aide de niveau 3 sur 4 : l'étape suivante",
  4: "Aide de niveau 4 sur 4 : la solution complète",
};

function Message({ message }: { message: TutorMessage }) {
  if (message.role === "student") {
    return (
      <article className="tutor-message tutor-student">
        <h2 className="tutor-who">Toi</h2>
        <p className="content">{message.content}</p>
      </article>
    );
  }
  if (message.safetyMessage) {
    // The fixed wording for a student in distress: not a lesson reply, not
    // written by the model, and shown as what matters most on the page.
    return (
      <article className="tutor-message tutor-safety">
        <h2 className="tutor-who">Message important</h2>
        <p className="content">{message.content}</p>
      </article>
    );
  }
  return (
    <article className="tutor-message tutor-reply">
      <h2 className="tutor-who">Tuteur</h2>
      <p className="ai-label">
        {message.aiGenerated ? "Réponse générée par une IA" : "Message automatique"}
      </p>
      {message.hintLevel !== null && (
        <p className="notion">
          <strong>{levelLabels[message.hintLevel]}</strong>
        </p>
      )}
      <p className="content">
        <Maths text={message.content} />
      </p>
      {message.notion ? (
        <p className="notion">
          <strong>Notion du programme :</strong> <Maths text={message.notion.wording} />{" "}
          <span className="muted">({message.notion.code})</span>
        </p>
      ) : (
        <p className="notion">
          <strong>Hors programme :</strong> cette réponse ne correspond à aucune notion
          de ton programme.
        </p>
      )}
      <ReplyFlagForm key={message.id} message={message.id} flagged={message.flagged} />
    </article>
  );
}

export default async function Tutor({ searchParams }: { searchParams: Promise<Query> }) {
  const query = await searchParams;
  const session = await readSessionToken();
  const app = getApp();

  // The conversation named, or else the one the named exercise already has.
  const ref = query.conversation
    ? { id: query.conversation }
    : query.attempt
      ? { attemptId: query.attempt }
      : query.chain
        ? { chainAttemptId: query.chain }
        : null;
  let conversation: TutorConversation | null = null;
  if (ref) {
    const found = await app.tutorConversation(session, ref);
    if (found.ok) conversation = found.conversation;
    else if (found.reason === "not-signed-in") redirect("/sign-in");
    else if (found.reason === "not-active") redirect("/");
    else if ("id" in ref) redirect("/tutor");
  } else {
    const account = await app.currentAccount(session);
    if (!account) redirect("/sign-in");
    if (account.status !== "active" || !account.profile) redirect("/");
  }

  const attemptId = conversation?.attemptId ?? (conversation ? null : (query.attempt ?? null));
  const chainAttemptId =
    conversation?.chainAttemptId ?? (conversation ? null : (query.chain ?? null));

  // The exercise the conversation is about, as the student already sees it.
  let statement: string | null = null;
  let backHref: string | null = null;
  if (attemptId) {
    const found = await app.attempt(session, attemptId);
    if (!found.ok) redirect("/tutor");
    const body = found.attempt.item.body;
    statement = "prompt" in body ? body.prompt : null;
    backHref =
      query.from === "today"
        ? "/today"
        : isCode(query.code)
          ? `/practice/${encodeURIComponent(query.code)}?attempt=${encodeURIComponent(attemptId)}`
          : null;
  } else if (chainAttemptId) {
    const found = await app.chain(session, chainAttemptId);
    if (!found.ok) redirect("/tutor");
    statement = found.chain.item.title;
    backHref = `/chain/${encodeURIComponent(found.chain.item.id)}?attempt=${encodeURIComponent(chainAttemptId)}`;
  }

  // Whether the tutor answers at all, and how many messages are left today.
  const allowance = await app.tutorAllowance(session);
  if (!allowance.ok) redirect(allowance.reason === "not-signed-in" ? "/sign-in" : "/");
  const closed: TutorRefusal | null =
    allowance.tutor === "not-ready"
      ? "tutor-not-ready"
      : allowance.tutor === "off"
      ? "tutor-off"
      : allowance.tutor === "paused"
        ? "tutor-paused"
        : allowance.remaining === 0
          ? "daily-cap"
          : null;

  const messages = conversation?.messages ?? [];
  return (
    <>
      <h1>Tuteur</h1>
      <p className="muted">
        Le tuteur est une intelligence artificielle. Chaque réponse est rattachée à une
        notion de ton programme ; elle peut contenir des erreurs.
      </p>
      {statement !== null && (
        <section aria-labelledby="tutor-exercise" className="checked">
          <h2 id="tutor-exercise">Ton exercice</h2>
          <p className="question">
            <Maths text={statement} />
          </p>
          <p className="hint">
            Le tuteur te demande d&apos;abord ton essai. Ensuite, chaque demande
            d&apos;aide monte d&apos;un niveau, jamais plus : un coup de pouce, un
            rappel de la notion, l&apos;étape suivante, puis la solution. Une réponse
            trouvée avec de l&apos;aide compte moins dans ta maîtrise ; après la
            solution, elle ne compte plus.
          </p>
          {backHref && (
            <p>
              <Link href={backHref} prefetch={false}>
                Retour à l&apos;exercice
              </Link>
            </p>
          )}
        </section>
      )}

      {messages.map((message) => (
        <Message key={message.id} message={message} />
      ))}

      {closed ? (
        <p role="status" className="countdown">
          {tutorErrors[closed]}
        </p>
      ) : (
        <p className="muted" id="tutor-allowance">
          {allowance.remaining === 1
            ? `Il te reste 1 message au tuteur aujourd'hui, sur ${allowance.perDay}.`
            : `Il te reste ${allowance.remaining} messages au tuteur aujourd'hui, sur ${allowance.perDay}.`}
        </p>
      )}

      {!closed && <TutorChat
        conversationId={conversation?.id ?? null}
        attemptId={attemptId}
        chainAttemptId={chainAttemptId}
        back={{
          ...(query.from === "today" ? { from: "today" } : {}),
          ...(isCode(query.code) ? { code: query.code } : {}),
        }}
        messageCount={messages.length}
        error={isTutorRefusal(query.error) ? query.error : null}
      />}

      {conversation && statement === null && (
        <p>
          <Link href="/tutor" prefetch={false}>
            Nouvelle conversation
          </Link>
        </p>
      )}
      {/* In every state of the tutor, whatever is shown above. */}
      <Helplines />
      <p>
        <Link href="/">Retour à l&apos;accueil</Link>
      </p>
    </>
  );
}
