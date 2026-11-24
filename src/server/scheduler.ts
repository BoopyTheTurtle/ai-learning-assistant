import { createHash } from "node:crypto";
import {
  createEmptyCard,
  fsrs,
  Rating as FsrsRating,
  State,
  type Card,
} from "ts-fsrs";
import { addDays, daysBetween, parisDay, parisMidnight } from "./paris.ts";

// The review scheduler. This is the only module that imports the FSRS
// library: callers pass a card's previous state, a rating, and the time of
// the review, and read the new state. The library never reads the system
// clock here: every call names the time. Nothing of the library's own shapes
// is stored: its card is rebuilt from our fields at each review.

/** How well the student answered, as FSRS grades it. */
export type Rating = "again" | "hard" | "good" | "easy";

/** What is kept of an item's schedule for one student between two reviews. */
export type CardState = {
  /** In days: how long the memory lasts. */
  stability: number;
  /** From 1, easiest, to 10. */
  difficulty: number;
  /**
   * When FSRS proposes the next review. The date the student is held to is
   * `effectiveDueDate`, worked out when it is read.
   */
  dueAt: Date;
  lastReviewAt: Date;
  /** How many graded answers the state rests on. */
  reps: number;
  /** How many times a known item was forgotten. */
  lapses: number;
  /** The rating of the last review. */
  lastRating: Rating;
};

const DAY_MS = 24 * 60 * 60_000;

/** No review is proposed further ahead than a year. */
export const MAXIMUM_INTERVAL_DAYS = 365;

const scheduler = fsrs({
  // Fuzz would spread due dates at random: off, so that a schedule can be
  // predicted and tested.
  enable_fuzz: false,
  // No learning steps of a few minutes: students revise in daily sessions,
  // so intervals are whole days from the first answer.
  enable_short_term: false,
  // The bac is at most a school year away; the library's default is a century.
  maximum_interval: MAXIMUM_INTERVAL_DAYS,
});

const grades: Record<Rating, Exclude<FsrsRating, FsrsRating.Manual>> = {
  again: FsrsRating.Again,
  hard: FsrsRating.Hard,
  good: FsrsRating.Good,
  easy: FsrsRating.Easy,
};

/** What a graded answer says, as far as the rating needs it. */
export type Graded = {
  correct: boolean;
  /** 1 "je ne sais pas" to 4 "certain"; null when none was asked. */
  confidence: number | null;
  hintLevel: number;
  assisted: boolean;
  solutionRevealed: boolean;
};

/**
 * The FSRS rating of a graded answer. An error is "again". A correct answer
 * given with help (a hint, assistance, or a revealed solution) is "hard",
 * and so is one the student was not sure of (confidence 1 or 2); "assez sûr"
 * is "good" and "certain" is "easy". Without a stated confidence, as for a
 * worked-example chain, a correct answer without help is "good".
 */
export function ratingOf(answer: Graded): Rating {
  if (!answer.correct) return "again";
  if (answer.hintLevel > 0 || answer.assisted || answer.solutionRevealed) {
    return "hard";
  }
  if (answer.confidence === null) return "good";
  if (answer.confidence >= 4) return "easy";
  return answer.confidence === 3 ? "good" : "hard";
}

/** The library's card for a state of ours. Without steps, a seen card is in review. */
const cardOf = (state: CardState): Card => ({
  due: state.dueAt,
  stability: state.stability,
  difficulty: state.difficulty,
  // The library works the elapsed time out from the last review itself.
  elapsed_days: 0,
  scheduled_days: Math.max(
    0,
    Math.round((state.dueAt.getTime() - state.lastReviewAt.getTime()) / DAY_MS),
  ),
  learning_steps: 0,
  reps: state.reps,
  lapses: state.lapses,
  state: State.Review,
  last_review: state.lastReviewAt,
});

/**
 * The state of a card after a review at `at`. `previous` is null for the
 * first review of an item.
 */
