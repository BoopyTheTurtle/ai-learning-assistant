"use client";

import { useRef, useState, type FormEvent } from "react";
import type { TutorOutcome, TutorReply } from "../../server/app.ts";
import { askTutor } from "../actions.ts";
import { Maths } from "../maths.tsx";
import { isTutorRefusal, tutorErrors, type TutorRefusal } from "./messages.ts";
import { ReplyView } from "./reply-view.tsx";

type Line = { type: "text"; text: string } | { type: "done"; outcome: TutorOutcome };

/** One message sent from this page, and what came back of it. */
type Exchange = {
  question: string;
  /** What the model has written so far. */
  streamed: string;
  /** The stored reply, once the exchange is over; null when nothing was stored. */
  reply: TutorReply | null;
  over: boolean;
};

const allowanceText = (remaining: number, perDay: number) =>
  remaining === 1
    ? `Il te reste 1 message au tuteur aujourd'hui, sur ${perDay}.`
    : `Il te reste ${remaining} messages au tuteur aujourd'hui, sur ${perDay}.`;

/**
 * The message form of the tutor. It posts to the server's one entry point
 * and shows the reply as it is written. It sends the message and the names
 * of the conversation and the exercise, nothing else: the server decides what
 * the tutor may say. Without JavaScript the form posts to a server action
 * and the reply appears whole.
 *
 * Replies arrive inside a polite live region, so that a screen reader reads
 * them as they come, and the final reply stays where it was streamed: the
 * page is not refreshed under the reader.
 */
export function TutorChat({
  conversationId,
  attemptId,
  chainAttemptId,
  back,
  perDay,
  remaining: remainingAtLoad,
  error,
}: {
  conversationId: string | null;
  attemptId: string | null;
  chainAttemptId: string | null;
  /** Where the page came from, given back to the fallback action. */
  back: { from?: string; code?: string };
  perDay: number;
  remaining: number;
  error: TutorRefusal | null;
}) {
  const [exchanges, setExchanges] = useState<Exchange[]>([]);
  const [conversation, setConversation] = useState(conversationId);
  const [remaining, setRemaining] = useState(remainingAtLoad);
  const [busy, setBusy] = useState(false);
  const [refusal, setRefusal] = useState<TutorRefusal | null>(error);
  const field = useRef<HTMLTextAreaElement>(null);

  /** Changes the exchange in hand: the last one. */
  const update = (change: (exchange: Exchange) => Exchange) =>
    setExchanges((all) => all.map((exchange, index) => (index === all.length - 1 ? change(exchange) : exchange)));

  async function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const message = field.current?.value ?? "";
    if (busy || message.trim() === "") return;
    setBusy(true);
    setRefusal(null);
    setExchanges((all) => [...all, { question: message, streamed: "", reply: null, over: false }]);
    let outcome: TutorOutcome | { ok: false; reason: TutorRefusal } = {
      ok: false,
      reason: "tutor-unavailable",
    };
    try {
      const response = await fetch("/api/tutor", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          message,
          conversationId: conversation,
          attemptId,
          chainAttemptId,
        }),
      });
      if (!response.ok || !response.body) {
        const refused: unknown = await response.json().catch(() => null);
        const reason = (refused as { reason?: unknown } | null)?.reason;
        if (isTutorRefusal(reason)) outcome = { ok: false, reason };
      } else {
        const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
        let rest = "";
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          const lines = (rest + value).split("\n");
          rest = lines.pop() ?? "";
          for (const text of lines) {
            if (text === "") continue;
            const line = JSON.parse(text) as Line;
            if (line.type === "text") {
              update((exchange) => ({ ...exchange, streamed: exchange.streamed + line.text }));
            } else {
              outcome = line.outcome;
            }
          }
        }
      }
    } catch {
      // The connection dropped: the message below says to try again.
    }
    setBusy(false);
    const stored = outcome.ok ? outcome : "partial" in outcome ? (outcome.partial ?? null) : null;
    if (stored) {
      // Dates cross the wire as text: the reply is shown, not recomputed.
      update((exchange) => ({ ...exchange, reply: stored.reply, over: true }));
      setConversation(stored.conversationId);
      // The address follows, so that a reload shows the stored conversation.
      const query = new URLSearchParams({ conversation: stored.conversationId });
      if (back.from) query.set("from", back.from);
      if (back.code) query.set("code", back.code);
      window.history.replaceState(null, "", `/tutor?${query}`);
    }
    if (outcome.ok) {
      setRemaining(outcome.remaining);
      if (field.current) field.current.value = "";
      return;
    }
    setRefusal(outcome.reason);
    // Nothing was stored of it: the question goes back to the field only.
    if (!stored) setExchanges((all) => all.slice(0, -1));
  }

  const closed = remaining === 0;
  return (
    <>
      <div aria-live="polite" className="tutor-live">
        {exchanges.map((exchange, index) => (
          <div key={index}>
            <article className="tutor-message tutor-student">
              <h2 className="tutor-who">Toi</h2>
              <p className="content">{exchange.question}</p>
            </article>
            {exchange.reply ? (
              <ReplyView
                reply={exchange.reply}
                notion={exchange.reply.notion && <Maths text={exchange.reply.notion.wording} />}
              >
                {/* As the page shows a stored reply: the fixed safety wording as written. */}
                {exchange.reply.safetyMessage ? (
                  exchange.reply.content
                ) : (
                  <Maths text={exchange.reply.content} />
                )}
              </ReplyView>
            ) : (
              exchange.streamed.trim() !== "" && (
                // Only what the model writes is streamed: a message the
                // server wrote itself arrives whole, with the outcome.
                <article className="tutor-message tutor-reply" aria-busy={!exchange.over}>
                  <h2 className="tutor-who">Tuteur</h2>
                  <p className="ai-label">Réponse générée par une IA</p>
                  <p className="content">
                    <Maths text={exchange.streamed.trimStart()} />
                  </p>
                </article>
              )
            )}
          </div>
        ))}
      </div>
      <p role="status" className={busy ? "muted" : "sr-only"}>
        {busy ? "Le tuteur écrit sa réponse…" : ""}
      </p>
      {refusal && (
        <p className="error" role="alert" id="tutor-error">
          {tutorErrors[refusal]}
        </p>
      )}
      {closed ? (
        <p role="status" className="countdown">
          {tutorErrors["daily-cap"]}
        </p>
      ) : (
        <>
          <p className="muted" id="tutor-allowance">
            {allowanceText(remaining, perDay)}
          </p>
          <form action={askTutor} onSubmit={send}>
            {conversation && <input type="hidden" name="conversation" value={conversation} />}
            {attemptId && <input type="hidden" name="attempt" value={attemptId} />}
            {chainAttemptId && <input type="hidden" name="chain" value={chainAttemptId} />}
            {back.from && <input type="hidden" name="from" value={back.from} />}
            {back.code && <input type="hidden" name="code" value={back.code} />}
            <div className="field">
              <label htmlFor="tutor-message">Ton message</label>
              <textarea
                id="tutor-message"
                name="message"
                ref={field}
                rows={4}
                maxLength={2000}
                aria-describedby={
                  refusal ? "tutor-error tutor-message-hint" : "tutor-message-hint"
                }
                required
              />
            </div>
            <p className="hint" id="tutor-message-hint">
              2000 caractères au plus. Le tuteur est une IA : il peut se tromper. Signale
              toute réponse fausse.
            </p>
            <button type="submit" disabled={busy}>
              Envoyer
            </button>
          </form>
        </>
      )}
    </>
  );
}
