"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type FormEvent } from "react";
import type { TutorOutcome } from "../../server/app.ts";
import { askTutor } from "../actions.ts";
import { isTutorRefusal, tutorErrors, type TutorRefusal } from "./messages.ts";

type Line = { type: "text"; text: string } | { type: "done"; outcome: TutorOutcome };

/**
 * The message form of the tutor. It posts to the server's one entry point
 * and shows the reply as it is written. It sends the message and the names
 * of the conversation and the exercise, nothing else: the server decides what
 * the tutor may say. Without JavaScript the form posts to a server action
 * and the reply appears whole.
 */
export function TutorChat({
  conversationId,
  attemptId,
  chainAttemptId,
  back,
  messageCount,
  error,
}: {
  conversationId: string | null;
  attemptId: string | null;
  chainAttemptId: string | null;
  /** Where the page came from, given back to the fallback action. */
  back: { from?: string; code?: string };
  /** How many messages the page shows: the streamed copy goes once it grows. */
  messageCount: number;
  error: TutorRefusal | null;
}) {
  const router = useRouter();
  const [asked, setAsked] = useState<string | null>(null);
  const [streamed, setStreamed] = useState("");
  const [busy, setBusy] = useState(false);
  const [refusal, setRefusal] = useState<TutorRefusal | null>(error);
  const field = useRef<HTMLTextAreaElement>(null);

  // The page now shows the stored exchange: the streamed copy has done its job.
  useEffect(() => {
    setAsked(null);
    setStreamed("");
  }, [messageCount]);

  async function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const message = field.current?.value ?? "";
    if (busy || message.trim() === "") return;
    setBusy(true);
    setRefusal(null);
    setAsked(message);
    setStreamed("");
    let outcome: TutorOutcome | { ok: false; reason: TutorRefusal } = {
      ok: false,
      reason: "tutor-unavailable",
    };
    try {
      const response = await fetch("/api/tutor", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ message, conversationId, attemptId, chainAttemptId }),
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
            if (line.type === "text") setStreamed((soFar) => soFar + line.text);
            else outcome = line.outcome;
          }
        }
      }
    } catch {
      // The connection dropped: the message below says to try again.
    }
    setBusy(false);
    if (!outcome.ok) {
      setRefusal(outcome.reason);
      setAsked(null);
      setStreamed("");
      return;
    }
    if (field.current) field.current.value = "";
    // The stored reply, with its formulas rendered, replaces the streamed one.
    const query = new URLSearchParams({ conversation: outcome.conversationId });
    if (back.from) query.set("from", back.from);
    if (back.code) query.set("code", back.code);
    router.replace(`/tutor?${query}`, { scroll: false });
    router.refresh();
  }

  return (
    <>
      {asked !== null && (
        <>
          <article className="tutor-message tutor-student">
            <h2 className="tutor-who">Toi</h2>
            <p className="content">{asked}</p>
          </article>
          {/* Only what the model writes is streamed: a message the server
              wrote itself arrives whole, with the stored exchange. */}
          {streamed.trim() !== "" && (
            <article className="tutor-message tutor-reply" aria-busy={busy}>
              <h2 className="tutor-who">Tuteur</h2>
              <p className="ai-label">Réponse générée par une IA</p>
              <p className="content" data-testid="streamed">
                {streamed.trimStart()}
              </p>
            </article>
          )}
        </>
      )}
      <p role="status" className={busy ? "muted" : "sr-only"}>
        {busy ? "Le tuteur écrit sa réponse…" : ""}
      </p>
      {refusal && (
        <p className="error" role="alert">
          {tutorErrors[refusal]}
        </p>
      )}
      <form action={askTutor} onSubmit={send}>
        {conversationId && <input type="hidden" name="conversation" value={conversationId} />}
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
            aria-describedby="tutor-message-hint"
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
  );
}
