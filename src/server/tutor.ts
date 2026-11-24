import { activeStudent, type Student } from "./accounts.ts";
import type {
  App,
  AppDeps,
  AskTutorResult,
  ModelCall,
  TutorFlag,
  TutorMessage,
  TutorOutcome,
  TutorReply,
} from "./app.ts";
import {
  DISTRESS_CHECK_MAX_TOKENS,
  DISTRESS_CHECK_SYSTEM,
  distressCheckInput,
  HELPLINE_FALLBACK,
  liveDistressWording,
  readDistressCheck,
  screenForDistress,
} from "./distress.ts";
import { flagReason } from "./flags.ts";
import { modelGateway, whole, type GatewayOutcome } from "./model-gateway.ts";
import type { ModelPurpose } from "./ports.ts";
import { isRecord, isUuid, versionsFollowed } from "./programme.ts";
import { staffFor } from "./roles.ts";
import { exerciseOf, type Exercise } from "./tutor-exercise.ts";
import {
  ASK_FOR_ATTEMPT,
  ATTEMPT_CHECK_MAX_TOKENS,
  ATTEMPT_CHECK_SYSTEM,
  nextHelp,
  readAttemptCheck,
  TOP_LEVEL,
  type AttemptVerdict,
  type Help,
  type HintLevel,
} from "./tutor-ladder.ts";
import {
  ESSAY_MAX_TOKENS,
  headerOf,
  HORS_PROGRAMME_POINTER,
  isEssayRequest,
  MAX_HEADER,
  MAX_MESSAGE,
  readHeader,
  REPLY_MAX_TOKENS,
  TUTOR_SYSTEM,
  tutorContext,
  type Header,
} from "./tutor-prompt.ts";
import { retrieve, type Candidate } from "./tutor-retrieval.ts";
import { budgetAt, remainingToday, reserveTutorMessage } from "./usage.ts";

type TutorOperations = Pick<
  App,
  | "askTutor"
  | "tutorConversation"
  | "flagTutorReply"
  | "tutorFlagQueue"
  | "resolveTutorFlag"
  | "solutionRevealStats"
  | "modelCalls"
>;

/** Earlier messages of the conversation the model is shown again. */
const HISTORY = 10;
/** Replies whose notion stays a candidate for the next question. */
const CARRIED_NOTIONS = 3;
const MAX_MODEL_CALLS = 200;

/**
 * A student's message as it is stored and sent, or null when it will not
 * do. Line ends become "\n". The other control characters go, the null
 * character among them, and so do the characters that reorder text. Then it
 * is trimmed and must hold 1 to 2000 characters.
 */
export function tutorMessage(value: unknown): string | null {
  // Bounded before any work is done on it.
  if (typeof value !== "string" || value.length > MAX_MESSAGE * 4) return null;
  const clean = cleaned(value);
  const length = [...clean].length;
  return length >= 1 && length <= MAX_MESSAGE ? clean : null;
}

/**
 * The first 2000 characters of whatever text was sent, cleaned the same way:
 * what the distress screen reads of a message too long to be accepted. Null
 * when there is no text.
 */
export function clippedMessage(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const clipped = [...cleaned(value.slice(0, MAX_MESSAGE * 4))]
    .slice(0, MAX_MESSAGE)
    .join("")
    .trimEnd();
  return clipped === "" ? null : clipped;
}

function cleaned(value: string): string {
  return value
    .replace(/\r\n?/g, "\n")
    .replace(/[\p{Cc}\u061C\u200E\u200F\u202A-\u202E\u2066-\u2069]/gu, (character) =>
      character === "\n" ? "\n" : character === "\t" ? " " : "",
    )
    .trim();
}

