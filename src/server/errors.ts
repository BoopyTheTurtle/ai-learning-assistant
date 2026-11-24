import type { TransactionSql } from "postgres";
import { activeStudent } from "./accounts.ts";
import { isSubject } from "./catalogue.ts";
import type {
  AnswerInput,
  App,
  AppDeps,
  CalibrationVerdict,
  Confidence,
  ErrorLogEntry,
  ErrorType,
  ItemType,
} from "./app.ts";
import { ANSWERED_TYPES, servedVersions } from "./content.ts";
import { firstAnswersOfDay, lockedItems } from "./learner.ts";
import { parisDay, parisMidnight } from "./paris.ts";
import { isUuid, versionsFollowed } from "./programme.ts";

type ErrorOperations = Pick<
  App,
  "setErrorType" | "errorLog" | "targetedSet" | "calibration"
>;

/**
 * The seven causes of an error. The order is also how two types with the
 * same count are ranked: the first listed comes first.
 */
export const ERROR_TYPES: readonly ErrorType[] = [
  "concept",
  "method-choice",
  "procedure",
  "calculation",
  "misread-question",
  "written-expression",
  "time",
];

const isErrorType = (value: unknown): value is ErrorType =>
  (ERROR_TYPES as readonly unknown[]).includes(value);

/** The student's most recent answers to a type of item that make the median. */
const MEDIAN_WINDOW = 50;

/** An answer slower than this many times the student's median ran out of time. */
const SLOW_FACTOR = 3;
/** Earlier answers to the same type of item needed before a median means anything. */
const MIN_PRIOR_ANSWERS = 5;

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? sorted[middle]!
    : (sorted[middle - 1]! + sorted[middle]!) / 2;
}

/**
 * The type proposed for a wrong answer, which the student may change.
 *
 * An answer that took more than three times the student's median time on
 * items of the same type, over at least five earlier answers, is put down to
 * time. Otherwise a wrong maths expression is a calculation error, a wrong
 * typed text an error of written expression, and anything else an error on
 * the concept.
 */
export function defaultErrorType(answer: {
  answerInput: AnswerInput;
  durationMs: number;
  /** The times of the student's earlier answers to items of the same type. */
  priorDurationsMs: number[];
}): ErrorType {
  const { priorDurationsMs: prior } = answer;
  if (
    prior.length >= MIN_PRIOR_ANSWERS &&
    answer.durationMs > SLOW_FACTOR * median(prior)
  ) {
    return "time";
  }
  if (answer.answerInput === "maths") return "calculation";
  if (answer.answerInput === "text") return "written-expression";
  return "concept";
}

/**
 * Server-internal. Writes the error entry of an incorrect answer. Call it in
 * the transaction that records the answer's learning event: that event is
 * left out of the median, which is taken over the student's fifty most
 * recent answers to items of the same type.
 */
export async function recordError(
  tx: TransactionSql,
  wrong: {
    eventId: string;
    accountId: string;
    itemType: ItemType;
    answerInput: AnswerInput;
    durationMs: number;
    at: Date;
  },
): Promise<void> {
  const prior = await tx<{ duration_ms: number }[]>`
    select event.duration_ms from learning_event event
    join content_item item on item.id = event.item_id
    where event.account_id = ${wrong.accountId} and event.kind = 'answer'
      and item.type = ${wrong.itemType} and event.id <> ${wrong.eventId}
    order by event.created_at desc, event.seq desc
    limit ${MEDIAN_WINDOW}
  `;
  const type = defaultErrorType({
    answerInput: wrong.answerInput,
    durationMs: wrong.durationMs,
    priorDurationsMs: prior.map((row) => row.duration_ms),
  });
  await tx`
    insert into error_entry (event_id, account_id, type, created_at)
    values (${wrong.eventId}, ${wrong.accountId}, ${type}, ${wrong.at})
  `;
}

/**
 * Error types by how often they occur, the most frequent first, each with
 * how many of its entries the student picked themselves.
 */
function ranked(
  entries: { type: ErrorType; chosen: boolean }[],
): { type: ErrorType; count: number; confirmed: number }[] {
  return ERROR_TYPES.map((type) => {
    const mine = entries.filter((entry) => entry.type === type);
    return {
      type,
      count: mine.length,
      confirmed: mine.filter((entry) => entry.chosen).length,
    };
  })
    .filter((entry) => entry.count > 0)
    // The sort is stable: equal counts stay in the order of ERROR_TYPES.
    .sort((a, b) => b.count - a.count);
}

/**
 * The thresholds of the calibration verdicts, in one place. Shares are in
 * hundredths.
 */
export const CALIBRATION = {
  /** Answers at one confidence level before a verdict is given. */
  minAnswers: 10,
  /** "Certain" is overconfident under this share of correct answers. */
  certainUnder: 80,
  /** "Assez sûr" is overconfident under this share. */
  fairlySureUnder: 60,
  /** "Je ne sais pas" and "pas sûr" are underconfident over this share. */
  unsureOver: 80,
} as const;