export function schedule(
  previous: CardState | null,
  rating: Rating,
  at: Date,
): CardState {
  const card = previous ? cardOf(previous) : createEmptyCard(at);
  const next = scheduler.next(card, at, grades[rating]).card;
  // The library keeps "easy" a day past "good" and "good" a day past "hard"
  // even at its maximum, which it then passes by a day or two.
  const latest = new Date(at.getTime() + MAXIMUM_INTERVAL_DAYS * DAY_MS);
  return {
    stability: next.stability,
    difficulty: next.difficulty,
    dueAt: next.due.getTime() <= latest.getTime() ? next.due : latest,
    lastReviewAt: at,
    reps: next.reps,
    lapses: next.lapses,
    lastRating: rating,
  };
}

/** A number from 0 to `count - 1`, always the same for a student and an item. */
function slotFor(accountId: string, itemId: string, count: number): number {
  const hash = createHash("sha256").update(`${accountId}:${itemId}`).digest();
  return hash.readUInt32BE(0) % Math.max(count, 1);
}

/**
 * The date a student is held to for a review, from the date FSRS proposed.
 * Worked out each time a due date is read, never stored: the exam date, the
 * student's session, and the final window can all change after the review.
 * It only ever brings the proposal in. Days are calendar days in Paris.
 *
 * 1. A wrong answer comes back the next day: after "again" the item is due
 *    by the start of the day after the review, so that a student who returns
 *    tomorrow, at any hour, finds it.
 *
 * 2. The exam-proximity cap: every item falls due at least once in the final
 *    window before its subject's written exam, and no review made before the
 *    exam day is due on that day or after it. The window is the
 *    `finalWindowDays` days that end on the eve of the exam.
 *    - No exam date, or reviewed on the exam day or after it: no cap.
 *    - Reviewed before the window: a date past a chosen day of the window is
 *      brought to the start of that day. The day is `finalWindowDays - 2`
 *      days after the window's start at most, so the eve is left free.
 *    - Reviewed inside the window: a date on the exam day or after it is
 *      brought to the start of a chosen day, from the day after the review
 *      to the eve of the exam.
 *    - Reviewed on the eve itself: such a date becomes the last instant
 *      before the exam day, since every earlier day has started and the item
 *      would be due again at once.
 *    The chosen day comes from a hash of the student and the item: capped
 *    items spread over the days instead of piling on one, and an item always
 *    lands on the same day.
 */
export function effectiveDueDate(input: {
  /** What FSRS proposed. */
  proposed: Date;
  reviewedAt: Date;
  lastRating: Rating;
  /** The written exam's day, `YYYY-MM-DD`, or null when unknown. */
  examDay: string | null;
  finalWindowDays: number;
  accountId: string;
  itemId: string;
}): Date {
  const { reviewedAt, examDay, finalWindowDays } = input;
  const earliest = (a: Date, b: Date) => (a.getTime() <= b.getTime() ? a : b);
  const reviewDay = parisDay(reviewedAt);
  const due =
    input.lastRating === "again"
      ? earliest(input.proposed, parisMidnight(addDays(reviewDay, 1)))
      : input.proposed;
  if (examDay === null || reviewDay >= examDay) return due;

  const examStart = parisMidnight(examDay);
  const eve = addDays(examDay, -1);
  const windowStart = addDays(examDay, -finalWindowDays);
  const slot = (count: number) => slotFor(input.accountId, input.itemId, count);
  if (reviewDay < windowStart) {
    return earliest(
      due,
      parisMidnight(addDays(windowStart, slot(finalWindowDays - 1))),
    );
  }
  if (due.getTime() < examStart.getTime()) return due;
  if (reviewDay === eve) return new Date(examStart.getTime() - 1);
  return parisMidnight(addDays(reviewDay, 1 + slot(daysBetween(reviewDay, eve))));
}
