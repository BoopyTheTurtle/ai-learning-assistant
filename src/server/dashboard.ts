import type { Sql } from "postgres";
import type { App, AppDeps, DashboardShare, DashboardWeek, TodayPhase } from "./app.ts";
import { checkpointGain, checkpointPercent } from "./checkpoint.ts";
import { addDays, parisMidnight } from "./paris.ts";
import { staffFor } from "./roles.ts";
import { sessionOpenings } from "./today.ts";
import { revealCounts } from "./tutor.ts";
import { monthSpend, parisWeek } from "./usage.ts";

// The alpha's dashboard: what the association measures to know whether the
// design works and what it costs. Every figure is computed here, from the
// tables the app already keeps; nothing is sent to an analytics service.
//
// A week is a calendar week in Paris, Monday 00:00 to the next Monday 00:00.
// "Student" means an account whose role is student: reviewers and admins
// are counted nowhere. The evaluation harness runs on a database of its
// own, so its synthetic students never reach these tables.
//
// - Active student: a student with at least one learning event (a graded
//   answer, a completed chain, a checkpoint answer) or one message sent to
//   the tutor in the week.
// - AI calls and cost: every `model_call` row of the week, whatever its
//   purpose and whether or not it is tied to an account, with the cost the
//   gateway stored. Each is divided by the week's active students.
// - Checkpoint gain over 4 weeks: over the students with a scored
//   checkpoint this week and one exactly four weeks earlier, the mean of
//   this week's score minus the earlier one, in percentage points.
// - Recall first: of the Today sessions started in the week in which a
//   recall was possible and at least one step was answered, the share whose
//   first answered step was a recall step. A session composed for a student
//   who had answered nothing has nothing to recall and is left out.
// - Unattempted reveals: the ladder's own statistic (`revealCounts`), over
//   the exercises graded or revealed in the week.
// - Flagged items: of the distinct items a student opened in the week (an
//   attempt or a chain attempt started), the share a student flagged in the
//   same week.
// - Return rate: of the students active the week before, the share active
//   this week.
//
// A deleted account takes its events, sessions, and checkpoints with it:
// past weeks then count one student fewer. The cost of its calls stays.

type DashboardOperations = Pick<App, "alphaDashboard">;

/** How many weeks the dashboard lists, the current one included. */
export const DASHBOARD_WEEKS = 8;

/** A figure that rests on fewer students than this is marked as such. */
export const SMALL_COHORT = 5;

/** How many weeks back the checkpoint a gain is measured from was taken. */
const GAIN_WEEKS = 4;

export const isSmallCohort = (students: number): boolean => students < SMALL_COHORT;

/** A count out of another; no share at all when there is nothing to divide by. */
export function shareOf(part: number, whole: number): DashboardShare {
  return { part, whole, share: whole > 0 ? part / whole : null };
}

/** In whole millionths of a euro; null when no student was active. */
export function costPerActive(costMicroEur: number, actives: number): number | null {
  return actives > 0 ? Math.round(costMicroEur / actives) : null;
}

/** Null when no student was active. */
export function callsPerActive(calls: number, actives: number): number | null {
  return actives > 0 ? calls / actives : null;
}

/**
 * The mean of the students' gains, in percentage points to one decimal;
 * null without any student. Each gain is the checkpoint's own (`checkpointGain`).
 */
export function meanGain(pairs: { before: number; after: number }[]): number | null {
  if (pairs.length === 0) return null;
  const sum = pairs.reduce(
    (total, pair) => total + checkpointGain([pair.before, pair.after])!,
    0,
  );
  return Math.round((sum / pairs.length) * 10) / 10;
}

/** Of those active the week before, those active this week. */
export function returning(previous: string[], current: string[]): DashboardShare {
  const now = new Set(current);
  const before = new Set(previous);
  return shareOf([...before].filter((id) => now.has(id)).length, before.size);
}

/**
 * Of the sessions where a recall was possible and a step was answered,
 * those whose first answered step was a recall step.
 */
export function recallFirst(
  sessions: { recallPossible: boolean; firstPhase: TodayPhase | null }[],
): DashboardShare {
  const counted = sessions.filter(
    (session) => session.recallPossible && session.firstPhase !== null,
  );
  return shareOf(
    counted.filter((session) => session.firstPhase === "recall").length,
    counted.length,
  );
}

/**
 * The last `count` calendar weeks in Paris, the one `now` falls in first:
 * each named by its Monday, from that Monday's midnight to the next one's.
 */
export function dashboardWeeks(
  now: Date,
  count: number,
): { week: string; from: Date; to: Date }[] {
  const current = parisWeek(now);
  return Array.from({ length: count }, (_, back) => {
    const week = addDays(current, -7 * back);
    return { week, from: parisMidnight(week), to: parisMidnight(addDays(week, 7)) };
  });
}