/**
 * What the answers given at one confidence level say of the student's
 * judgement. Overconfident: at least ten answers at "certain" with under 80%
 * correct, or at "assez sûr" with under 60%. Underconfident: at least ten at
 * "je ne sais pas" or "pas sûr" with over 80% correct.
 */
export function calibrationVerdict(
  confidence: Confidence,
  answers: number,
  correct: number,
): CalibrationVerdict {
  if (answers < CALIBRATION.minAnswers) return "not-enough-data";
  // Whole numbers on both sides: no rounding at the thresholds.
  const share = correct * 100;
  if (confidence === 4 && share < CALIBRATION.certainUnder * answers) {
    return "overconfident";
  }
  if (confidence === 3 && share < CALIBRATION.fairlySureUnder * answers) {
    return "overconfident";
  }
  if (confidence <= 2 && share > CALIBRATION.unsureOver * answers) {
    return "underconfident";
  }
  return "calibrated";
}

/** How many entries the log lists as recent. */
const RECENT_ENTRIES = 20;
/** How many items a targeted set holds at most. */
const TARGETED_SET_SIZE = 10;
/** A correct answer this recent keeps an item out of the targeted set. */
const RECENTLY_CORRECT_MS = 7 * 24 * 60 * 60_000;

type EntryRow = {
  event_id: string;
  type: ErrorType;
  chosen: boolean;
  created_at: Date;
  /** The instant of the entry's event and, as text, its sequence number. */
  event_at: Date;
  seq: string;
  item_id: string;
  programme_version_id: string;
  subject: string;
};

