import { afterEach, beforeEach, describe, expect, test } from "vitest";
import type { ProfileInput } from "../src/server/app.ts";
import { effectiveDueDate, ratingOf } from "../src/server/scheduler.ts";
import { createTestApp, days, minutes, signIn, type TestApp } from "./harness.ts";

const ADMIN = "admin@example.test";
const REVIEWER = "prof@example.test";
const KEY = "maths-2019";

let t: TestApp;
let admin: string;
let reviewer: string;
let student: string;

/** A small made-up programme, without prerequisites: nothing is locked. */
const programme = {
  key: KEY,
  subject: "maths-specialite",
  track: "generale",
  level: "terminale",
  title: "Programme de 2019",
  boReference: "BO spécial n° 8 du 25 juillet 2019",
  nor: "MENE1921246A",
  sourceUrl: "https://example.test/2019.pdf",
  firstSchoolYear: 2019,
  lastSchoolYear: null,
  nodes: [
    {
      code: "AN",
      type: "theme",
      wording: "Analyse",
      children: [
        {
          code: "AN.1",
          type: "chapter",
          wording: "Suites",
          children: [
            { code: "AN.1.C1", type: "notion", wording: "Limite infinie d’une suite." },
            { code: "AN.1.C2", type: "notion", wording: "Suite convergente." },
          ],
        },
        {
          code: "AN.2",
          type: "chapter",
          wording: "Limites des fonctions",
          children: [{ code: "AN.2.C1", type: "notion", wording: "Limite en l’infini." }],
        },
      ],
    },
  ],
};

async function publish(document: Record<string, unknown>): Promise<string> {
  const loaded = await t.app.loadProgramme(admin, document);
  if (!loaded.ok) throw new Error(`Load failed: ${JSON.stringify(loaded)}`);
  const signed = await t.app.signOffProgramme(reviewer, loaded.id);
  if (!signed.ok) throw new Error(`Sign-off failed: ${signed.reason}`);
  return loaded.id;
}

const profile = (changes: Partial<ProfileInput> = {}): ProfileInput => ({
  displayName: "Léa",
  birthYear: 2009,
  birthMonth: 6,
  sessionYear: 2027,
  specialities: ["maths", "physique-chimie"],
  options: [],
  consent: true,
  ...changes,
});

async function newStudent(
  email: string,
  changes: Partial<ProfileInput> = {},
): Promise<string> {
  const session = await signIn(t, email);
  const result = await t.app.completeProfile(session, profile(changes));
  if (!result.ok) throw new Error(`Profile refused: ${result.reason}`);
  return session;
}

/** A text question whose right answer is "oui", tagged to the given nodes. */
const question = (ref: string, nodes: string[]) => ({
  ref,
  nodes,
  type: "short-answer",
  source: "Rédaction de l’association",
  licence: "CC BY 4.0",
  attribution: "Association Terminale, 2027",
  pool: "open",
  body: {
    prompt: `Question ${ref} ?`,
    answer: "Oui.",
    accept: { kind: "text", answers: ["oui"] },
  },
});

/** Imports and approves questions; returns their ids by ref. */
async function approved(
  items: ReturnType<typeof question>[],
): Promise<Record<string, string>> {
  const result = await t.app.importItems(admin, { programme: KEY, items });
  if (!result.ok) throw new Error(`Import failed: ${JSON.stringify(result)}`);
  const list = await t.app.listItems(reviewer, { programmeId: result.programmeId });
  if (!list.ok) throw new Error(`List failed: ${list.reason}`);
  const ids: Record<string, string> = {};
  for (const item of list.items) {
    if (item.latest.status === "pending") {
      const review = await t.app.reviewItem(reviewer, item.id, {
        action: "approve",
        version: item.latest.version,
      });
      if (!review.ok) throw new Error(`Approval failed: ${JSON.stringify(review)}`);
    }
    ids[item.ref] = item.id;
  }
  return ids;
}

/**
 * The student answers one question, rightly or wrongly, with the stated
 * confidence (3, "assez sûr", unless said otherwise). The clock does not move.
 */
async function answer(
  itemId: string,
  correct: boolean,
  options: { confidence?: number; session?: string } = {},
) {
  const session = options.session ?? student;
  const started = await t.app.startAttempt(session, itemId);
  if (!started.ok) throw new Error(`Start refused: ${started.reason}`);
  await t.app.stateConfidence(session, started.attemptId, options.confidence ?? 3);
  const graded = await t.app.submitAnswer(session, started.attemptId, {
    text: correct ? "oui" : "non",
  });
  if (!graded.ok) throw new Error(`Answer refused: ${graded.reason}`);
}

/** The student's schedule, by item id. */
async function schedule(session = student) {
  const result = await t.app.mySchedule(session);
  if (!result.ok) throw new Error(`No schedule: ${result.reason}`);
  return new Map(result.items.map((item) => [item.itemId, item]));
}

let items: Record<string, string>;
/** The fake clock's reading: it starts on 18 January 2027, 9 h in Paris. */
let now: number;
const advance = (ms: number) => {
  t.advance(ms);
  now += ms;
};

beforeEach(async () => {
  t = await createTestApp({ firstAdminEmail: ADMIN });
  now = Date.parse("2027-01-18T08:00:00Z");
  admin = await signIn(t, ADMIN);
  reviewer = await signIn(t, REVIEWER);
  await t.app.setRole(admin, REVIEWER, "reviewer");
  await publish(programme);
  items = await approved([
    question("q1", ["AN.1.C1"]),
    question("q2", ["AN.1.C1"]),
    question("q3", ["AN.1.C2"]),
    question("q4", ["AN.2.C1"]),
  ]);
  student = await newStudent("lea@example.test");
});
afterEach(async () => {
  await t.close();
});

