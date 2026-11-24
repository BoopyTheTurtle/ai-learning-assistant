import { afterEach, beforeEach, describe, expect, test } from "vitest";
import type { CheckpointView, DashboardWeek, PracticeItem } from "../src/server/app.ts";
import {
  callsPerActive,
  costPerActive,
  dashboardWeeks,
  isSmallCohort,
  meanGain,
  recallFirst,
  returning,
  shareOf,
} from "../src/server/dashboard.ts";
import { days, minutes, signIn } from "./harness.ts";
import { drafts, tutorKit, type TutorKit } from "./tutor-kit.ts";

// The fake clock starts on Monday 18 January 2027 at 09:00 in Paris.

let k: TutorKit;

beforeEach(async () => {
  k = await tutorKit();
});
afterEach(async () => {
  await k.t.close();
});

const credits = {
  source: "Rédaction de l’association",
  licence: "CC BY 4.0",
  attribution: "Association Terminale, 2027",
  pool: "open",
};

const RIGHT = "la bonne réponse";
const WRONG = "une mauvaise réponse";

/** A QCM whose right choice is `RIGHT`, tagged to one notion. */
const qcm = (ref: string, node = "AN.1.C1") => ({
  ref,
  nodes: [node],
  type: "qcm",
  ...credits,
  body: { prompt: `Question ${ref} ?`, choices: [WRONG, RIGHT, "une autre réponse"], correct: 1 },
});

const keyOf = (item: PracticeItem, text: string): string => {
  const { choices } = item.body as { choices: { key: string; text: string }[] };
  return choices.find((choice) => choice.text === text)!.key;
};

/** States a confidence on an open QCM attempt and gives the right answer. */
async function answer(session: string, attemptId: string, item: PracticeItem): Promise<void> {
  const stated = await k.t.app.stateConfidence(session, attemptId, 3);
  if (!stated.ok) throw new Error(`Confidence refused: ${stated.reason}`);
  const graded = await k.t.app.submitAnswer(session, attemptId, { key: keyOf(item, RIGHT) });
  if (!graded.ok) throw new Error(`Answer refused: ${graded.reason}`);
}

/** Answers a QCM in ordinary practice. */
async function study(session: string, itemId: string): Promise<void> {
  const started = await k.t.app.startAttempt(session, itemId);
  if (!started.ok) throw new Error(`Start refused: ${started.reason}`);
  await answer(session, started.attemptId, started.item);
}

/** Takes this week's checkpoint whole: the first `rights` answers are right. */
async function take(session: string, rights: number): Promise<void> {
  const started = await k.t.app.startCheckpoint(session);
  if (!started.ok) throw new Error(`Start refused: ${started.reason}`);
  const read = await k.t.app.checkpoint(session);
  if (!read.ok) throw new Error(`Read refused: ${read.reason}`);
  const checkpoint: CheckpointView = read.checkpoint;
  for (const [index, question] of checkpoint.questions.entries()) {
    const answered = await k.t.app.answerCheckpointItem(session, question.position, {
      key: keyOf(question.item, index < rights ? RIGHT : WRONG),
    });
    if (!answered.ok) throw new Error(`Answer refused: ${answered.reason}`);
  }
}

/** Starts the student's Today session and reads it: the current step is opened. */
async function session(token: string) {
  const started = await k.t.app.startToday(token);
  if (!started.ok) throw new Error(`Session refused: ${started.reason}`);
  const read = await k.t.app.today(token);
  if (!read.ok) throw new Error(`Session not read: ${read.reason}`);
  return read.session;
}

async function dashboard(admin = k.admin) {
  const read = await k.t.app.alphaDashboard(admin);
  if (!read.ok) throw new Error(read.reason);
  return read;
}

const weekOf = (weeks: DashboardWeek[], monday: string): DashboardWeek => {
  const found = weeks.find((entry) => entry.week === monday);
  if (!found) throw new Error(`No week ${monday}`);
  return found;
};

const NOTHING = { part: 0, whole: 0, share: null };

