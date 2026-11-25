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
import { ReplyView } from "./reply-view.tsx";

export const metadata: Metadata = { title: "Tuteur" };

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

function Message({ message }: { message: TutorMessage }) {
  if (message.role === "student") {
    return (
      <article className="tutor-message tutor-student">
        <h2 className="tutor-who">Toi</h2>
        <p className="content">{message.content}</p>
      </article>
    );
  }
  return (
    <ReplyView
      reply={message}
      notion={message.notion && <Maths text={message.notion.wording} />}
    >
      {message.safetyMessage ? message.content : <Maths text={message.content} />}
    </ReplyView>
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
  }

  // Whether the tutor answers at all, and how many messages are left today.
  const allowance = await app.tutorAllowance(session);
  if (!allowance.ok) redirect(allowance.reason === "not-signed-in" ? "/sign-in" : "/");
  const closed: TutorRefusal | null =
    allowance.tutor === "checkpoint"
      ? "checkpoint-open"
      : allowance.tutor === "not-ready"
      ? "tutor-not-ready"
      : allowance.tutor === "off"
        ? "tutor-off"
        : allowance.tutor === "paused"
          ? "tutor-paused"
          : null;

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

  const messages = conversation?.messages ?? [];
  return (
    <>
      <h1>Tuteur</h1>
      <p className="muted">
        Le tuteur est une intelligence artificielle, pas un professeur : il peut se
        tromper. Chaque réponse indique la partie du programme dont elle parle ;
        compare-la avec ton cours avant de t&apos;y fier.
      </p>
      {statement !== null && (
        <section aria-labelledby="tutor-exercise" className="checked">
          <h2 id="tutor-exercise">Ton exercice</h2>
          <p className="question">
            <Maths text={statement} />
          </p>
          <p className="hint">
            Tu bloques ? Dis-le : chaque demande d&apos;aide monte d&apos;un niveau,
            jamais plus : un coup de pouce, un rappel de la notion, l&apos;étape
            suivante. Pour la solution, montre d&apos;abord un essai, même faux, ou
            demande-la deux fois. Une réponse trouvée avec de l&apos;aide compte moins
            dans ta maîtrise ; après la solution, elle ne compte plus.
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
        <TutorChat
          // A conversation of its own for each one opened.
          key={conversation?.id ?? `${attemptId} ${chainAttemptId}`}
          conversationId={conversation?.id ?? null}
          attemptId={attemptId}
          chainAttemptId={chainAttemptId}
          back={{
            ...(query.from === "today" ? { from: "today" } : {}),
            ...(isCode(query.code) ? { code: query.code } : {}),
          }}
          perDay={allowance.perDay}
          remaining={allowance.remaining}
          error={isTutorRefusal(query.error) ? query.error : null}
        />
      )}

      {/* In every state of the tutor, whatever is shown above. */}
      <Helplines />
      {statement === null && (
        <p>
          {/* A plain link: the page is loaded afresh, with nothing of this conversation. */}
          <a href="/tutor">Nouvelle conversation</a>
        </p>
      )}
      <p>
        <Link href="/">Retour à l&apos;accueil</Link>
      </p>
    </>
  );
}