type Period = { week: string; from: Date; to: Date };

/** The students active in the period, by account id. */
async function activeStudents(sql: Sql, { from, to }: Period): Promise<string[]> {
  const rows = await sql<{ id: string }[]>`
    select account.id from account
    where account.role = 'student' and (
      exists (
        select 1 from learning_event event
        where event.account_id = account.id
          and event.created_at >= ${from} and event.created_at < ${to}
      )
      or exists (
        select 1 from tutor_message message
        join tutor_conversation conversation on conversation.id = message.conversation_id
        where conversation.account_id = account.id and message.role = 'student'
          and message.created_at >= ${from} and message.created_at < ${to}
      )
    )
  `;
  return rows.map((row) => row.id);
}

/** Every figure of one week but the return rate, which needs the week before. */
async function figuresOf(sql: Sql, period: Period) {
  const { week, from, to } = period;
  const [actives, [calls], gains, sessions, reveals, [flags]] = await Promise.all([
    activeStudents(sql, period),
    sql<{ calls: number; cost: string }[]>`
      select count(*)::int as calls, coalesce(sum(cost_micro_eur), 0)::text as cost
      from model_call where created_at >= ${from} and created_at < ${to}
    `,
    // One checkpoint per student and week: the pair is this week's and the
    // one of four weeks before, both scored.
    sql<{ correct: number; total: number; before_correct: number; before_total: number }[]>`
      select latest.correct_count as correct, latest.item_count as total,
        earlier.correct_count as before_correct, earlier.item_count as before_total
      from checkpoint latest
      join checkpoint earlier on earlier.account_id = latest.account_id
        and earlier.week = latest.week - ${GAIN_WEEKS * 7}::int
      join account on account.id = latest.account_id
      where account.role = 'student' and latest.week = ${week}::date
        and latest.closed_at is not null and latest.item_count > 0
        and earlier.closed_at is not null and earlier.item_count > 0
    `,
    sessionOpenings(sql, { from, to }),
    revealCounts(sql, { from, to, studentsOnly: true }),
    sql<{ served: number; flagged: number }[]>`
      with served as (
        select opened.item_id
        from (
          select account_id, item_id, started_at from attempt
          union all
          select account_id, item_id, started_at from chain_attempt
        ) opened
        join account on account.id = opened.account_id
        where account.role = 'student'
          and opened.started_at >= ${from} and opened.started_at < ${to}
        group by opened.item_id
      )
      select
        (select count(*)::int from served) as served,
        (
          select count(distinct flag.item_id)::int from item_flag flag
          join served on served.item_id = flag.item_id
          where flag.created_at >= ${from} and flag.created_at < ${to}
        ) as flagged
    `,
  ]);
  const cost = Number(calls!.cost);
  return {
    actives,
    figures: {
      week,
      activeStudents: actives.length,
      smallCohort: isSmallCohort(actives.length),
      aiCalls: calls!.calls,
      costMicroEur: cost,
      costPerActiveMicroEur: costPerActive(cost, actives.length),
      callsPerActive: callsPerActive(calls!.calls, actives.length),
      checkpointGain: {
        students: gains.length,
        meanPoints: meanGain(
          gains.map((row) => ({
            before: checkpointPercent(row.before_correct, row.before_total)!,
            after: checkpointPercent(row.correct, row.total)!,
          })),
        ),
        smallCohort: isSmallCohort(gains.length),
      },
      recallFirst: recallFirst(sessions),
      unattemptedReveals: shareOf(reveals.revealedWithoutAttempt, reveals.gradedExercises),
      flaggedItems: shareOf(flags!.flagged, flags!.served),
    },
  };
}

export function dashboardOperations({ sql, clock }: AppDeps): DashboardOperations {
  return {
    async alphaDashboard(sessionToken) {
      const admin = await staffFor({ sql, clock }, sessionToken, "admin");
      if (typeof admin === "string") return { ok: false, reason: admin };
      const now = clock.now();
      // One week more than is shown: the oldest needs the one before it.
      const periods = dashboardWeeks(now, DASHBOARD_WEEKS + 1);
      const [spend, before, ...read] = await Promise.all([
        monthSpend(sql, now),
        activeStudents(sql, periods.at(-1)!),
        ...periods.slice(0, DASHBOARD_WEEKS).map((period) => figuresOf(sql, period)),
      ]);
      const weeks = read.map(({ actives, figures }, index): DashboardWeek => {
        const previous = read[index + 1]?.actives ?? before;
        return {
          ...figures,
          partial: index === 0,
          returning: {
            ...returning(previous, actives),
            smallCohort: isSmallCohort(previous.length),
          },
        };
      });
      return { ok: true, weeks, spend };
    },
  };
}