/** A week in which nothing happened, and none before it either. */
const emptyWeek = (week: string): DashboardWeek => ({
  week,
  partial: false,
  activeStudents: 0,
  smallCohort: true,
  aiCalls: 0,
  costMicroEur: 0,
  costPerActiveMicroEur: null,
  callsPerActive: null,
  checkpointGain: { students: 0, meanPoints: null, smallCohort: true },
  recallFirst: NOTHING,
  unattemptedReveals: NOTHING,
  flaggedItems: NOTHING,
  returning: { ...NOTHING, smallCohort: true },
});

describe("the formulas", () => {
  test("a share is the part over the whole, and no figure at all when the whole is zero", () => {
    expect(shareOf(1, 4)).toEqual({ part: 1, whole: 4, share: 0.25 });
    expect(shareOf(0, 3)).toEqual({ part: 0, whole: 3, share: 0 });
    expect(shareOf(3, 3)).toEqual({ part: 3, whole: 3, share: 1 });
    expect(shareOf(0, 0)).toEqual({ part: 0, whole: 0, share: null });
  });

  test("the cost per active student is in whole millionths of a euro, and null without any student", () => {
    expect(costPerActive(3000, 3)).toBe(1000);
    // 100 / 3 = 33.3; 200 / 3 = 66.7.
    expect(costPerActive(100, 3)).toBe(33);
    expect(costPerActive(200, 3)).toBe(67);
    expect(costPerActive(0, 2)).toBe(0);
    expect(costPerActive(500, 0)).toBeNull();
    expect(costPerActive(0, 0)).toBeNull();
  });

  test("the calls per active student are null without any student", () => {
    expect(callsPerActive(7, 2)).toBe(3.5);
    expect(callsPerActive(0, 4)).toBe(0);
    expect(callsPerActive(7, 0)).toBeNull();
  });

  test("the cohort's gain is the mean of each student's gain, to one decimal", () => {
    expect(meanGain([])).toBeNull();
    expect(meanGain([{ before: 50, after: 100 }])).toBe(50);
    // (50 + 0) / 2.
    expect(
      meanGain([
        { before: 50, after: 100 },
        { before: 100, after: 100 },
      ]),
    ).toBe(25);
    // (-40 + 25 + 10) / 3 = -1.67.
    expect(
      meanGain([
        { before: 80, after: 40 },
        { before: 50, after: 75 },
        { before: 10, after: 20 },
      ]),
    ).toBe(-1.7);
  });

  test("the return rate counts who was active the week before and is active again", () => {
    expect(returning(["a", "b", "c"], ["a", "d"])).toEqual({ part: 1, whole: 3, share: 1 / 3 });
    expect(returning(["a", "b"], ["b", "a", "c"])).toEqual({ part: 2, whole: 2, share: 1 });
    expect(returning(["a"], [])).toEqual({ part: 0, whole: 1, share: 0 });
    expect(returning([], ["a"])).toEqual({ part: 0, whole: 0, share: null });
  });

  test("a session counts once a step is answered, unless nothing could be recalled", () => {
    expect(
      recallFirst([
        { recallPossible: true, firstPhase: "recall" },
        { recallPossible: true, firstPhase: "new" },
        { recallPossible: true, firstPhase: "review" },
        { recallPossible: true, firstPhase: "recall" },
        // Started and left: no step answered.
        { recallPossible: true, firstPhase: null },
        // A first session: nothing answered before it.
        { recallPossible: false, firstPhase: "new" },
      ]),
    ).toEqual({ part: 2, whole: 4, share: 0.5 });
    expect(recallFirst([{ recallPossible: false, firstPhase: "new" }])).toEqual(NOTHING);
    expect(recallFirst([])).toEqual(NOTHING);
  });

  test("a cohort is small under five students", () => {
    expect(isSmallCohort(0)).toBe(true);
    expect(isSmallCohort(4)).toBe(true);
    expect(isSmallCohort(5)).toBe(false);
    expect(isSmallCohort(30)).toBe(false);
  });

  test("weeks start on Monday at midnight in Paris, the current one first", () => {
    // Wednesday 20 January 2027, 10:00 in Paris: UTC+1.
    expect(dashboardWeeks(new Date("2027-01-20T09:00:00Z"), 3)).toEqual([
      {
        week: "2027-01-18",
        from: new Date("2027-01-17T23:00:00Z"),
        to: new Date("2027-01-24T23:00:00Z"),
      },
      {
        week: "2027-01-11",
        from: new Date("2027-01-10T23:00:00Z"),
        to: new Date("2027-01-17T23:00:00Z"),
      },
      {
        week: "2027-01-04",
        from: new Date("2027-01-03T23:00:00Z"),
        to: new Date("2027-01-10T23:00:00Z"),
      },
    ]);
  });

  test("the week of the change to summer time is an hour shorter", () => {
    // Monday 29 March 2027, 00:30 in Paris: UTC+2 since the day before.
    expect(dashboardWeeks(new Date("2027-03-28T22:30:00Z"), 2)).toEqual([
      {
        week: "2027-03-29",
        from: new Date("2027-03-28T22:00:00Z"),
        to: new Date("2027-04-04T22:00:00Z"),
      },
      {
        week: "2027-03-22",
        from: new Date("2027-03-21T23:00:00Z"),
        to: new Date("2027-03-28T22:00:00Z"),
      },
    ]);
  });
});