describe("scheduling an answered item", () => {
  test("nothing is scheduled before any answer", async () => {
    expect(await t.app.mySchedule(student)).toEqual({ ok: true, items: [] });
  });

  test("a first correct answer gives the item a due date ahead, a stability, and a difficulty", async () => {
    await answer(items.q1!, true);

    const scheduled = await schedule();

    expect([...scheduled.keys()]).toEqual([items.q1]);
    const entry = scheduled.get(items.q1!)!;
    // At least a day ahead: the scheduler counts in days.
    expect(entry.dueAt.getTime()).toBeGreaterThanOrEqual(now + days(1));
    expect(entry.stability).toBeGreaterThan(0);
    // FSRS keeps difficulty between 1 and 10.
    expect(entry.difficulty).toBeGreaterThanOrEqual(1);
    expect(entry.difficulty).toBeLessThanOrEqual(10);
    expect(entry).toMatchObject({ reps: 1, lapses: 0 });
  });

  test("a surer correct answer is never proposed sooner, and a certain one comes after an error", async () => {
    await answer(items.q1!, false, { confidence: 4 });
    await answer(items.q2!, true, { confidence: 1 });
    await answer(items.q3!, true, { confidence: 3 });
    await answer(items.q4!, true, { confidence: 4 });

    const scheduled = await schedule();
    const proposed = (ref: string) => scheduled.get(items[ref]!)!.proposedDueAt.getTime();

    // What the scheduler promises: never sooner for a better rating, and
    // "easy" strictly later than "again".
    expect(proposed("q1")).toBeLessThanOrEqual(proposed("q2"));
    expect(proposed("q2")).toBeLessThanOrEqual(proposed("q3"));
    expect(proposed("q3")).toBeLessThanOrEqual(proposed("q4"));
    expect(proposed("q1")).toBeLessThan(proposed("q4"));
    // Listed the soonest due first: the error, due tomorrow at 0 h.
    expect([...scheduled.keys()][0]).toBe(items.q1);
    const dates = [...scheduled.values()].map((entry) => entry.dueAt.getTime());
    expect(dates).toEqual([...dates].sort((a, b) => a - b));
  });

  test("a wrong answer brings the due date in, counts a lapse, and lowers stability", async () => {
    await answer(items.q1!, true, { confidence: 4 });
    const before = (await schedule()).get(items.q1!)!;

    advance(days(1));
    await answer(items.q1!, false);

    const after = (await schedule()).get(items.q1!)!;
    expect(after.dueAt.getTime()).toBeLessThan(before.dueAt.getTime());
    expect(after.stability).toBeLessThan(before.stability);
    expect(after.difficulty).toBeGreaterThan(before.difficulty);
    expect(after).toMatchObject({ reps: 2, lapses: 1 });
  });

  test("a correct answer pushes the due date out, and each review at its date lengthens the interval", async () => {
    let last = now;
    let interval = 0;
    let previous = { dueAt: new Date(now), stability: 0 };
    for (let review = 1; review <= 4; review += 1) {
      await answer(items.q1!, true);
      const entry = (await schedule()).get(items.q1!)!;
      // Further out than it was, and by more than the last time.
      expect(entry.dueAt.getTime()).toBeGreaterThan(previous.dueAt.getTime());
      expect(entry.dueAt.getTime() - last).toBeGreaterThan(interval);
      expect(entry.stability).toBeGreaterThan(previous.stability);
      expect(entry).toMatchObject({ reps: review, lapses: 0 });
      interval = entry.dueAt.getTime() - last;
      previous = entry;
      // The student comes back on the due date. Sessions last 30 days.
      advance(entry.dueAt.getTime() - now);
      last = now;
      student = await signIn(t, "lea@example.test");
    }
  });

  test("a lapse shortens the interval that had grown", async () => {
    await answer(items.q1!, true);
    let entry = (await schedule()).get(items.q1!)!;
    advance(entry.dueAt.getTime() - now);
    await answer(items.q1!, true);
    entry = (await schedule()).get(items.q1!)!;
    const grown = entry.dueAt.getTime() - now;
    advance(grown);
    student = await signIn(t, "lea@example.test");

    await answer(items.q1!, false);

    entry = (await schedule()).get(items.q1!)!;
    expect(entry.dueAt.getTime() - now).toBeLessThan(grown);
    expect(entry.lapses).toBe(1);
  });

  test("every graded answer reschedules, a second one the same day included", async () => {
    await answer(items.q1!, false);
    const first = (await schedule()).get(items.q1!)!;

    advance(minutes(5));
    await answer(items.q1!, true, { confidence: 4 });

    const second = (await schedule()).get(items.q1!)!;
    expect(second.reps).toBe(2);
    expect(second.dueAt.getTime()).toBeGreaterThan(first.dueAt.getTime());
  });

  test("each student has their own schedule", async () => {
    const other = await newStudent("tom@example.test");
    await answer(items.q1!, true);

    expect((await schedule(other)).size).toBe(0);
    expect((await schedule()).size).toBe(1);
  });

  test("only an active student reads a schedule", async () => {
    expect(await t.app.mySchedule(undefined)).toEqual({ ok: false, reason: "not-signed-in" });
    expect(await t.app.mySchedule(await signIn(t, "nouveau@example.test"))).toEqual({
      ok: false,
      reason: "not-active",
    });
    expect(await t.app.mySchedule(reviewer)).toEqual({ ok: false, reason: "not-active" });
  });
});

