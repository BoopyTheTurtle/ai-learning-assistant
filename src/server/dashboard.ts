import type { Sql } from "postgres";
import type {
  App,
  AppDeps,
  DashboardFigure,
  DashboardShare,
  DashboardWeek,
  TodayPhase,
} from "./app.ts";
import { checkpointGain, checkpointPercent } from "./checkpoint.ts";
import { addDays, parisMidnight } from "./paris.ts";
import { lastRetentionRun } from "./retention-log.ts";
import { staffFor } from "./roles.ts";
import { sessionOpenings } from "./today.ts";
import { weeklyReveals } from "./tutor.ts";
import { monthSpend, parisWeek } from "./usage.ts";

// The alpha's dashboard: what the association measures to know whether the
// design works and what it costs. Every figure is computed here, from the
// tables the app already keeps; nothing is sent to an analytics service.
//
// A week is a calendar week in Paris, Monday 00:00 to the next Monday 00:00,
// named by its Monday. "Student" means an account whose role is student:
// reviewers and admins are counted nowhere, whatever they did before they
// were given the role. The evaluation harness runs on a database of its own,
// so its synthetic students never reach these tables.
//
// - Active student: a student with at least one learning event (a graded
//   answer, a completed chain, a checkpoint answer) or one message sent to
//   the tutor in the week.
// - AI calls and cost: every `model_call` row of the week, whatever its
//   purpose and whether or not it is still tied to an account, with the cost
//   the gateway stored. Each is divided by the week's active students.
// - Checkpoint gain over 4 weeks: over the students with a scored checkpoint
//   this week and an earlier one to compare it with, the mean of this week's
//   score minus the earlier one, in percentage points. The earlier one is
//   the checkpoint of four weeks before; failing that, of five weeks before;
//   failing that, of three (see `baselineWeek`). A checkpoint closed with no
//   question answered is not a score: it counts nowhere.
// - Recall first: of the Today sessions started in the week in which a
//   recall was possible and at least one step was answered, the share whose
//   first answered step was a recall step. A session composed for a student
//   who had answered nothing has nothing to recall and is left out.
// - Unattempted reveals: the ladder's own exercises (`weeklyReveals`), each
//   counted once, in the week of its reveal, or of its grading when nothing
//   was revealed.
// - Flagged items: of the distinct items a student opened this week or the
//   week before (an attempt or a chain attempt started), the share a student
//   flagged this week. A flag counts in the week it was sent: a student may
//   report on Monday what they were served on Sunday.
// - Return rate: of the students active the week before, the share active
//   this week.
//
// Each share comes with the number of distinct students behind it, and is
// marked when they are fewer than five.
//
// A deleted account takes its events, sessions, and checkpoints with it:
// past weeks then count one student fewer. The cost of its calls stays.

type DashboardOperations = Pick<App, "alphaDashboard">;

/** How many weeks the dashboard lists, the current one included. */
export const DASHBOARD_WEEKS = 8;

/** A figure that rests on fewer students than this is marked as such. */
export const SMALL_COHORT = 5;

/**
 * How many weeks back the checkpoint a gain is measured from was taken, in
 * the order tried: four, the span the metric names; then five, the longer
 * span, so that a student who missed one week is not lost; then three.
 */
const GAIN_SPANS = [4, 5, 3];

export const isSmallCohort = (students: number): boolean => students < SMALL_COHORT;

/** A count out of another; no share at all when there is nothing to divide by. */
export function shareOf(part: number, whole: number): DashboardShare {
  return { part, whole, share: whole > 0 ? part / whole : null };
}

const figureOf = (part: number, whole: number, students: number): DashboardFigure => ({
  ...shareOf(part, whole),
  students,
  smallCohort: isSmallCohort(students),
});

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

/**
 * The week whose checkpoint this week's is compared with, among the weeks
 * the student has a score for: four weeks before, else five, else three.
 * Null when none of the three holds a score.
 */
