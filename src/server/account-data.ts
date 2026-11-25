import type { Sql, TransactionSql } from "postgres";
import { accountForSession } from "./accounts.ts";
import type {
  App,
  AppDeps,
  Confidence,
  DataExport,
  DeleteAccountResult,
  ErrorType,
  ExportedAnswer,
  LearningEvent,
  Role,
} from "./app.ts";
import type { ModelPurpose, ModelTier } from "./ports.ts";
import { SESSION_LIFETIME_MS } from "./sign-in.ts";
import { normaliseEmail } from "./tokens.ts";

// A student's rights over their own data: read all of it, and delete it.
// The retention jobs delete accounts through `removeAccount` too.

type AccountDataOperations = Pick<App, "exportMyData" | "deleteAccount">;

/**
 * Server-internal. Deletes an account and every row tied to it. Call it in
 * a transaction.
 *
 * Most tables go by `on delete cascade` from the account: sessions, parental
 * links, role changes, attempts, chain attempts, learning events and the
 * error log, the review schedule, Today sessions, checkpoints, tutor
 * conversations with their messages and reports, the log of model outputs,
 * and the usage counters. The student's flags on items do not, and are
 * removed here: their reason is text the student wrote. The sign-in links
 * sent to the address are tied to the account by no foreign key: the caller
 * removes them with `forgetAddress` once this transaction has committed.
 *
 * What stays, with the account reference set to null: the cost rows of
 * `model_call`, so that the month's spend never goes down, and the name
 * kept as text on what a former reviewer or admin signed.
 */
export async function removeAccount(
  tx: TransactionSql,
  account: { id: string; email: string },
): Promise<void> {
  await tx`delete from item_flag where account_id = ${account.id}`;
  await tx`delete from account where id = ${account.id}`;
}

/**
 * Server-internal. Removes the sign-in links sent to the address of an
 * account that has just been deleted. Call it after that transaction has
 * committed, never inside it: signing in locks a link and then the account,
 * and a deletion that held the account while it waited for the link would
 * deadlock with it. A link followed in between signs the address up as a
 * new account, as it would a moment later.
 */
export async function forgetAddress(sql: Sql, email: string): Promise<void> {
  await sql`delete from sign_in_link where email = ${email}`;
}

/** The question a student was shown, or the title of a chain. */
const questionOf = (body: { prompt?: unknown; title?: unknown }): string =>
  typeof body.prompt === "string"
    ? body.prompt
    : typeof body.title === "string"
      ? body.title
      : "";

type StoredAnswer = {
  text?: unknown;
  index?: unknown;
  knewIt?: unknown;
  wrongProposals?: unknown;
  revealedSteps?: unknown;
};

/** What the student answered, in words: the choice picked, not its key. */
function answerOf(answer: StoredAnswer, body: { choices?: unknown }): ExportedAnswer {
  if (typeof answer.text === "string") return { text: answer.text };
  if (typeof answer.knewIt === "boolean") return { knewIt: answer.knewIt };
  if (typeof answer.index === "number" && Array.isArray(body.choices)) {
    return { choice: String(body.choices[answer.index] ?? "") };
  }
  return {
    wrongProposals: typeof answer.wrongProposals === "number" ? answer.wrongProposals : 0,
    revealedSteps: typeof answer.revealedSteps === "number" ? answer.revealedSteps : 0,
  };
}

type Body = { prompt?: unknown; title?: unknown; choices?: unknown };