describe("listing what is due", () => {
  const exam = {
    sessionYear: 2027,
    subject: "maths-specialite",
    coefficient: 16,
    // A "certain" answer on 18 January is proposed for the 20th, 9 h, or
    // later: on the exam day or after it. Two days before the exam, the one
    // day left is the eve: 19 January at 0 h in Paris, 2027-01-18T23:00Z.
    writtenExamDate: "2027-01-20",
    durationMinutes: 240,
    format: "Épreuve écrite",
    calculatorRule: "Selon le sujet",
  };
  const EVE = Date.parse("2027-01-18T23:00:00Z");

  async function due(session = student) {
    const result = await t.app.dueItems(session);
    if (!result.ok) throw new Error(`No due items: ${result.reason}`);
    return result.items;
  }

  test("an item becomes due when the clock reaches its date, and stops once answered", async () => {
    await t.app.saveExamSpecs(admin, { specs: [exam] });
    const programmeId = (await t.app.listProgrammes(reviewer) as { programmes: { id: string }[] })
      .programmes[0]!.id;
    expect(await due()).toEqual([]);

    await answer(items.q1!, true, { confidence: 4 });
    expect(await due()).toEqual([]);

    // One second before the date.
    advance(EVE - 1000 - now);
    expect(await due()).toEqual([]);

    advance(1000);
    expect(await due()).toEqual([
      {
        itemId: items.q1,
        type: "short-answer",
        programmeId,
        nodes: ["AN.1.C1"],
        dueAt: new Date(EVE),
        overdueDays: 0,
      },
    ]);

    // Answered at 0 h on the eve of the exam: due at its last instant.
    await answer(items.q1!, true, { confidence: 4 });
    expect(await due()).toEqual([]);
  });

  test("due items come oldest first, each with the days it is overdue", async () => {
    // Exam on 21 January, with a final window of one day, the 20th: a
    // "certain" answer of the 18th is due on the 20th at 0 h in Paris.
    await t.app.saveExamSpecs(admin, { specs: [{ ...exam, writtenExamDate: "2027-01-21" }] });
    await t.app.setReviewSettings(admin, { finalWindowDays: 1 });
    await answer(items.q4!, true, { confidence: 4 });
    // An error is due the next day, the 19th, at 0 h.
    await answer(items.q1!, false);

    // 19 January, 9 h in Paris: the error alone.
    advance(days(1));
    expect((await due()).map((item) => [item.itemId, item.overdueDays])).toEqual([
      [items.q1, 0],
    ]);

    // 20 January, 9 h: both, the error a day late.
    advance(days(1));
    expect((await due()).map((item) => [item.itemId, item.nodes, item.overdueDays])).toEqual([
      [items.q1, ["AN.1.C1"], 1],
      [items.q4, ["AN.2.C1"], 0],
    ]);

    // 22 January, 9 h: three and two calendar days late.
    advance(days(2));
    expect((await due()).map((item) => [item.itemId, item.overdueDays])).toEqual([
      [items.q1, 3],
      [items.q4, 2],
    ]);
  });

  test("a withdrawn item is not due, and is due again once reinstated", async () => {
    await answer(items.q1!, false);
    await answer(items.q2!, false);
    advance(days(3));
    expect((await due()).map((item) => item.itemId).sort()).toEqual(
      [items.q1, items.q2].sort(),
    );

    await t.app.withdrawItem(reviewer, items.q1!, "Signalé.");
    expect((await due()).map((item) => item.itemId)).toEqual([items.q2]);

    await t.app.reinstateItem(reviewer, items.q1!);
    expect(await due()).toHaveLength(2);
  });

  test("an item of a programme the student no longer follows is not due", async () => {
    await answer(items.q1!, false);
    advance(days(3));
    expect(await due()).toHaveLength(1);

    const changed = await t.app.changeStudyChoices(student, {
      specialities: ["ses", "physique-chimie"],
      options: [],
    });
    expect(changed).toEqual({ ok: true });
    expect(await due()).toEqual([]);
  });

  test("a student sees only their own due items", async () => {
    const other = await newStudent("tom@example.test");
    await answer(items.q1!, false);
    advance(days(3));

    expect(await due()).toHaveLength(1);
    expect(await due(other)).toEqual([]);
  });

  test("only an active student lists due items", async () => {
    expect(await t.app.dueItems(undefined)).toEqual({ ok: false, reason: "not-signed-in" });
    expect(await t.app.dueItems("not-a-session")).toEqual({
      ok: false,
      reason: "not-signed-in",
    });
    expect(await t.app.dueItems(await signIn(t, "nouveau@example.test"))).toEqual({
      ok: false,
      reason: "not-active",
    });
    const locked = await signIn(t, "petit@example.test");
    expect(
      await t.app.completeProfile(
        locked,
        profile({ birthYear: 2013, parentEmail: "parent@example.test" }),
      ),
    ).toEqual({ ok: true, status: "awaiting-parent" });
    expect(await t.app.dueItems(locked)).toEqual({ ok: false, reason: "not-active" });
    expect(await t.app.dueItems(reviewer)).toEqual({ ok: false, reason: "not-active" });
    expect(await t.app.dueItems(admin)).toEqual({ ok: false, reason: "not-active" });
  });
});