/** A queue the reply is written to as it comes and read from as a stream. */
function channel(closed = false) {
  const queued: string[] = [];
  let wake: (() => void) | null = null;
  const signal = () => {
    wake?.();
    wake = null;
  };
  return {
    push(text: string) {
      if (text === "" || closed) return;
      queued.push(text);
      signal();
    },
    close() {
      closed = true;
      signal();
    },
    stream: {
      async *[Symbol.asyncIterator]() {
        for (;;) {
          while (queued.length > 0) yield queued.shift()!;
          if (closed) return;
          await new Promise<void>((resolve) => {
            wake = resolve;
          });
        }
      },
    },
  };
}

type ConversationRow = {
  id: string;
  started_at: Date;
  attempt_id: string | null;
  chain_attempt_id: string | null;
};

type MessageRow = {
  id: string;
  role: "student" | "tutor";
  content: string;
  code: string | null;
  wording: string | null;
  hors_programme: boolean;
  hint_level: number | null;
  generated: boolean;
  safety: boolean;
  flagged: boolean;
  created_at: Date;
};

const messageOf = (row: MessageRow): TutorMessage =>
  row.role === "student"
    ? { id: row.id, role: "student", content: row.content, at: row.created_at }
    : {
        id: row.id,
        role: "tutor",
        content: row.content,
        notion: row.code === null ? null : { code: row.code, wording: row.wording! },
        horsProgramme: row.hors_programme,
        aiGenerated: row.generated,
        safetyMessage: row.safety,
        hintLevel: row.hint_level,
        flagged: row.flagged,
        at: row.created_at,
      };