export function errorOperations({ sql, clock }: AppDeps): ErrorOperations {
  /** Every entry of one student's log, newest first. */
  const entriesOf = (accountId: string) => sql<EntryRow[]>`
    select entry.event_id, entry.type, entry.chosen, entry.created_at,
      event.created_at as event_at, event.seq::text as seq, event.item_id,
      item.programme_version_id,
      version.subject
    from error_entry entry
    join learning_event event on event.id = entry.event_id
    join content_item item on item.id = event.item_id
    join programme_version version on version.id = item.programme_version_id
    where entry.account_id = ${accountId}
    order by event.created_at desc, event.seq desc
  `;

  /** The codes of the nodes each item is tagged to. */
  const nodeCodes = async (itemIds: string[]) => {
    const codes = new Map<string, string[]>();
    if (itemIds.length === 0) return codes;
    const tags = await sql<{ item_id: string; code: string }[]>`
      select tag.item_id, node.code from content_item_node tag
      join node on node.id = tag.node_id
      where tag.item_id in ${sql(itemIds)}
      order by node.code
    `;
    for (const tag of tags) {
      const list = codes.get(tag.item_id);
      if (list) list.push(tag.code);
      else codes.set(tag.item_id, [tag.code]);
    }
    return codes;
  };

  return {
    async setErrorType(sessionToken, eventId, type) {
      const student = await activeStudent(sql, clock, sessionToken);
      if (typeof student === "string") return { ok: false, reason: student };
      if (!isErrorType(type)) return { ok: false, reason: "invalid-type" };
      if (typeof eventId !== "string" || !isUuid(eventId)) {
        return { ok: false, reason: "not-found" };
      }
      // Only an incorrect answer has an entry, and only its student owns it.
      const [changed] = await sql<{ event_id: string }[]>`
        update error_entry set type = ${type}, chosen = true
        where event_id = ${eventId} and account_id = ${student.id}
        returning event_id
      `;
      return changed ? { ok: true } : { ok: false, reason: "not-found" };
    },

    async errorLog(sessionToken) {
      const student = await activeStudent(sql, clock, sessionToken);
      if (typeof student === "string") return { ok: false, reason: student };
      const entries = await entriesOf(student.id);
      const subjects = [...new Set(entries.map((entry) => entry.subject))]
        .map((subject) => {
          const mine = entries.filter((entry) => entry.subject === subject);
          return { subject, total: mine.length, counts: ranked(mine) };
        })
        .sort(
          (a, b) =>
            b.total - a.total ||
            (a.subject < b.subject ? -1 : a.subject > b.subject ? 1 : 0),
        );
      const recent = entries.slice(0, RECENT_ENTRIES);
      const codes = await nodeCodes([...new Set(recent.map((entry) => entry.item_id))]);
      return {
        ok: true,
        subjects,
        recent: recent.map(
          (entry): ErrorLogEntry => ({
            eventId: entry.event_id,
            itemId: entry.item_id,
            subject: entry.subject,
            nodes: codes.get(entry.item_id) ?? [],
            type: entry.type,
            chosen: entry.chosen,
            at: entry.created_at,
          }),
        ),
      };
    },

    async targetedSet(sessionToken, subject) {
      const student = await activeStudent(sql, clock, sessionToken);
      if (typeof student === "string") return { ok: false, reason: student };
      if (!isSubject(subject)) return { ok: false, reason: "unknown-subject" };
      const entries = (await entriesOf(student.id)).filter(
        (entry) => entry.subject === subject,
      );
      const types = ranked(entries);
      if (types.length === 0) return { ok: false, reason: "no-errors" };
      const now = clock.now();
      const followed = (await versionsFollowed(sql, student.profile, now)).map(
        (version) => version.id,
      );

      /** The set against one type of error; empty when nothing can be served. */
      const setFor = async (type: ErrorType) => {
        // The most recent error of that type on each item of a followed
        // programme: entries come newest first.
        // An event's place is its instant, then its sequence number: two
        // events may carry the same instant. The map keeps the order of the
        // entries.
        const lastError = new Map<string, { at: Date; seq: bigint }>();
        for (const entry of entries) {
          if (entry.type !== type || lastError.has(entry.item_id)) continue;
          if (!followed.includes(entry.programme_version_id)) continue;
          lastError.set(entry.item_id, {
            at: entry.event_at,
            seq: BigInt(entry.seq),
          });
        }
        if (lastError.size === 0) return [];
        // The nodes where that type of error occurred.
        const nodes = await sql<{ node_id: string }[]>`
          select distinct node_id from content_item_node
          where item_id in ${sql([...lastError.keys()])}
        `;
        // Through the gate: approved, in circulation, pool open, answerable,
        // and not locked.
        const served = (
          await servedVersions(sql, { under: nodes.map((row) => row.node_id) })
        ).filter((row) => ANSWERED_TYPES.includes(row.type));
        const locked = await lockedItems(
          sql,
          student.id,
          followed,
          served.map((row) => row.item_id),
        );
        const candidates = served.filter((row) => !locked.has(row.item_id));
        if (candidates.length === 0) return [];
        const answered = await sql<
          {
            item_id: string;
            last_correct: Date | null;
            last_correct_seq: string | null;
            today: boolean;
          }[]
        >`
          select item_id,
            (array_agg(created_at order by created_at desc, seq desc)
              filter (where correct))[1] as last_correct,
            (array_agg(seq order by created_at desc, seq desc)
              filter (where correct))[1]::text as last_correct_seq,
            bool_or(created_at >= ${parisMidnight(parisDay(now))}) as today
          from learning_event
          where account_id = ${student.id}
            and item_id in ${sql(candidates.map((row) => row.item_id))}
          group by item_id
        `;
        const history = new Map(answered.map((row) => [row.item_id, row]));
        const correctSince = (itemId: string, since: Date) =>
          (history.get(itemId)?.last_correct?.getTime() ?? -Infinity) > since.getTime();
        // An item is still missed until it is answered correctly after its
        // last error. The missed items come first, the most recent error
        // first; then the other items of those nodes, in the order of their
        // refs, unless they were answered correctly in the last seven days.
        const isMissed = (itemId: string) => {
          const error = lastError.get(itemId);
          if (!error) return false;
          const correct = history.get(itemId);
          if (!correct?.last_correct || correct.last_correct_seq === null) return true;
          const gap = correct.last_correct.getTime() - error.at.getTime();
          return gap < 0 || (gap === 0 && BigInt(correct.last_correct_seq) < error.seq);
        };
        const newestFirst = [...lastError.keys()];
        const missed = candidates
          .filter((row) => isMissed(row.item_id))
          .sort(
            (a, b) => newestFirst.indexOf(a.item_id) - newestFirst.indexOf(b.item_id),
          );
        const recent = new Date(now.getTime() - RECENTLY_CORRECT_MS);
        const others = candidates.filter(
          (row) => !isMissed(row.item_id) && !correctSince(row.item_id, recent),
        );
        const set = [...missed, ...others].slice(0, TARGETED_SET_SIZE);
        const codes = await nodeCodes(set.map((row) => row.item_id));
        return set.map((row) => ({
          itemId: row.item_id,
          nodes: codes.get(row.item_id) ?? [],
          missed: isMissed(row.item_id),
          answeredToday: history.get(row.item_id)?.today ?? false,
        }));
      };

      // The most frequent type first; when it has nothing left to serve, the
      // next one that has.
      for (const { type } of types) {
        const items = await setFor(type);
        if (items.length > 0) return { ok: true, type, items };
      }
      return { ok: true, type: types[0]!.type, items: [] };
    },

    async calibration(sessionToken) {
      const student = await activeStudent(sql, clock, sessionToken);
      if (typeof student === "string") return { ok: false, reason: student };
      // The same evidence as the learner model reads: the first answer to
      // an item on a day. Answering again once the solution was shown says
      // nothing of the student's judgement. Only answers given with a
      // stated confidence: a completed chain has none.
      const rows = await sql<{ confidence: Confidence; answers: number; correct: number }[]>`
        with evidence as (${firstAnswersOfDay(sql, student.id)})
        select confidence, count(*)::int as answers,
          (count(*) filter (where correct))::int as correct
        from evidence
        where confidence is not null
        group by confidence
      `;
      return {
        ok: true,
        levels: ([1, 2, 3, 4] as const).map((confidence) => {
          const row = rows.find((entry) => entry.confidence === confidence);
          const answers = row?.answers ?? 0;
          const correct = row?.correct ?? 0;
          return {
            confidence,
            answers,
            correct,
            share: answers === 0 ? null : correct / answers,
            verdict: calibrationVerdict(confidence, answers, correct),
          };
        }),
      };
    },
  };
}