describe("the due state on the map", () => {
  async function states(session = student) {
    const result = await t.app.progress(session);
    if (!result.ok) throw new Error(`No progress: ${result.reason}`);
    const { nodes } = result.subjects[0]!;
    return Object.fromEntries(
      Object.entries(nodes).map(([code, node]) => [code, node.state]),
    );
  }

  test("a node is due while it, or a node beneath it, has a review due", async () => {
    await answer(items.q1!, true);
    expect(await states()).toMatchObject({ "AN.1.C1": "shaky", "AN.1": "shaky", AN: "shaky" });

    const entry = (await schedule()).get(items.q1!)!;
    advance(entry.dueAt.getTime() - now);

    expect(await states()).toEqual({
      AN: "due",
      "AN.1": "due",
      "AN.1.C1": "due",
      "AN.1.C2": "untouched",
      "AN.2": "untouched",
      "AN.2.C1": "untouched",
    });

    // Reviewed: no longer due.
    await answer(items.q1!, true);
    expect(await states()).toMatchObject({ "AN.1.C1": "shaky", "AN.1": "shaky", AN: "shaky" });
  });

  test("due shows before solid, and a withdrawn item makes nothing due", async () => {
    const extra = await approved([question("q5", ["AN.1.C2"])]);
    // Four correct answers on four questions: 4.439/5.439 = 0.816, solid.
    for (const id of [items.q1!, items.q2!, items.q3!, extra.q5!]) await answer(id, true);
    expect(await states()).toMatchObject({ "AN.1": "solid" });

    // With the exam on 20 January, every review of the 18th is due before
    // the exam day. On the 20th, at 9 h, all four are.
    await t.app.saveExamSpecs(admin, {
      specs: [
        {
          sessionYear: 2027,
          subject: "maths-specialite",
          coefficient: 16,
          writtenExamDate: "2027-01-20",
          durationMinutes: 240,
          format: "Épreuve écrite",
          calculatorRule: "Selon le sujet",
        },
      ],
    });
    advance(days(2));
    expect(await states()).toMatchObject({ "AN.1": "due", "AN.1.C1": "due", "AN.1.C2": "due" });
    const progress = await t.app.progress(student);
    expect(progress.ok && progress.reviewsDue).toBe(4);

    for (const id of [items.q1!, items.q2!, items.q3!, extra.q5!]) {
      expect(await t.app.withdrawItem(reviewer, id, "Signalé.")).toEqual({ ok: true });
    }
    expect(await states()).toMatchObject({ "AN.1": "solid" });
    const after = await t.app.progress(student);
    expect(after.ok && after.reviewsDue).toBe(0);
  });
});

describe("practising a node serves what is due first", () => {
  const next = async (code: string) => {
    const started = await t.app.startNextAttempt(student, code);
    if (!started.ok) return started.reason;
    await t.app.stateConfidence(student, started.attemptId, 4);
    await t.app.submitAnswer(student, started.attemptId, { text: "oui" });
    return started.item.id;
  };

  test("due items come before unanswered ones, the oldest due first, then the usual order", async () => {
    // Exam on 21 January, final window of one day: "certain" answers of the
    // 18th are due on the 20th at 0 h in Paris, an error on the 19th.
    await t.app.saveExamSpecs(admin, {
      specs: [
        {
          sessionYear: 2027,
          subject: "maths-specialite",
          coefficient: 16,
          writtenExamDate: "2027-01-21",
          durationMinutes: 240,
          format: "Épreuve écrite",
          calculatorRule: "Selon le sujet",
        },
      ],
    });
    await t.app.setReviewSettings(admin, { finalWindowDays: 1 });
    await answer(items.q3!, false);
    await answer(items.q2!, true, { confidence: 4 });
    // Nothing is due yet: the one question not answered today, by ref.
    expect(await next("AN.1")).toBe(items.q1);
    expect(await next("AN.1")).toBe("all-answered-today");

    // 21 January: all three are due, q3 since the 19th.
    advance(days(3));
    const due = await t.app.dueItems(student);
    const order = due.ok ? due.items.map((item) => item.itemId) : [];
    expect(order).toHaveLength(3);
    // By ref alone q1 would come first.
    expect(order[0]).toBe(items.q3);
    for (const id of order) expect(await next("AN.1")).toBe(id);
    expect(await next("AN.1")).toBe("all-answered-today");
  });

  test("a due item of another node is not served on this one", async () => {
    await answer(items.q4!, false);
    advance(days(5));

    // AN.1 has nothing due: its first question by ref.
    expect(await next("AN.1")).toBe(items.q1);
    // On the theme, the due question of AN.2 comes first.
    expect(await next("AN")).toBe(items.q4);
  });
});

// Nothing records a hint or a revealed solution yet, so the mapping from an
// answer to a rating is checked on its own function, like the weights of the
// mastery formula.
describe("the rating of an answer", () => {
  const plain = { hintLevel: 0, assisted: false, solutionRevealed: false };

  test.each([
    // An error is forgotten, whatever the confidence or the help.
    [{ ...plain, correct: false, confidence: 1 }, "again"],
    [{ ...plain, correct: false, confidence: 4 }, "again"],
    [{ ...plain, correct: false, confidence: 3, hintLevel: 2 }, "again"],
    [{ ...plain, correct: false, confidence: 4, solutionRevealed: true }, "again"],
    // Correct without help: the confidence decides.
    [{ ...plain, correct: true, confidence: 1 }, "hard"],
    [{ ...plain, correct: true, confidence: 2 }, "hard"],
    [{ ...plain, correct: true, confidence: 3 }, "good"],
    [{ ...plain, correct: true, confidence: 4 }, "easy"],
    // Correct with help: hard, however sure the student was.
    [{ ...plain, correct: true, confidence: 4, hintLevel: 1 }, "hard"],
    [{ ...plain, correct: true, confidence: 4, assisted: true }, "hard"],
    [{ ...plain, correct: true, confidence: 4, solutionRevealed: true }, "hard"],
    [{ ...plain, correct: true, confidence: 3, hintLevel: 3, assisted: true }, "hard"],
    // No confidence asked, as for a worked-example chain: good without
    // help, hard once a solution was shown.
    [{ ...plain, correct: true, confidence: null }, "good"],
    [{ ...plain, correct: true, confidence: null, solutionRevealed: true, assisted: true }, "hard"],
  ] as const)("%j is rated %s", (graded, rating) => {
    expect(ratingOf(graded)).toBe(rating);
  });
});