export function accountDataOperations({ sql, clock }: AppDeps): AccountDataOperations {
  return {
    async exportMyData(sessionToken) {
      const account = await accountForSession(sql, clock, sessionToken);
      if (!account) return { ok: false, reason: "not-signed-in" };
      const id = account.id;

      const [row] = await sql<
        {
          created_at: Date;
          last_active_at: Date;
          inactivity_warned_at: Date | null;
          waitlisted_at: Date | null;
          admitted_at: Date | null;
          display_name: string | null;
          birth_year: number | null;
          birth_month: number | null;
          session_year: number | null;
          specialities: string[] | null;
          options: string[] | null;
          consented_at: Date | null;
          parent_email: string | null;
          parent_confirmed_at: Date | null;
          dyslexia_display: boolean;
        }[]
      >`
        select created_at, last_active_at, inactivity_warned_at,
          waitlisted_at, admitted_at,
          display_name, birth_year, birth_month, session_year, specialities,
          options, consented_at, parent_email, parent_confirmed_at,
          dyslexia_display
        from account where id = ${id}
      `;
      // Deleted between the two reads.
      if (!row) return { ok: false, reason: "not-signed-in" };

      // A checkpoint still open has no event yet: they are written when
      // it closes.
      const events = await sql<
        {
          created_at: Date;
          kind: LearningEvent["kind"];
          item_id: string;
          version: number;
          body: Body;
          correct: boolean;
          confidence: Confidence | null;
          hint_level: number;
          solution_revealed: boolean;
          assisted: boolean;
          self_graded: boolean;
          duration_ms: number;
          answer: StoredAnswer;
        }[]
      >`
        select event.created_at, event.kind, event.item_id, version.version,
          version.body, event.correct, event.confidence, event.hint_level,
          event.solution_revealed, event.assisted, event.self_graded,
          event.duration_ms, event.answer
        from learning_event event
        join content_item_version version on version.id = event.item_version_id
        where event.account_id = ${id}
        order by event.created_at, event.seq
      `;
      const errors = await sql<
        { created_at: Date; item_id: string; body: Body; type: ErrorType; chosen: boolean }[]
      >`
        select entry.created_at, event.item_id, version.body, entry.type,
          entry.chosen
        from error_entry entry
        join learning_event event on event.id = entry.event_id
        join content_item_version version on version.id = event.item_version_id
        where entry.account_id = ${id}
        order by event.created_at, event.seq
      `;
      const sessions = await sql<
        {
          started_at: Date;
          ended_at: Date | null;
          abandoned_at: Date | null;
          reflection_hardest: string | null;
          reflection_next: string | null;
          reflected_at: Date | null;
        }[]
      >`
        select started_at, ended_at, abandoned_at, reflection_hardest,
          reflection_next, reflected_at
        from study_session where account_id = ${id}
        order by started_at, seq
      `;
      const conversations = await sql<
        {
          id: string;
          started_at: Date;
          kind: "question" | "chain" | null;
          item_id: string | null;
          body: Body | null;
        }[]
      >`
        select conversation.id, conversation.started_at,
          case when attempt.id is not null then 'question'
            when chain.id is not null then 'chain' end as kind,
          coalesce(attempt.item_id, chain.item_id) as item_id,
          version.body
        from tutor_conversation conversation
        left join attempt on attempt.id = conversation.attempt_id
        left join chain_attempt chain on chain.id = conversation.chain_attempt_id
        left join content_item_version version
          on version.id = coalesce(attempt.item_version_id, chain.item_version_id)
        where conversation.account_id = ${id}
        -- Two conversations may start at the same instant: the one whose
        -- first message was written first comes first.
        order by conversation.started_at,
          (select min(seq) from tutor_message
            where conversation_id = conversation.id),
          conversation.id
      `;
      const messages = await sql<
        {
          conversation_id: string;
          created_at: Date;
          role: "student" | "tutor";
          content: string;
          flag_kind: "wrong" | "harmful" | null;
          flag_reason: string | null;
          flagged_at: Date | null;
          distress: boolean;
          safety: boolean;
          hors_programme: boolean;
          hint_level: number | null;
          incomplete: boolean;
          code: string | null;
          wording: string | null;
        }[]
      >`
        select message.conversation_id, message.created_at, message.role,
          message.content, flag.kind as flag_kind, flag.reason as flag_reason,
          flag.created_at as flagged_at, message.distress, message.safety,
          message.hors_programme, message.hint_level, message.incomplete,
          node.code, node.wording
        from tutor_message message
        join tutor_conversation conversation
          on conversation.id = message.conversation_id
        left join tutor_reply_flag flag on flag.message_id = message.id
        left join node on node.id = message.node_id
        where conversation.account_id = ${id}
        order by message.seq
      `;
      // What the model wrote for the account outside a stored reply.
      const outputs = await sql<{ created_at: Date; purpose: ModelPurpose; output: string }[]>`
        select output.created_at, call.purpose, output.output
        from model_output output
        join model_call call on call.id = output.model_call_id
        where output.account_id = ${id}
          and not exists (
            select 1 from tutor_message message
            where message.model_call_id = call.id
          )
        order by output.created_at, call.seq
      `;
      const parentLinks = await sql<{ created_at: Date }[]>`
        select created_at from parental_consent_link
        where account_id = ${id} order by created_at
      `;
      const checkpoints = await sql<
        {
          week: string;
          started_at: Date;
          closed_at: Date | null;
          correct_count: number | null;
          item_count: number | null;
        }[]
      >`
        select week::text as week, started_at, closed_at, correct_count,
          item_count
        from checkpoint where account_id = ${id}
        order by started_at, seq
      `;
      const flags = await sql<
        { created_at: Date; item_id: string; body: Body; reason: string }[]
      >`
        select flag.created_at, flag.item_id, version.body, flag.reason
        from item_flag flag
        join content_item_version version on version.id = flag.item_version_id
        where flag.account_id = ${id}
        order by flag.created_at, flag.seq
      `;
      // The question is read from the version the student last answered.
      const schedule = await sql<
        {
          item_id: string;
          body: Body | null;
          due_at: Date;
          last_review_at: Date;
          reps: number;
          lapses: number;
        }[]
      >`
        select schedule.item_id, due_at, last_review_at, reps, lapses, (
          select version.body from learning_event event
          join content_item_version version on version.id = event.item_version_id
          where event.account_id = schedule.account_id
            and event.item_id = schedule.item_id
          order by event.created_at desc, event.seq desc limit 1
        ) as body
        from review_schedule schedule
        where schedule.account_id = ${id}
        order by due_at, schedule.item_id
      `;
      const inProgress = await sql<
        {
          kind: "question" | "chain";
          started_at: Date;
          item_id: string;
          body: Body;
          confidence: Confidence | null;
          hint_level: number;
        }[]
      >`
        select 'question' as kind, attempt.started_at, attempt.item_id,
          version.body, attempt.confidence, attempt.hint_level
        from attempt
        join content_item_version version on version.id = attempt.item_version_id
        where attempt.account_id = ${id} and attempt.answered_at is null
        union all
        select 'chain', chain.started_at, chain.item_id, version.body, null,
          chain.max_hint_level
        from chain_attempt chain
        join content_item_version version on version.id = chain.item_version_id
        where chain.account_id = ${id} and chain.completed_at is null
        order by started_at, item_id
      `;
      const tutorDays = await sql<{ day: string; messages: number }[]>`
        select day::text as day, messages from tutor_usage
        where account_id = ${id} order by day
      `;
      const feedbackWeeks = await sql<{ week: string; feedbacks: number }[]>`
        select week::text as week, feedbacks from feedback_usage
        where account_id = ${id} order by week
      `;
      // Of a checkpoint still open: what was given, never whether it is right.
      const openAnswers = await sql<
        { week: string; answered_at: Date; item_id: string; body: Body; answer: StoredAnswer }[]
      >`
        select checkpoint.week::text as week, item.answered_at, item.item_id,
          version.body, item.answer
        from checkpoint_item item
        join checkpoint on checkpoint.id = item.checkpoint_id
        join content_item_version version on version.id = item.item_version_id
        where checkpoint.account_id = ${id} and checkpoint.closed_at is null
          and item.answered_at is not null
        order by item.answered_at, item.position
      `;
      // The token is the session itself: only its dates leave.
      const liveSessions = await sql<{ expires_at: Date }[]>`
        select expires_at from session
        where account_id = ${id} and expires_at > ${clock.now()}
        order by expires_at
      `;
      const roles = await sql<
        { changed_at: Date; role: Role; source: "admin" | "configuration" }[]
      >`
        select changed_at, role, source from role_change
        where account_id = ${id} order by changed_at, id
      `;
      const calls = await sql<{ created_at: Date; purpose: ModelPurpose; tier: ModelTier }[]>`
        select created_at, purpose, tier from model_call
        where account_id = ${id} order by created_at, seq
      `;
      const ladder = await sql<
        {
          kind: "question" | "chain";
          item_id: string;
          body: Body;
          started_at: Date;
          hint_level: number;
          real_attempt_at: Date | null;
          solution_asked_at: Date | null;
          solution_revealed_at: Date | null;
        }[]
      >`
        select 'question' as kind, attempt.item_id, version.body, attempt.started_at,
          attempt.hint_level, attempt.real_attempt_at, attempt.solution_asked_at,
          attempt.solution_revealed_at
        from attempt
        join content_item_version version on version.id = attempt.item_version_id
        where attempt.account_id = ${id}
          and (attempt.hint_level > 0 or attempt.real_attempt_at is not null
            or attempt.solution_asked_at is not null
            or attempt.solution_revealed_at is not null)
        union all
        select 'chain', chain.item_id, version.body, chain.started_at,
          chain.max_hint_level, chain.real_attempt_at, null, chain.solution_revealed_at
        from chain_attempt chain
        join content_item_version version on version.id = chain.item_version_id
        where chain.account_id = ${id}
          and (chain.max_hint_level > 0 or chain.real_attempt_at is not null
            or chain.solution_revealed_at is not null)
        order by started_at, item_id
      `;

      const data: DataExport = {
        exportedAt: clock.now(),
        account: {
          email: account.email,
          role: account.role,
          status: account.status,
          createdAt: row.created_at,
          lastActiveAt: row.last_active_at,
          inactivityWarnedAt: row.inactivity_warned_at,
          waitlistedAt: row.waitlisted_at,
          admittedAt: row.admitted_at,
        },
        profile:
          row.display_name === null
            ? null
            : {
                displayName: row.display_name,
                birthYear: row.birth_year!,
                birthMonth: row.birth_month!,
                sessionYear: row.session_year!,
                specialities: row.specialities ?? [],
                options: row.options ?? [],
                consentedAt: row.consented_at,
              },
        parent:
          row.parent_email === null
            ? null
            : {
                email: row.parent_email,
                consentedAt: row.parent_confirmed_at,
                confirmationSentAt: parentLinks.map((link) => link.created_at),
              },
        learningEvents: events.map((event) => ({
          at: event.created_at,
          kind: event.kind,
          itemId: event.item_id,
          question: questionOf(event.body),
          version: event.version,
          correct: event.correct,
          confidence: event.confidence,
          hintLevel: event.hint_level,
          solutionRevealed: event.solution_revealed,
          assisted: event.assisted,
          selfGraded: event.self_graded,
          durationMs: event.duration_ms,
          answer: answerOf(event.answer, event.body),
        })),
        errorLog: errors.map((entry) => ({
          at: entry.created_at,
          itemId: entry.item_id,
          question: questionOf(entry.body),
          type: entry.type,
          chosen: entry.chosen,
        })),
        sessions: sessions.map((session) => ({
          startedAt: session.started_at,
          endedAt: session.ended_at,
          abandonedAt: session.abandoned_at,
          reflection:
            session.reflection_hardest === null
              ? null
              : {
                  hardest: session.reflection_hardest,
                  next: session.reflection_next,
                  at: session.reflected_at!,
                },
        })),
        tutorConversations: conversations.map((conversation) => ({
          startedAt: conversation.started_at,
          exercise:
            conversation.kind === null
              ? null
              : {
                  kind: conversation.kind,
                  itemId: conversation.item_id!,
                  question: questionOf(conversation.body ?? {}),
                },
          messages: messages
            .filter((message) => message.conversation_id === conversation.id)
            .map((message) => ({
              at: message.created_at,
              role: message.role,
              content: message.content,
              report:
                message.flag_kind === null
                  ? null
                  : {
                      kind: message.flag_kind,
                      reason: message.flag_reason!,
                      at: message.flagged_at!,
                    },
              distress: message.distress,
              safetyMessage: message.safety,
              notion:
                message.code === null
                  ? null
                  : { code: message.code, wording: message.wording! },
              horsProgramme: message.hors_programme,
              hintLevel: message.hint_level,
              incomplete: message.incomplete,
            })),
        })),
        modelOutputs: outputs.map((output) => ({
          at: output.created_at,
          purpose: output.purpose,
          output: output.output,
        })),
        checkpoints: checkpoints.map((checkpoint) => ({
          week: checkpoint.week,
          startedAt: checkpoint.started_at,
          closedAt: checkpoint.closed_at,
          correct: checkpoint.correct_count,
          total: checkpoint.item_count,
        })),
        itemFlags: flags.map((flag) => ({
          at: flag.created_at,
          itemId: flag.item_id,
          question: questionOf(flag.body),
          reason: flag.reason,
        })),
        reviewSchedule: schedule.map((entry) => ({
          itemId: entry.item_id,
          question: questionOf(entry.body ?? {}),
          dueAt: entry.due_at,
          lastReviewAt: entry.last_review_at,
          reviews: entry.reps,
          lapses: entry.lapses,
        })),
        exercisesInProgress: inProgress.map((exercise) => ({
          kind: exercise.kind,
          startedAt: exercise.started_at,
          itemId: exercise.item_id,
          question: questionOf(exercise.body),
          confidence: exercise.confidence,
          hintLevel: exercise.hint_level,
        })),
        usage: {
          tutorMessages: [...tutorDays],
          detailedFeedbacks: [...feedbackWeeks],
        },
        display: { dyslexiaFriendly: row.dyslexia_display },
        checkpointAnswers: openAnswers.map((entry) => ({
          week: entry.week,
          at: entry.answered_at,
          itemId: entry.item_id,
          question: questionOf(entry.body),
          answer: answerOf(entry.answer, entry.body),
        })),
        signInSessions: liveSessions.map((session) => ({
          startedAt: new Date(session.expires_at.getTime() - SESSION_LIFETIME_MS),
          expiresAt: session.expires_at,
        })),
        roleChanges: roles.map((change) => ({
          at: change.changed_at,
          role: change.role,
          source: change.source,
        })),
        modelCalls: calls.map((call) => ({
          at: call.created_at,
          purpose: call.purpose,
          tier: call.tier,
        })),
        ladder: ladder.map((entry) => ({
          kind: entry.kind,
          itemId: entry.item_id,
          question: questionOf(entry.body),
          startedAt: entry.started_at,
          hintLevel: entry.hint_level,
          realAttemptAt: entry.real_attempt_at,
          solutionAskedAt: entry.solution_asked_at,
          solutionRevealedAt: entry.solution_revealed_at,
        })),
      };
      return { ok: true, data };
    },

    async deleteAccount(sessionToken, confirmation) {
      const account = await accountForSession(sql, clock, sessionToken);
      if (!account) return { ok: false, reason: "not-signed-in" };
      if (account.role !== "student") return { ok: false, reason: "staff-account" };
      if (
        typeof confirmation !== "string" ||
        normaliseEmail(confirmation) !== account.email
      ) {
        return { ok: false, reason: "confirmation-required" };
      }
      const result = await sql.begin(async (tx): Promise<DeleteAccountResult> => {
        // Rechecked under the row lock: a role may have been granted since.
        const [current] = await tx<{ role: Role }[]>`
          select role from account where id = ${account.id} for update
        `;
        if (!current) return { ok: false, reason: "not-signed-in" };
        if (current.role !== "student") return { ok: false, reason: "staff-account" };
        await removeAccount(tx, account);
        return { ok: true };
      });
      // After the commit: see `forgetAddress`.
      if (result.ok) await forgetAddress(sql, account.email);
      return result;
    },
  };
}