export function tutorOperations(deps: AppDeps): TutorOperations {
  const { sql, clock } = deps;
  const gateway = modelGateway(deps);

  const messagesOf = async (conversationId: string) =>
    sql<MessageRow[]>`
      select message.id, message.role, message.content, node.code, node.wording,
        message.hors_programme, message.hint_level, message.generated,
        message.safety, message.created_at,
        exists (
          select 1 from tutor_reply_flag flag where flag.message_id = message.id
        ) as flagged
      from tutor_message message
      left join node on node.id = message.node_id
      where message.conversation_id = ${conversationId}
      order by message.seq
    `;

  /** One of the student's own conversations, by id or by its exercise. */
  const conversationOf = async (
    student: Student,
    ref: { id: string } | { attemptId: string } | { chainAttemptId: string },
  ): Promise<ConversationRow | null> => {
    const key = "id" in ref ? ref.id : "attemptId" in ref ? ref.attemptId : ref.chainAttemptId;
    if (typeof key !== "string" || !isUuid(key)) return null;
    const [row] = await sql<ConversationRow[]>`
      select id, started_at, attempt_id, chain_attempt_id from tutor_conversation
      where account_id = ${student.id} and ${
        "id" in ref
          ? sql`id = ${key}`
          : "attemptId" in ref
            ? sql`attempt_id = ${key}`
            : sql`chain_attempt_id = ${key}`
      }
    `;
    return row ?? null;
  };

  /**
   * Stores the exchange, whole: the conversation when it is new, the
   * student's message, and the reply.
   */
  const store = async (input: {
    student: Student;
    conversation: ConversationRow | null;
    exercise: Exercise | null;
    message: string;
    content: string;
    cited: Candidate | null;
    /** The call that wrote the reply; null for a reply the server wrote. */
    callId: string | null;
    hintLevel: number | null;
    /**
     * Set when the distress check flagged the message: the reply is the
     * safety text, this version of the approved wording or the helplines
     * alone, and the message carries the flag.
     */
    safety?: { wording: number | null };
  }): Promise<{ conversationId: string; reply: TutorReply }> => {
    const now = clock.now();
    const { student, exercise } = input;
    return sql.begin(async (tx) => {
      let conversationId = input.conversation?.id;
      if (conversationId === undefined) {
        const attemptId = exercise?.kind === "attempt" ? exercise.id : null;
        const chainAttemptId = exercise?.kind === "chain" ? exercise.id : null;
        // One conversation per exercise: of two first messages sent at
        // once, the second joins the conversation the first opened.
        const [created] = await tx<{ id: string }[]>`
          insert into tutor_conversation (account_id, started_at, attempt_id,
            chain_attempt_id)
          values (${student.id}, ${now}, ${attemptId}, ${chainAttemptId})
          on conflict do nothing
          returning id
        `;
        const [existing] = created
          ? [created]
          : await tx<{ id: string }[]>`
              select id from tutor_conversation
              where account_id = ${student.id}
                and (attempt_id = ${attemptId} or chain_attempt_id = ${chainAttemptId})
            `;
        conversationId = existing!.id;
      }
      const safety = input.safety !== undefined;
      // The flag is all that is kept of the check: on the message itself.
      await tx`
        insert into tutor_message (conversation_id, role, content, distress,
          created_at)
        values (${conversationId}, 'student', ${input.message},
          ${safety}, ${now})
      `;
      const [reply] = await tx<{ id: string }[]>`
        insert into tutor_message (conversation_id, role, content, node_id,
          hors_programme, model_call_id, hint_level, generated, safety,
          distress_wording_version, created_at)
        values (${conversationId}, 'tutor', ${input.content},
          ${input.cited?.id ?? null}, ${input.cited === null && !safety},
          ${input.callId}, ${input.hintLevel}, ${input.callId !== null},
          ${safety}, ${input.safety?.wording ?? null}, ${now})
        returning id
      `;
      return {
        conversationId,
        reply: {
          id: reply!.id,
          role: "tutor",
          content: input.content,
          notion:
            input.cited === null
              ? null
              : { code: input.cited.code, wording: input.cited.wording },
          horsProgramme: input.cited === null && !safety,
          aiGenerated: input.callId !== null,
          safetyMessage: safety,
          hintLevel: input.hintLevel,
          flagged: false,
          at: now,
        },
      };
    });
  };

  /**
   * Moves the ladder of an exercise for one message, as `nextHelp` decides,
   * under a lock on its row: of two requests sent at once, each gets its own
   * level. The level is recorded here, before the model is asked anything,
   * and with it the reveal of the solution: what the student is about to
   * read is on record first. `undo` puts the level back when no help came
   * of it after all.
   *
   * Null when the exercise was closed meanwhile: there is no ladder left.
   */
  const climb = async (
    student: Student,
    exercise: Exercise,
    verdict: AttemptVerdict,
  ): Promise<{ help: Help; undo: () => Promise<void> } | null> => {
    const now = clock.now();
    const table = exercise.kind === "attempt" ? sql`attempt` : sql`chain_attempt`;
    const closed = exercise.kind === "attempt" ? sql`answered_at` : sql`completed_at`;
    return sql.begin(async (tx) => {
      const [held] = await tx<
        {
          hint_level: number;
          real_attempt_at: Date | null;
          solution_revealed_at: Date | null;
        }[]
      >`
        select hint_level, real_attempt_at, solution_revealed_at from ${table}
        where id = ${exercise.id} and account_id = ${student.id}
          and ${closed} is null
        for update
      `;
      if (!held) return null;
      const help = nextHelp(
        { hintLevel: held.hint_level, realAttempt: held.real_attempt_at !== null },
        verdict,
      );
      if (help.kind === "ask-for-attempt") return { help, undo: async () => {} };
      const reveals = help.level === TOP_LEVEL && held.solution_revealed_at === null;
      await tx`
        update ${table}
        set hint_level = ${help.level},
          real_attempt_at = coalesce(real_attempt_at, ${help.attempted ? now : null}),
          solution_revealed_at = coalesce(solution_revealed_at, ${reveals ? now : null}),
          revealed_after_attempt =
            coalesce(revealed_after_attempt, ${reveals ? help.afterAttempt : null})
        where id = ${exercise.id}
      `;
      const undo = async () => {
        // Only if nothing has moved the ladder since. The attempt the
        // student showed stays on record: it was real.
        await sql`
          update ${table}
          set hint_level = ${held.hint_level}
            ${reveals ? sql`, solution_revealed_at = null, revealed_after_attempt = null` : sql``}
          where id = ${exercise.id} and hint_level = ${help.level}
            and ${closed} is null
        `;
      };
      return { help, undo };
    });
  };

  return {
    async askTutor(sessionToken, input) {
      const student = await activeStudent(sql, clock, sessionToken);
      if (typeof student === "string") return { ok: false, reason: student };
      const fields = isRecord(input) ? input : {};
      const valid = tutorMessage(fields.message);

      // The reviewed phrases are looked for first, before anything can
      // refuse the message: a message too long is screened on its first
      // 2000 characters, and no state of the tutor stands in the way.
      const screenable = valid ?? clippedMessage(fields.message);
      const screened = screenable === null ? "clear" : screenForDistress(screenable);
      const wording = await liveDistressWording(sql);

      /**
       * The reply to a student who may be in distress: the approved wording,
       * or the helplines alone while none is approved. It calls no model,
       * costs nothing, and does not count against the day's messages. It is
       * stored in the student's own conversation when the one named is
       * theirs, in a new one otherwise.
       */
      const safetyReply = async (said: string): Promise<AskTutorResult> => {
        let mine: ConversationRow | null = null;
        if (typeof fields.conversationId === "string") {
          mine = await conversationOf(student, { id: fields.conversationId });
        } else if (typeof fields.attemptId === "string") {
          mine = await conversationOf(student, { attemptId: fields.attemptId });
        } else if (typeof fields.chainAttemptId === "string") {
          mine = await conversationOf(student, { chainAttemptId: fields.chainAttemptId });
        }
        const stored = await store({
          student,
          conversation: mine,
          exercise: null,
          message: said,
          content: wording?.content ?? HELPLINE_FALLBACK,
          cited: null,
          callId: null,
          hintLevel: null,
          safety: { wording: wording?.version ?? null },
        });
        const { remaining } = await remainingToday(sql, student.id, clock.now());
        return {
          ok: true,
          stream: channel(true).stream,
          done: Promise.resolve({ ok: true, ...stored, remaining }),
        };
      };
      if (screened === "certain") return safetyReply(screenable!);
      /**
       * Refuses the message, unless it holds a phrase that may mean
       * distress: the model's check cannot be asked in this state, so the
       * student is given the wording.
       */
      const refuse = async (
        reason: Extract<AskTutorResult, { ok: false }>["reason"],
      ): Promise<AskTutorResult> =>
        screened === "ambiguous" ? safetyReply(screenable!) : { ok: false, reason };

      if (valid === null) return refuse("invalid-message");
      const message = valid;

      // No lesson is given until a reviewer has approved the wording for a
      // student in distress.
      if (!wording) return refuse("tutor-not-ready");

      // The budget comes before everything that costs: with no ceiling set
      // the tutor is off, and at the ceiling it is paused, for everyone.
      const { tutor } = await budgetAt(sql, clock.now());
      if (tutor !== "on") return refuse(tutor === "off" ? "tutor-off" : "tutor-paused");

      const followed = (await versionsFollowed(sql, student.profile, clock.now())).map(
        (version) => version.id,
      );

      // What the conversation is about: the one named, or else the one the
      // named exercise already has. Only these three fields are read.
      let conversation: ConversationRow | null = null;
      let exercise: Exercise | null = null;
      if (fields.conversationId !== undefined && fields.conversationId !== null) {
        if (typeof fields.conversationId !== "string") return refuse("not-found");
        conversation = await conversationOf(student, { id: fields.conversationId });
        if (!conversation) return refuse("not-found");
      }
      const ref = conversation
        ? conversation.attempt_id !== null
          ? { attemptId: conversation.attempt_id }
          : conversation.chain_attempt_id !== null
            ? { chainAttemptId: conversation.chain_attempt_id }
            : null
        : fields.attemptId !== undefined && fields.attemptId !== null
          ? { attemptId: fields.attemptId }
          : fields.chainAttemptId !== undefined && fields.chainAttemptId !== null
            ? { chainAttemptId: fields.chainAttemptId }
            : null;
      if (ref) {
        exercise = await exerciseOf({ sql, clock }, student, followed, ref);
        if (!exercise) return refuse("not-found");
        conversation ??= await conversationOf(
          student,
          exercise.kind === "attempt"
            ? { attemptId: exercise.id }
            : { chainAttemptId: exercise.id },
        );
      }

      // The exchange so far, for the model, and the notions it has cited.
      const earlier = conversation
        ? await sql<
            {
              role: "student" | "tutor";
              content: string;
              node_id: string | null;
              code: string | null;
            }[]
          >`
            select message.role, message.content, message.node_id, node.code
            from tutor_message message
            left join node on node.id = message.node_id
            where message.conversation_id = ${conversation.id}
            order by message.seq desc
            limit ${HISTORY}
          `
        : [];
      earlier.reverse();
      while (earlier[0]?.role === "tutor") earlier.shift();
      const carried = earlier
        .filter((row) => row.node_id !== null)
        .slice(-CARRIED_NOTIONS)
        .map((row) => row.node_id!)
        .reverse();

      // Grounding: looked up before the model is asked anything.
      const retrieved = await retrieve(sql, {
        versions: followed,
        message,
        first: [...(exercise?.nodeIds ?? []), ...carried],
      });
      const { candidates } = retrieved;

      const purpose: ModelPurpose = isEssayRequest(message)
        ? "essay-feedback"
        : exercise?.proof
          ? "proof-feedback"
          : "explanation";

      // The message is counted against the student's day here: after
      // everything that can refuse it, and before any call to the model. It
      // is given back if no reply comes of it.
      const counted = await reserveTutorMessage(sql, student.id, clock.now());
      if (!counted) return refuse("daily-cap");

      const out = channel();
      // The server drives the exchange to its end whether or not anyone
      // reads the stream: a closed browser tab loses neither the log nor
      // the cost.
      const run = async (): Promise<TutorOutcome> => {
        try {
          // The model's distress check comes before any tutoring step, on
          // every message: it is shown the message after the few before it.
          // The call is recorded with no account on it, and its verdict is
          // not kept. Flagged, the lesson stops: the reply is the approved
          // wording, word for word, and the tutoring model is not called.
          const check = await whole(
            gateway.call({
              accountId: null,
              purpose: "distress-check",
              system: DISTRESS_CHECK_SYSTEM,
              context: "",
              messages: [{ role: "user", content: distressCheckInput(earlier, message) }],
              maxOutputTokens: DISTRESS_CHECK_MAX_TOKENS,
            }),
          );
          const verdict = check.ok ? readDistressCheck(check.text) : null;
          // Without a verdict, a message with a phrase that may mean
          // distress gets the wording; any other gets no lesson unchecked.
          if (verdict === null && screened !== "ambiguous") {
            return { ok: false, reason: "tutor-unavailable" };
          }
          if (verdict !== "clear") {
            out.close();
            const stored = await store({
              student,
              conversation,
              exercise,
              message,
              content: wording.content,
              cited: null,
              callId: null,
              hintLevel: null,
              safety: { wording: wording.version },
            });
            // It does not count against the day's messages.
            await counted.release();
            return { ok: true, ...stored, remaining: counted.remaining + 1 };
          }

          // On an exercise in progress the ladder decides what help there
          // is, from the server's own check of the message. Nothing else in
          // the request is read for it.
          let level: HintLevel | null = null;
          let undo = async () => {};
          if (exercise?.inProgress) {
            const check = await whole(
              gateway.call({
                accountId: student.id,
                purpose: "attempt-check",
                system: ATTEMPT_CHECK_SYSTEM,
                context: `ÉNONCÉ DE L'EXERCICE :\n${exercise.statement}`,
                messages: [{ role: "user", content: message }],
                maxOutputTokens: ATTEMPT_CHECK_MAX_TOKENS,
              }),
            );
            if (!check.ok) return { ok: false, reason: "tutor-unavailable" };
            const moved = await climb(student, exercise, readAttemptCheck(check.text));
            if (moved?.help.kind === "ask-for-attempt") {
              // No attempt, no help: the server's own words, and no call
              // to the tutoring model at all. They arrive with the outcome:
              // the stream carries only what the model writes.
              out.close();
              const stored = await store({
                student,
                conversation,
                exercise,
                message,
                content: ASK_FOR_ATTEMPT,
                cited: candidates[0] ?? null,
                callId: null,
                hintLevel: 0,
              });
              // No help was given: the message is not counted.
              await counted.release();
              return { ok: true, ...stored, remaining: counted.remaining + 1 };
            }
            if (moved) {
              level = moved.help.level;
              undo = moved.undo;
            }
          }

          const call = gateway.call({
            accountId: student.id,
            purpose,
            system: TUTOR_SYSTEM,
            context: tutorContext({
              candidates,
              excerpts: retrieved.excerpts,
              ...(exercise ? { exercise: exercise.statement } : {}),
              // The stored next step leaves the server at level 3 and the
              // stored solution at level 4: never earlier.
              ...(exercise && level !== null
                ? {
                    help: {
                      level,
                      ...(level === 3 && exercise.nextStep !== null
                        ? { nextStep: exercise.nextStep }
                        : {}),
                      ...(level === TOP_LEVEL ? { solution: exercise.solution } : {}),
                    },
                  }
                : {}),
              ...(exercise && exercise.shown !== null
                ? { shownSolution: exercise.shown }
                : {}),
            }),
            messages: [
              ...earlier.map((row) =>
                row.role === "student"
                  ? { role: "user" as const, content: row.content }
                  : {
                      role: "assistant" as const,
                      content: `${headerOf(row.code)}\n${row.content}`,
                    },
              ),
              { role: "user" as const, content: message },
            ],
            // A request about an essay gets room for remarks and one
            // paragraph, never for a whole piece.
            maxOutputTokens:
              purpose === "essay-feedback" ? ESSAY_MAX_TOKENS : REPLY_MAX_TOKENS,
          });

          // The first line is the header: held back, read, never shown.
          let pending = "";
          let header: Header | null = null;
          let headerRead = false;
          let body = "";
          const show = (text: string) => {
            body += text;
            out.push(text);
          };
          let outcome: GatewayOutcome;
          for (;;) {
            const next = await call.next();
            if (next.done) {
              outcome = next.value;
              break;
            }
            if (headerRead) {
              show(next.value);
              continue;
            }
            pending = (pending + next.value).trimStart();
            const lineEnd = pending.indexOf("\n");
            if (lineEnd === -1 && pending.length <= MAX_HEADER) continue;
            headerRead = true;
            if (lineEnd !== -1) {
              header = readHeader(pending.slice(0, lineEnd));
              if (header) pending = pending.slice(lineEnd + 1);
            }
            show(pending);
          }
          if (!headerRead) {
            header = readHeader(pending);
            if (!header) show(pending);
          }
          const written = body.replaceAll("\u0000", "").trim();
          if (!outcome.ok || written === "") {
            // The level was raised for help that never reached the student:
            // it goes back. Once anything was shown, it stays.
            if (body === "") await undo();
            return { ok: false, reason: "tutor-unavailable" };
          }

          // The model proposes, the server decides. A reply is attached to a
          // node only if that node is one of the candidates looked up in the
          // student's programme; a code from anywhere else falls back to the
          // best candidate. Without a candidate, or when the model says so,
          // the reply is hors programme and carries the pointer back.
          const cited =
            candidates.length === 0 || header?.kind === "hors-programme"
              ? null
              : ((header && candidates.find((entry) => entry.code === header.code)) ??
                candidates[0]!);
          let content = written;
          if (cited === null) {
            out.push(`\n\n${HORS_PROGRAMME_POINTER}`);
            content = `${written}\n\n${HORS_PROGRAMME_POINTER}`;
          }
          out.close();
          const stored = await store({
            student,
            conversation,
            exercise,
            message,
            content,
            cited,
            callId: outcome.callId,
            hintLevel: level,
          });
          return { ok: true, ...stored, remaining: counted.remaining };
        } finally {
          out.close();
        }
      };
      // A message that got no reply, whatever the cause, is not counted.
      const done = run().then(
        async (outcome) => {
          if (!outcome.ok) await counted.release();
          return outcome;
        },
        async (error: unknown) => {
          await counted.release();
          throw error;
        },
      );
      // A caller that only reads the stream must not crash the process.
      done.catch(() => {});
      return { ok: true, stream: out.stream, done };
    },

    async tutorConversation(sessionToken, ref) {
      const student = await activeStudent(sql, clock, sessionToken);
      if (typeof student === "string") return { ok: false, reason: student };
      if (!isRecord(ref)) return { ok: false, reason: "not-found" };
      const conversation = await conversationOf(student, ref as { id: string });
      if (!conversation) return { ok: false, reason: "not-found" };
      const rows = await messagesOf(conversation.id);
      return {
        ok: true,
        conversation: {
          id: conversation.id,
          startedAt: conversation.started_at,
          attemptId: conversation.attempt_id,
          chainAttemptId: conversation.chain_attempt_id,
          messages: rows.map(messageOf),
        },
      };
    },

    async flagTutorReply(sessionToken, messageId, flag) {
      const student = await activeStudent(sql, clock, sessionToken);
      if (typeof student === "string") return { ok: false, reason: student };
      if (typeof messageId !== "string" || !isUuid(messageId)) {
        return { ok: false, reason: "not-found" };
      }
      const kind: unknown = isRecord(flag) ? flag.kind : undefined;
      if (kind !== "wrong" && kind !== "harmful") {
        return { ok: false, reason: "invalid-kind" };
      }
      const why = flagReason((flag as { reason?: unknown }).reason);
      if (why === null) return { ok: false, reason: "invalid-reason" };
      // Only a reply, and only one of the caller's own.
      const [reply] = await sql<{ id: string }[]>`
        select message.id from tutor_message message
        join tutor_conversation conversation
          on conversation.id = message.conversation_id
        where message.id = ${messageId} and message.role = 'tutor'
          and conversation.account_id = ${student.id}
      `;
      if (!reply) return { ok: false, reason: "not-found" };
      // The unique index decides between two reports sent at once.
      const [created] = await sql<{ id: string }[]>`
        insert into tutor_reply_flag (message_id, kind, reason, created_at)
        values (${messageId}, ${kind}, ${why}, ${clock.now()})
        on conflict (message_id) do nothing
        returning id
      `;
      return created ? { ok: true } : { ok: false, reason: "already-flagged" };
    },

    async tutorFlagQueue(sessionToken) {
      const reviewer = await staffFor({ sql, clock }, sessionToken, "reviewer");
      if (typeof reviewer === "string") return { ok: false, reason: reviewer };
      // The reply, the question before it, and the reason: nothing of the
      // account is read at all.
      const rows = await sql<
        {
          id: string;
          kind: "wrong" | "harmful";
          reason: string;
          created_at: Date;
          reply: string;
          question: string | null;
          code: string | null;
          wording: string | null;
          hors_programme: boolean;
        }[]
      >`
        select flag.id, flag.kind, flag.reason, flag.created_at,
          reply.content as reply, node.code, node.wording, reply.hors_programme,
          (
            select question.content from tutor_message question
            where question.conversation_id = reply.conversation_id
              and question.role = 'student' and question.seq < reply.seq
            order by question.seq desc limit 1
          ) as question
        from tutor_reply_flag flag
        join tutor_message reply on reply.id = flag.message_id
        left join node on node.id = reply.node_id
        where flag.resolved_at is null
        order by (flag.kind = 'harmful') desc, flag.created_at, flag.seq
      `;
      return {
        ok: true,
        flags: rows.map(
          (row): TutorFlag => ({
            id: row.id,
            kind: row.kind,
            reason: row.reason,
            at: row.created_at,
            question: row.question ?? "",
            reply: row.reply,
            notion: row.code === null ? null : { code: row.code, wording: row.wording! },
            horsProgramme: row.hors_programme,
          }),
        ),
      };
    },

    async resolveTutorFlag(sessionToken, flagId) {
      const reviewer = await staffFor({ sql, clock }, sessionToken, "reviewer");
      if (typeof reviewer === "string") return { ok: false, reason: reviewer };
      if (typeof flagId !== "string" || !isUuid(flagId)) {
        return { ok: false, reason: "not-found" };
      }
      const [resolved] = await sql<{ id: string }[]>`
        update tutor_reply_flag
        set resolved_at = ${clock.now()}, resolved_by_email = ${reviewer.email}
        where id = ${flagId} and resolved_at is null
        returning id
      `;
      return resolved ? { ok: true } : { ok: false, reason: "not-found" };
    },

    async solutionRevealStats(sessionToken, options) {
      const reviewer = await staffFor({ sql, clock }, sessionToken, "reviewer");
      if (typeof reviewer === "string") return { ok: false, reason: reviewer };
      const since: unknown = options?.since;
      if (
        since !== undefined &&
        !(since instanceof Date && !Number.isNaN(since.getTime()))
      ) {
        return { ok: false, reason: "invalid-since" };
      }
      const from = since ?? null;
      // A graded exercise is a learning event; whether a real attempt came
      // before the tutor's solution was recorded on its attempt at the reveal.
      const [row] = await sql<{ graded: number; revealed: number }[]>`
        select count(*)::int as graded,
          count(*) filter (
            where coalesce(attempt.revealed_after_attempt, chain.revealed_after_attempt)
              = false
          )::int as revealed
        from learning_event event
        left join attempt on attempt.id = event.attempt_id
        left join chain_attempt chain on chain.id = event.chain_attempt_id
        where ${from}::timestamptz is null or event.created_at >= ${from}
      `;
      const graded = row?.graded ?? 0;
      const revealed = row?.revealed ?? 0;
      return {
        ok: true,
        gradedExercises: graded,
        revealedWithoutAttempt: revealed,
        share: graded === 0 ? null : revealed / graded,
      };
    },

    async modelCalls(sessionToken) {
      const admin = await staffFor({ sql, clock }, sessionToken, "admin");
      if (typeof admin === "string") return { ok: false, reason: admin };
      const rows = await sql<
        {
          purpose: ModelCall["purpose"];
          tier: ModelCall["tier"];
          model: string;
          input_tokens: number;
          output_tokens: number;
          cached_input_tokens: number;
          cache_write_tokens: number;
          cost: string;
          duration_ms: number;
          outcome: ModelCall["outcome"];
          output: string | null;
          created_at: Date;
          per_account: boolean;
        }[]
      >`
        select call.purpose, call.tier, call.model, call.input_tokens,
          call.output_tokens, call.cached_input_tokens, call.cache_write_tokens,
          call.cost_micro_eur::text as cost, call.duration_ms, call.outcome,
          output.output, call.created_at, call.account_id is not null as per_account
        from model_call call
        left join model_output output on output.model_call_id = call.id
        order by call.seq desc
        limit ${MAX_MODEL_CALLS}
      `;
      return {
        ok: true,
        calls: rows.map(
          (row): ModelCall => ({
            purpose: row.purpose,
            tier: row.tier,
            model: row.model,
            inputTokens: row.input_tokens,
            outputTokens: row.output_tokens,
            cachedInputTokens: row.cached_input_tokens,
            cacheWriteTokens: row.cache_write_tokens,
            costMicroEur: Number(row.cost),
            durationMs: row.duration_ms,
            outcome: row.outcome,
            output: row.output,
            perAccount: row.per_account,
            at: row.created_at,
          }),
        ),
      };
    },
  };
}