export function baselineWeek(scored: string[], week: string): string | null {
  for (const span of GAIN_SPANS) {
    const candidate = addDays(week, -7 * span);
    if (scored.includes(candidate)) return candidate;
  }
  return null;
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

/** The values of a week, in a map that makes an empty list for a week not met yet. */
function byWeek<Row extends { week: string }>(rows: readonly Row[]): (week: string) => Row[] {
  const weeks = new Map<string, Row[]>();
  for (const row of rows) {
    const list = weeks.get(row.week);
    if (list) list.push(row);
    else weeks.set(row.week, [row]);
  }
  return (week) => weeks.get(week) ?? [];
}

const distinct = (values: string[]) => new Set(values).size;

/**
 * What the dashboard reads, over the whole period at once: one statement
 * per figure, grouped by week in Paris, and run one after the other so
 * that a page load never takes more than one connection.
 */
async function readPeriod(sql: Sql, period: { from: Date; to: Date }, firstWeek: string) {
  const { from, to } = period;
  const active = await sql<{ week: string; account_id: string }[]>`
    select distinct seen.week, seen.account_id
    from (
      select to_char(date_trunc('week', event.created_at at time zone 'Europe/Paris'),
          'YYYY-MM-DD') as week,
        event.account_id
      from learning_event event
      where event.created_at >= ${from} and event.created_at < ${to}
      union all
      select to_char(date_trunc('week', message.created_at at time zone 'Europe/Paris'),
          'YYYY-MM-DD') as week,
        conversation.account_id
      from tutor_message message
      join tutor_conversation conversation on conversation.id = message.conversation_id
      where message.role = 'student'
        and message.created_at >= ${from} and message.created_at < ${to}
    ) seen
    join account on account.id = seen.account_id
    where account.role = 'student'
  `;
  const calls = await sql<{ week: string; calls: number; cost: string }[]>`
    select to_char(date_trunc('week', created_at at time zone 'Europe/Paris'),
        'YYYY-MM-DD') as week,
      count(*)::int as calls, coalesce(sum(cost_micro_eur), 0)::text as cost
    from model_call
    where created_at >= ${from} and created_at < ${to}
    group by 1
  `;
  // The scored checkpoints of students, back to the earliest week a gain
  // may be measured from. One with no answer at all is not a score.
  const earliest = addDays(firstWeek, -7 * Math.max(...GAIN_SPANS));
  const checkpoints = await sql<
    { account_id: string; week: string; correct: number; total: number }[]
  >`
    select checkpoint.account_id, checkpoint.week::text as week,
      checkpoint.correct_count as correct, checkpoint.item_count as total
    from checkpoint
    join account on account.id = checkpoint.account_id
    where account.role = 'student' and checkpoint.week >= ${earliest}::date
      and checkpoint.closed_at is not null and checkpoint.item_count > 0
      and exists (
        select 1 from checkpoint_item question
        where question.checkpoint_id = checkpoint.id and question.answered_at is not null
      )
  `;
  const sessions = await sessionOpenings(sql, period);
  const reveals = await weeklyReveals(sql, period);
  const opened = await sql<{ week: string; item_id: string; account_id: string }[]>`
    select distinct
      to_char(date_trunc('week', opened.started_at at time zone 'Europe/Paris'),
        'YYYY-MM-DD') as week,
      opened.item_id, opened.account_id
    from (
      select account_id, item_id, started_at from attempt
      where started_at >= ${from} and started_at < ${to}
      union all
      select account_id, item_id, started_at from chain_attempt
      where started_at >= ${from} and started_at < ${to}
    ) opened
    join account on account.id = opened.account_id
    where account.role = 'student'
  `;
  const flags = await sql<{ week: string; item_id: string }[]>`
    select distinct
      to_char(date_trunc('week', created_at at time zone 'Europe/Paris'), 'YYYY-MM-DD') as week,
      item_id
    from item_flag
    where created_at >= ${from} and created_at < ${to}
  `;
  return { active, calls, checkpoints, sessions, reveals, opened, flags };
}

export function dashboardOperations({ sql, clock }: AppDeps): DashboardOperations {
  return {
    async alphaDashboard(sessionToken) {
      const admin = await staffFor({ sql, clock }, sessionToken, "admin");
      if (typeof admin === "string") return { ok: false, reason: admin };
      const now = clock.now();
      // One week more than is shown: the oldest needs the one before it,
      // for the return rate and for the items opened the week before.
      const periods = dashboardWeeks(now, DASHBOARD_WEEKS + 1);
      const shown = periods.slice(0, DASHBOARD_WEEKS);
      const spend = await monthSpend(sql, now);
      const read = await readPeriod(
        sql,
        { from: periods.at(-1)!.from, to: periods[0]!.to },
        shown.at(-1)!.week,
      );

      const activeIn = byWeek(read.active);
      const callsIn = byWeek(read.calls);
      const revealsIn = byWeek(read.reveals);
      const openedIn = byWeek(read.opened);
      const flagsIn = byWeek(read.flags);
      const sessionsIn = byWeek(
        read.sessions.map((session) => ({ ...session, week: parisWeek(session.startedAt) })),
      );
      const testedIn = byWeek(read.checkpoints);
      const scoresOf = new Map<string, Map<string, number>>();
      for (const row of read.checkpoints) {
        const scores = scoresOf.get(row.account_id) ?? new Map<string, number>();
        scores.set(row.week, checkpointPercent(row.correct, row.total)!);
        scoresOf.set(row.account_id, scores);
      }

      const weeks = shown.map(({ week }, index): DashboardWeek => {
        const before = addDays(week, -7);
        const actives = activeIn(week).map((row) => row.account_id);
        const previous = activeIn(before).map((row) => row.account_id);
        const { calls = 0, cost = "0" } = callsIn(week)[0] ?? {};
        const costMicroEur = Number(cost);

        const tested = testedIn(week);
        const pairs = tested.flatMap((row) => {
          const scores = scoresOf.get(row.account_id)!;
          const from = baselineWeek([...scores.keys()], week);
          return from === null ? [] : [{ before: scores.get(from)!, after: scores.get(week)! }];
        });

        const counted = sessionsIn(week).filter(
          (session) => session.recallPossible && session.firstPhase !== null,
        );
        const reveals = revealsIn(week)[0];
        // Opened this week or the week before; flagged this week.
        const served = [...openedIn(week), ...openedIn(before)];
        const servedItems = new Set(served.map((row) => row.item_id));
        const flagged = flagsIn(week).filter((flag) => servedItems.has(flag.item_id));

        return {
          week,
          partial: index === 0,
          activeStudents: actives.length,
          smallCohort: isSmallCohort(actives.length),
          aiCalls: calls,
          costMicroEur,
          costPerActiveMicroEur: costPerActive(costMicroEur, actives.length),
          callsPerActive: callsPerActive(calls, actives.length),
          checkpointGain: {
            tested: tested.length,
            students: pairs.length,
            meanPoints: meanGain(pairs),
            smallCohort: isSmallCohort(pairs.length),
          },
          recallFirst: {
            ...recallFirst(counted),
            students: distinct(counted.map((session) => session.accountId)),
            smallCohort: isSmallCohort(distinct(counted.map((session) => session.accountId))),
          },
          unattemptedReveals: figureOf(
            reveals?.revealed ?? 0,
            reveals?.exercises ?? 0,
            reveals?.students ?? 0,
          ),
          flaggedItems: figureOf(
            flagged.length,
            servedItems.size,
            distinct(served.map((row) => row.account_id)),
          ),
          returning: {
            ...returning(previous, actives),
            students: previous.length,
            smallCohort: isSmallCohort(previous.length),
          },
        };
      });
      return { ok: true, weeks, spend, retention: await lastRetentionRun(sql) };
    },
  };
}