// The effective due date is a rule of dates: it is checked here on its own
// function for every branch and boundary, and further down through real
// answers.
//
// Exam on 16 June 2027, final window of 21 days: the window starts on
// 26 May. Paris is two hours ahead of UTC then, so 26 May starts at
// 2027-05-25T22:00Z, the eve of the exam (15 June) at 2027-06-14T22:00Z, and
// the exam day at 2027-06-15T22:00Z.
describe("the effective due date", () => {
  const at = (iso: string) => new Date(iso);
  const base = {
    lastRating: "good" as const,
    examDay: "2027-06-16",
    finalWindowDays: 21,
    accountId: "0a0a0a0a-0000-4000-8000-000000000001",
    itemId: "0b0b0b0b-0000-4000-8000-000000000001",
  };
  const JULY = at("2027-07-01T08:00:00Z");
  const parisDayOf = (date: Date) =>
    new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Paris" }).format(date);
  const item = (n: number) => `0b0b0b0b-0000-4000-8000-${String(n).padStart(12, "0")}`;

  test("without an exam date the proposal stands", () => {
    expect(
      effectiveDueDate({ ...base, examDay: null, proposed: JULY, reviewedAt: at("2027-05-01T08:00:00Z") }),
    ).toEqual(JULY);
  });

  test("a due date before the window is left alone", () => {
    const proposed = at("2027-05-20T08:00:00Z");
    expect(
      effectiveDueDate({ ...base, proposed, reviewedAt: at("2027-05-01T08:00:00Z") }),
    ).toEqual(proposed);
  });

  test("reviewed before the window, a due date past its start is brought to a day of the window, at midnight in Paris", () => {
    const due = effectiveDueDate({ ...base, proposed: JULY, reviewedAt: at("2027-05-01T08:00:00Z") });

    // From 26 May to 14 June: the start plus 0 to 19 days.
    expect(parisDayOf(due) >= "2027-05-26").toBe(true);
    expect(parisDayOf(due) <= "2027-06-14").toBe(true);
    // Midnight in Paris is 22 h UTC in May and June.
    expect(due.toISOString()).toMatch(/T22:00:00\.000Z$/);
  });

  test("capped items spread over the window, and an item always lands on the same day", () => {
    const dayFor = (n: number) =>
      parisDayOf(
        effectiveDueDate({
          ...base,
          itemId: item(n),
          proposed: JULY,
          reviewedAt: at("2027-05-01T08:00:00Z"),
        }),
      );
    const daysUsed = new Set<string>();
    for (let n = 0; n < 60; n += 1) {
      daysUsed.add(dayFor(n));
      expect(dayFor(n)).toBe(dayFor(n));
      expect(dayFor(n) >= "2027-05-26" && dayFor(n) <= "2027-06-14").toBe(true);
    }
    // Twenty days to land on: sixty items do not all pile on a few.
    expect(daysUsed.size).toBeGreaterThan(5);
    // Another student's same item need not share the day, but stays inside.
    const other = effectiveDueDate({
      ...base,
      accountId: "0a0a0a0a-0000-4000-8000-000000000002",
      proposed: JULY,
      reviewedAt: at("2027-05-01T08:00:00Z"),
    });
    expect(parisDayOf(other) >= "2027-05-26" && parisDayOf(other) <= "2027-06-14").toBe(true);
  });

  test("with a window of one or two days there is one day to land on: its start", () => {
    const reviewedAt = at("2027-05-01T08:00:00Z");
    // One day: the window is 15 June.
    expect(
      effectiveDueDate({ ...base, finalWindowDays: 1, proposed: JULY, reviewedAt }).toISOString(),
    ).toBe("2027-06-14T22:00:00.000Z");
    // Two days: 14 and 15 June; the offset is under 2 - 1.
    expect(
      effectiveDueDate({ ...base, finalWindowDays: 2, proposed: JULY, reviewedAt }).toISOString(),
    ).toBe("2027-06-13T22:00:00.000Z");
  });

  test("the cap never postpones a review", () => {
    // 26 May, 1 h in Paris: already in the window.
    const proposed = at("2027-05-25T23:00:00Z");
    const due = effectiveDueDate({ ...base, proposed, reviewedAt: at("2027-05-01T08:00:00Z") });
    expect(due.getTime()).toBeLessThanOrEqual(proposed.getTime());
    expect(parisDayOf(due)).toBe("2027-05-26");
  });

  test("the window starts at midnight in Paris: a minute before is outside, midnight is inside", () => {
    // 25 May, 23 h 59 in Paris: before the window, spread over it up to
    // 14 June.
    for (let n = 0; n < 40; n += 1) {
      const outside = effectiveDueDate({
        ...base,
        itemId: item(n),
        proposed: JULY,
        reviewedAt: at("2027-05-25T21:59:00Z"),
      });
      expect(parisDayOf(outside) <= "2027-06-14").toBe(true);
    }
    // 26 May, 0 h: inside. Spread from the next day to the eve, 15 June.
    const inside = Array.from({ length: 40 }, (_, n) =>
      parisDayOf(
        effectiveDueDate({
          ...base,
          itemId: item(n),
          proposed: JULY,
          reviewedAt: at("2027-05-25T22:00:00Z"),
        }),
      ),
    );
    expect(inside.every((day) => day >= "2027-05-27" && day <= "2027-06-15")).toBe(true);
    expect(new Set(inside).size).toBeGreaterThan(5);
  });

  test("reviewed inside the window, a due date before the exam day is left alone", () => {
    for (const iso of ["2027-06-05T08:00:00Z", "2027-06-15T21:59:59Z"]) {
      expect(
        effectiveDueDate({ ...base, proposed: at(iso), reviewedAt: at("2027-06-01T08:00:00Z") }),
      ).toEqual(at(iso));
    }
  });

  test("reviewed two days before the exam, a due date past it goes to the eve: the one day left", () => {
    // Reviewed on 14 June. From the next day to the eve there is only 15 June.
    for (let n = 0; n < 10; n += 1) {
      expect(
        effectiveDueDate({
          ...base,
          itemId: item(n),
          proposed: JULY,
          reviewedAt: at("2027-06-14T08:00:00Z"),
        }).toISOString(),
      ).toBe("2027-06-14T22:00:00.000Z");
    }
  });

  test("reviewed earlier in the window, due dates past the exam spread from the next day to the eve", () => {
    // Reviewed on 10 June, 10 h in Paris: 11, 12, 13, 14, or 15 June, at 0 h
    // in Paris, which is 22 h UTC on the day before.
    const landed = new Set<string>();
    for (let n = 0; n < 60; n += 1) {
      const input = {
        ...base,
        itemId: item(n),
        proposed: JULY,
        reviewedAt: at("2027-06-10T08:00:00Z"),
      };
      const due = effectiveDueDate(input);
      expect(due.toISOString()).toMatch(/^2027-06-1[01234]T22:00:00\.000Z$/);
      // The same item always lands on the same day.
      expect(effectiveDueDate(input)).toEqual(due);
      landed.add(due.toISOString());
    }
    // Five days to land on: sixty items use more than one.
    expect(landed.size).toBeGreaterThan(1);
  });

  test("reviewed on the eve itself, the due date is the last instant before the exam day", () => {
    // Any day of the eve has started: the item would be due again at once.
    for (const reviewedAt of ["2027-06-14T22:00:00Z", "2027-06-15T08:00:00Z"]) {
      expect(
        effectiveDueDate({
          ...base,
          proposed: at("2027-06-16T08:00:00Z"),
          reviewedAt: at(reviewedAt),
        }).toISOString(),
      ).toBe("2027-06-15T21:59:59.999Z");
    }
  });

  test("on the exam day and after it, nothing is capped", () => {
    // 16 June, 0 h in Paris.
    for (const reviewedAt of ["2027-06-15T22:00:00Z", "2027-06-16T12:00:00Z", "2027-09-01T08:00:00Z"]) {
      const proposed = new Date(Date.parse(reviewedAt) + days(4));
      expect(effectiveDueDate({ ...base, proposed, reviewedAt: at(reviewedAt) })).toEqual(proposed);
    }
  });

  test("in winter Paris is one hour ahead: two days before an exam on 21 January, the eve starts at 23 h UTC", () => {
    expect(
      effectiveDueDate({
        ...base,
        examDay: "2027-01-21",
        proposed: at("2027-01-26T08:00:00Z"),
        reviewedAt: at("2027-01-19T08:00:00Z"),
      }).toISOString(),
    ).toBe("2027-01-19T23:00:00.000Z");
  });

  describe("after a wrong answer", () => {
    const wrong = { ...base, examDay: null, lastRating: "again" as const };

    test("the item is due by the start of the next day in Paris, whatever was proposed", () => {
      // Wrong on 18 January at 9 h in Paris; proposed a day later, at 9 h.
      // Due at 0 h on the 19th: 23 h UTC on the 18th.
      expect(
        effectiveDueDate({
          ...wrong,
          proposed: at("2027-01-19T08:00:00Z"),
          reviewedAt: at("2027-01-18T08:00:00Z"),
        }).toISOString(),
      ).toBe("2027-01-18T23:00:00.000Z");
      // Proposed months later: the same.
      expect(
        effectiveDueDate({ ...wrong, proposed: JULY, reviewedAt: at("2027-01-18T08:00:00Z") }).toISOString(),
      ).toBe("2027-01-18T23:00:00.000Z");
    });

    test("wrong at 23 h in Paris, due an hour later, at midnight", () => {
      expect(
        effectiveDueDate({
          ...wrong,
          proposed: at("2027-01-19T22:00:00Z"),
          reviewedAt: at("2027-01-18T22:00:00Z"),
        }).toISOString(),
      ).toBe("2027-01-18T23:00:00.000Z");
      // In June midnight is 22 h UTC: wrong at 23 h on the 10th, 21 h UTC.
      expect(
        effectiveDueDate({
          ...wrong,
          proposed: at("2027-06-11T21:00:00Z"),
          reviewedAt: at("2027-06-10T21:00:00Z"),
        }).toISOString(),
      ).toBe("2027-06-10T22:00:00.000Z");
    });

    test("a proposal earlier than the next midnight stands, and the other ratings are not brought in", () => {
      const proposed = at("2027-01-18T12:00:00Z");
      expect(
        effectiveDueDate({ ...wrong, proposed, reviewedAt: at("2027-01-18T08:00:00Z") }),
      ).toEqual(proposed);
      for (const lastRating of ["hard", "good", "easy"] as const) {
        expect(
          effectiveDueDate({
            ...wrong,
            lastRating,
            proposed: JULY,
            reviewedAt: at("2027-01-18T08:00:00Z"),
          }),
        ).toEqual(JULY);
      }
    });

    test("wrong on the eve of the exam: still the last instant before the exam day", () => {
      // The next midnight is the exam day itself, which no due date reaches.
      expect(
        effectiveDueDate({
          ...wrong,
          examDay: "2027-06-16",
          proposed: at("2027-06-16T08:00:00Z"),
          reviewedAt: at("2027-06-15T08:00:00Z"),
        }).toISOString(),
      ).toBe("2027-06-15T21:59:59.999Z");
    });
  });
});