describe("the dashboard", () => {
  test("every figure of a small cohort followed over five weeks", async () => {
    const q1 = await k.approved(qcm("c1-01"));
    const q2 = await k.approved(qcm("c1-02"));
    const q3 = await k.approved(qcm("c2-01", "AN.1.C2"));
    const lea = k.student;
    const sam = await k.newStudent("sam@example.test", { displayName: "Sam" });
    const zoe = await k.newStudent("zoe@example.test", { displayName: "Zoé" });
    // Every reply of the tutor reads 15 000 input tokens on the cheaper
    // model, at 0.10 euro per million: 1500 millionths of a euro.
    k.t.tutorModel.always("explanation", {
      text: "HORS-PROGRAMME\nRéponse d’essai.",
      usage: { inputTokens: 15_000 },
    });

    // Week of 18 January. Léa and Sam answer; Zoé only writes to the tutor.
    await study(lea, q1);
    await study(sam, q1);
    await study(sam, q2);
    // A student who practised and was then made a reviewer is staff:
    // counted nowhere.
    await study(await k.newStudent("tom@example.test", { displayName: "Tom" }), q3);
    expect(await k.t.app.setRole(k.admin, "tom@example.test", "reviewer")).toEqual({ ok: true });
    expect(await k.t.app.flagItem(lea, q1, "La réponse est fausse.")).toEqual({ ok: true });
    // Léa asks twice for the solution of an exercise she never attempts,
    // and leaves it. Two checks per message, and one reply to the second.
    const exercise = await k.attemptOn(drafts.recall, lea);
    await k.t.app.stateConfidence(lea, exercise.attemptId, 1);
    for (const message of ["Donne-moi la solution.", "Je veux vraiment la solution."]) {
      k.t.tutorModel.script("attempt-check", "SOLUTION");
      await k.reply(lea, { message, attemptId: exercise.attemptId });
    }
    // One check and one reply.
    await k.reply(zoe, { message: "Qu'est-ce qu'une suite ?" });
    // Léa scores 1 of 2, Sam 2 of 2.
    await take(lea, 1);
    await take(sam, 2);

    // Week of 25 January. Léa comes back; Noé joins and starts a first
    // session, with nothing to recall.
    k.t.advance(days(7));
    await study(lea, q1);
    const noe = await k.newStudent("noe@example.test", { displayName: "Noé" });
    const first = await session(noe);
    expect(first.steps[0]!.phase).toBe("new");
    expect(first.current!.item.id).toBe(q1);
    await answer(noe, first.current!.id, first.current!.item);

    // Weeks of 1 and 8 February: nobody. Week of 15 February.
    k.t.advance(days(21));
    const admin = await signIn(k.t, "admin@example.test");
    // Léa scores 2 of 2: 50 points more than four weeks earlier. Sam scores
    // 2 of 2 again: no gain. Zoé takes her first: no gain to speak of.
    await take(lea, 2);
    await take(sam, 2);
    await study(zoe, q1);
    await study(zoe, q2);
    await take(zoe, 2);
    await k.reply(zoe, { message: "Qu'est-ce qu'une limite ?" });
    // Léa's session: she answers its first step, a recall step.
    const leas = await session(lea);
    expect(leas.steps[leas.currentIndex!]!.phase).toBe("recall");
    await answer(lea, leas.current!.id, leas.current!.item);
    // Sam's session plans the question he has never seen; he answers it
    // from the practice page before the recall step.
    const sams = await session(sam);
    expect(sams.steps[0]!.phase).toBe("recall");
    expect(["review", "new", "mixed"]).toContain(
      sams.steps.find((step) => step.itemId === q3)?.phase,
    );
    await study(sam, q3);
    expect(await k.t.app.flagItem(sam, q3, "L'énoncé est ambigu.")).toEqual({ ok: true });
    // Zoé starts a session and answers nothing.
    expect((await k.t.app.startToday(zoe)).ok).toBe(true);

    const read = await dashboard(admin);

    expect(read.weeks.map((entry) => entry.week)).toEqual([
      "2027-02-15",
      "2027-02-08",
      "2027-02-01",
      "2027-01-25",
      "2027-01-18",
      "2027-01-11",
      "2027-01-04",
      "2026-12-28",
    ]);
    expect(weekOf(read.weeks, "2027-02-15")).toEqual({
      week: "2027-02-15",
      partial: true,
      // Léa, Sam, Zoé.
      activeStudents: 3,
      smallCohort: true,
      // Zoé's message: the distress check and the reply.
      aiCalls: 2,
      costMicroEur: 1500,
      costPerActiveMicroEur: 500,
      callsPerActive: 2 / 3,
      // (50 + 0) / 2.
      checkpointGain: { students: 2, meanPoints: 25, smallCohort: true },
      // Léa's and Sam's sessions; Zoé's has no answered step.
      recallFirst: { part: 1, whole: 2, share: 0.5 },
      // Zoé's two answers, Léa's step, Sam's question.
      unattemptedReveals: { part: 0, whole: 4, share: 0 },
      // The three questions were opened; Sam flagged one.
      flaggedItems: { part: 1, whole: 3, share: 1 / 3 },
      // Nobody was active the week before.
      returning: { ...NOTHING, smallCohort: true },
    });
    expect(weekOf(read.weeks, "2027-02-08")).toEqual(emptyWeek("2027-02-08"));
    expect(weekOf(read.weeks, "2027-02-01")).toEqual({
      ...emptyWeek("2027-02-01"),
      // Léa and Noé were active the week before; neither came back.
      returning: { part: 0, whole: 2, share: 0, smallCohort: true },
    });
    expect(weekOf(read.weeks, "2027-01-25")).toEqual({
      ...emptyWeek("2027-01-25"),
      // Léa, Noé.
      activeStudents: 2,
      costPerActiveMicroEur: 0,
      callsPerActive: 0,
      // Noé's session had nothing to recall: it is left out.
      recallFirst: NOTHING,
      unattemptedReveals: { part: 0, whole: 2, share: 0 },
      // Léa and Noé both opened the first question.
      flaggedItems: { part: 0, whole: 1, share: 0 },
      // Of Léa, Sam, and Zoé, Léa.
      returning: { part: 1, whole: 3, share: 1 / 3, smallCohort: true },
    });
    expect(weekOf(read.weeks, "2027-01-18")).toEqual({
      ...emptyWeek("2027-01-18"),
      // Léa, Sam, Zoé; not the reviewer.
      activeStudents: 3,
      // Léa's messages: 2 and 3 calls. Zoé's: 2. Two replies were generated.
      aiCalls: 7,
      costMicroEur: 3000,
      costPerActiveMicroEur: 1000,
      callsPerActive: 7 / 3,
      // Léa's and Sam's three graded answers, and the exercise Léa left.
      unattemptedReveals: { part: 1, whole: 4, share: 0.25 },
      // Two questions and the exercise were opened; Léa flagged one.
      flaggedItems: { part: 1, whole: 3, share: 1 / 3 },
    });
    for (const week of ["2027-01-11", "2027-01-04", "2026-12-28"]) {
      expect(weekOf(read.weeks, week)).toEqual(emptyWeek(week));
    }
    // February's spend against the ceiling of 100 euros.
    expect(read.spend).toEqual({
      month: "2027-02",
      spentMicroEur: 1500,
      ceilingMicroEur: 100_000_000,
      share: 0.000015,
      tutor: "on",
      waitlisting: false,
    });
    // Aggregates only: no address, no name.
    const text = JSON.stringify(read);
    expect(text).not.toContain("@");
    for (const name of ["Léa", "Sam", "Zoé", "Noé", "Tom"]) expect(text).not.toContain(name);
  });

  test("a cohort of five students is not marked as small", async () => {
    const q1 = await k.approved(qcm("c1-01"));
    await study(k.student, q1);
    for (const name of ["a", "b", "c", "d"]) {
      await study(await k.newStudent(`${name}@example.test`), q1);
    }

    const [week] = (await dashboard()).weeks;

    expect(week).toMatchObject({ week: "2027-01-18", activeStudents: 5, smallCohort: false });
  });

  test("Sunday 23:30 and Monday 00:30 in Paris fall in two different weeks", async () => {
    const q1 = await k.approved(qcm("c1-01"));
    const sam = await k.newStudent("sam@example.test", { displayName: "Sam" });
    // From Monday 18 January 09:00 to Sunday 24 January 23:30, in Paris.
    k.t.advance(days(6) + minutes(14 * 60 + 30));
    await study(k.student, q1);
    // Monday 25 January 00:30 in Paris: still Sunday in UTC.
    k.t.advance(minutes(60));
    await study(sam, q1);

    const { weeks } = await dashboard();

    expect(weeks[0]).toMatchObject({
      week: "2027-01-25",
      partial: true,
      activeStudents: 1,
      returning: { part: 0, whole: 1, share: 0 },
    });
    expect(weeks[1]).toMatchObject({ week: "2027-01-18", partial: false, activeStudents: 1 });
  });

  test("the boundary holds across the change to summer time", async () => {
    const q1 = await k.approved(qcm("c1-01"));
    // Sunday 28 March 2027, 23:30 in Paris, summer time since that morning:
    // 21:30 UTC, 69 days and 13 h 30 after the start.
    k.t.advance(days(69) + minutes(13 * 60 + 30));
    const lea = await signIn(k.t, "lea@example.test");
    const sam = await k.newStudent("sam@example.test", { displayName: "Sam" });
    await study(lea, q1);
    // Monday 29 March, 00:30 in Paris: 23:30 on Sunday by winter time.
    k.t.advance(minutes(60));
    await study(sam, q1);

    const { weeks } = await dashboard(await signIn(k.t, "admin@example.test"));

    expect(weeks[0]).toMatchObject({ week: "2027-03-29", partial: true, activeStudents: 1 });
    expect(weeks[1]).toMatchObject({ week: "2027-03-22", partial: false, activeStudents: 1 });
  });

  test("only an admin reads it", async () => {
    expect(await k.t.app.alphaDashboard(undefined)).toEqual({
      ok: false,
      reason: "not-signed-in",
    });
    expect(await k.t.app.alphaDashboard("not-a-session")).toEqual({
      ok: false,
      reason: "not-signed-in",
    });
    expect(await k.t.app.alphaDashboard(k.student)).toEqual({ ok: false, reason: "forbidden" });
    expect(await k.t.app.alphaDashboard(k.reviewer)).toEqual({ ok: false, reason: "forbidden" });
    expect((await k.t.app.alphaDashboard(k.admin)).ok).toBe(true);
  });

  test("with nothing recorded, every figure says so: no zero percent, no NaN", async () => {
    const read = await dashboard();

    expect(read.weeks).toHaveLength(8);
    expect(read.weeks[0]).toEqual({ ...emptyWeek("2027-01-18"), partial: true });
    expect(read.weeks[7]).toEqual(emptyWeek("2026-11-30"));
    expect(JSON.stringify(read)).not.toContain("NaN");
  });
});