// Through real answers. The clock reads 18 January 2027, 9 h in Paris, where
// midnight is 23 h UTC. The scheduler counts in whole days and puts "certain"
// strictly later than an error, which is at least a day ahead: a first
// "certain" answer is proposed for 20 January, 9 h, or later. Nothing more is
// assumed of the library; where a test needs more, it reads the proposal.
describe("the effective due date on real answers", () => {
  /** A made-up exam spec: the figures are not official. */
  const examOn = (writtenExamDate: string, subject = "maths-specialite") => ({
    sessionYear: Number(writtenExamDate.slice(0, 4)),
    subject,
    coefficient: 16,
    writtenExamDate,
    durationMinutes: 240,
    format: "Épreuve écrite",
    calculatorRule: "Selon le sujet",
  });

  async function saveSpec(spec: Record<string, unknown>) {
    const saved = await t.app.saveExamSpecs(admin, { specs: [spec] });
    if (!saved.ok) throw new Error(`Spec refused: ${JSON.stringify(saved)}`);
  }

  const entryOf = async (ref: string) => (await schedule()).get(items[ref]!)!;
  const dueOf = async (ref: string) => (await entryOf(ref)).dueAt.toISOString();

  test("without an exam the student is held to what the scheduler proposed", async () => {
    await answer(items.q1!, true, { confidence: 4 });

    const entry = await entryOf("q1");
    expect(entry.dueAt).toEqual(entry.proposedDueAt);
    // 20 January, 9 h in Paris, at the earliest.
    expect(entry.proposedDueAt.getTime()).toBeGreaterThanOrEqual(now + days(2));
  });

  test("an exam spec loaded after the answer brings its due date into the final window", async () => {
    await answer(items.q1!, true, { confidence: 4 });
    const { proposedDueAt } = await entryOf("q1");

    // Exam on 20 January: the review of the 18th is inside the final window,
    // two days before the exam. The proposal falls on the exam day or after
    // it, and the one day left is the eve: 19 January, 0 h in Paris.
    await saveSpec(examOn("2027-01-20"));

    expect(await dueOf("q1")).toBe("2027-01-18T23:00:00.000Z");
    // What the scheduler proposed is kept as it was.
    expect((await entryOf("q1")).proposedDueAt).toEqual(proposedDueAt);
  });

  test("when the exam date moves, the due date follows", async () => {
    await answer(items.q1!, true, { confidence: 4 });
    await saveSpec(examOn("2027-01-20"));
    expect(await dueOf("q1")).toBe("2027-01-18T23:00:00.000Z");

    // Moved to the 19th: the review was on the eve. The last instant before
    // the exam day.
    await saveSpec(examOn("2027-01-19"));
    expect(await dueOf("q1")).toBe("2027-01-18T22:59:59.999Z");

    // Moved to the 18th, the day of the review: nothing is capped any more.
    await saveSpec(examOn("2027-01-18"));
    const entry = await entryOf("q1");
    expect(entry.dueAt).toEqual(entry.proposedDueAt);
  });

  test("when the final window changes, the due date follows", async () => {
    await answer(items.q1!, true, { confidence: 4 });
    await saveSpec(examOn("2027-01-21"));
    expect(await t.app.reviewSettings(reviewer)).toEqual({ ok: true, finalWindowDays: 21 });

    // A window of one day is the eve, 20 January: the review comes before
    // it, and the proposal, 20 January at 9 h or later, is past its start.
    expect(await t.app.setReviewSettings(admin, { finalWindowDays: 1 })).toEqual({ ok: true });
    expect(await dueOf("q1")).toBe("2027-01-19T23:00:00.000Z");

    // Two days, 19 and 20 January: the one day to land on is the first.
    expect(await t.app.setReviewSettings(admin, { finalWindowDays: 2 })).toEqual({ ok: true });
    expect(await t.app.reviewSettings(reviewer)).toEqual({ ok: true, finalWindowDays: 2 });
    expect(await dueOf("q1")).toBe("2027-01-18T23:00:00.000Z");
  });

  test("the exam is the one of the student's session and of the item's subject", async () => {
    await answer(items.q1!, true, { confidence: 4 });
    await saveSpec(examOn("2027-01-20", "physique-chimie-specialite"));
    await saveSpec(examOn("2028-01-20"));

    let entry = await entryOf("q1");
    expect(entry.dueAt).toEqual(entry.proposedDueAt);

    // Tom sits the bac in 2028: the exam of 20 January 2028 is his. Reviewed
    // long before its final window, his item is due by the eve at the latest.
    const tom = await newStudent("tom@example.test", { sessionYear: 2028 });
    await answer(items.q1!, true, { confidence: 4, session: tom });
    entry = (await schedule(tom)).get(items.q1!)!;
    expect(entry.dueAt.getTime()).toBeLessThan(Date.parse("2028-01-18T23:00:00Z"));
    // Léa's is untouched by it.
    entry = await entryOf("q1");
    expect(entry.dueAt).toEqual(entry.proposedDueAt);
  });

  test("no review made before the exam day is due on that day or after it, whatever the answers", async () => {
    await saveSpec(examOn("2027-01-21"));
    // 21 January, 0 h in Paris.
    const examDay = Date.parse("2027-01-20T23:00:00Z");

    await answer(items.q1!, false);
    await answer(items.q2!, true, { confidence: 2 });
    await answer(items.q3!, true, { confidence: 3 });
    await answer(items.q4!, true, { confidence: 4 });
    // The next day, and the day after: the eve of the exam.
    for (let day = 0; day < 2; day += 1) {
      advance(days(1));
      for (const ref of ["q1", "q2", "q3", "q4"]) await answer(items[ref]!, true, { confidence: 4 });
      for (const entry of (await schedule()).values()) {
        expect(entry.dueAt.getTime()).toBeLessThan(examDay);
      }
    }

    const scheduled = await schedule();
    expect(scheduled.size).toBe(4);
    for (const entry of scheduled.values()) {
      // Answered on the eve: the last instant before the exam day, not due
      // again at once.
      expect(entry.dueAt.toISOString()).toBe("2027-01-20T22:59:59.999Z");
      expect(entry.reps).toBe(3);
    }
  });

  test("a first wrong answer is due at the start of the next day in Paris", async () => {
    await answer(items.q1!, false);

    // 19 January, 0 h in Paris; the scheduler proposed a day or more.
    expect(await dueOf("q1")).toBe("2027-01-18T23:00:00.000Z");
    expect((await entryOf("q1")).proposedDueAt.getTime()).toBeGreaterThanOrEqual(now + days(1));
  });

  test("wrong at 23 h in Paris, due an hour later", async () => {
    // To 22 h UTC.
    advance(minutes(14 * 60));
    await answer(items.q1!, false);

    expect(await dueOf("q1")).toBe("2027-01-18T23:00:00.000Z");
    const due = await t.app.dueItems(student);
    expect(due.ok && due.items).toHaveLength(0);
    advance(minutes(60));
    const later = await t.app.dueItems(student);
    expect(later.ok && later.items.map((item) => item.itemId)).toEqual([items.q1]);
  });

  test("a wrong answer on a card known for weeks is due the next day all the same", async () => {
    // Right on 18 January, then 5, 10, and 20 days later, at 9 h each time.
    await answer(items.q1!, true, { confidence: 4 });
    for (const gap of [5, 10]) {
      advance(days(gap));
      await answer(items.q1!, true, { confidence: 4 });
    }
    advance(days(20));
    // 22 February, 9 h in Paris. Sessions last 30 days.
    student = await signIn(t, "lea@example.test");

    await answer(items.q1!, false);

    const after = await entryOf("q1");
    expect(after).toMatchObject({ reps: 4, lapses: 1 });
    // 23 February, 0 h in Paris, at the latest; and not already due.
    expect(after.dueAt.getTime()).toBeLessThanOrEqual(Date.parse("2027-02-22T23:00:00Z"));
    expect(after.dueAt.getTime()).toBeGreaterThan(now);
  });

  test("no review is proposed more than a year ahead, however well the item is known", async () => {
    let longest = 0;
    for (let review = 0; review < 10; review += 1) {
      await answer(items.q1!, true, { confidence: review % 2 === 0 ? 4 : 2 });
      const entry = await entryOf("q1");
      const interval = entry.proposedDueAt.getTime() - now;
      expect(interval).toBeLessThanOrEqual(days(365));
      longest = Math.max(longest, interval);
      // The student comes back on the date. Sessions last 30 days.
      advance(interval);
      student = await signIn(t, "lea@example.test");
    }
    // The limit was reached: without it the intervals would have gone on growing.
    expect(longest).toBe(days(365));
  });

  test("only staff read the setting and only an admin changes it", async () => {
    expect(await t.app.reviewSettings(undefined)).toEqual({ ok: false, reason: "not-signed-in" });
    expect(await t.app.reviewSettings(student)).toEqual({ ok: false, reason: "forbidden" });
    const change = { finalWindowDays: 10 };
    expect(await t.app.setReviewSettings(undefined, change)).toEqual({
      ok: false,
      reason: "not-signed-in",
    });
    expect(await t.app.setReviewSettings(student, change)).toEqual({
      ok: false,
      reason: "forbidden",
    });
    expect(await t.app.setReviewSettings(reviewer, change)).toEqual({
      ok: false,
      reason: "forbidden",
    });
    expect(await t.app.reviewSettings(admin)).toEqual({ ok: true, finalWindowDays: 21 });
  });

  test.each([0, -3, 121, 10.5, "10", null, undefined, Number.NaN])(
    "a window of %j days is refused: 1 to 120 whole days",
    async (finalWindowDays) => {
      expect(
        await t.app.setReviewSettings(admin, { finalWindowDays: finalWindowDays as number }),
      ).toEqual({ ok: false, reason: "invalid-window" });
      expect(await t.app.reviewSettings(admin)).toEqual({ ok: true, finalWindowDays: 21 });
    },
  );

  test.each([1, 120])("a window of %d days is accepted", async (finalWindowDays) => {
    expect(await t.app.setReviewSettings(admin, { finalWindowDays })).toEqual({ ok: true });
    expect(await t.app.reviewSettings(admin)).toEqual({ ok: true, finalWindowDays });
  });
});
