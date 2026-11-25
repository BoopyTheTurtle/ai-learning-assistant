import { afterEach, beforeEach, describe, expect, test } from "vitest";
import type { CheckpointView, DashboardWeek, PracticeItem } from "../src/server/app.ts";
import {
  baselineWeek,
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
/** A figure with nothing behind it. */
const NONE = { ...NOTHING, students: 0, smallCohort: true };
/** A share of the week, and the students behind it: always fewer than five here. */
const figure = (part: number, whole: number, share: number | null, students: number) => ({
  part,
  whole,
  share,
  students,
  smallCohort: true,
});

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
  checkpointGain: { tested: 0, students: 0, meanPoints: null, smallCohort: true },
  recallFirst: NONE,
  unattemptedReveals: NONE,
  flaggedItems: NONE,
  returning: NONE,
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

  test("a gain is measured from the test of four weeks before, else five, else three", () => {
    const week = "2027-02-15";
    // 18 January is four weeks before; 11 January five; 25 January three.
    expect(baselineWeek(["2027-01-11", "2027-01-18", "2027-01-25", week], week)).toBe(
      "2027-01-18",
    );
    expect(baselineWeek(["2027-01-11", week], week)).toBe("2027-01-11");
    expect(baselineWeek(["2027-01-25", week], week)).toBe("2027-01-25");
    // Without the fourth, the fifth is preferred to the third: the longer span.
    expect(baselineWeek(["2027-01-11", "2027-01-25", week], week)).toBe("2027-01-11");
    // Two weeks before, six weeks before, the week itself, a later one: none.
    expect(baselineWeek(["2027-02-01", week], week)).toBeNull();
    expect(baselineWeek(["2027-01-04", week], week)).toBeNull();
    expect(baselineWeek([week, "2027-03-15"], week)).toBeNull();
    expect(baselineWeek([], week)).toBeNull();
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

  test("the week of the change back to winter time is an hour longer: 169 hours", () => {
    // Wednesday 27 October 2027, in Paris. The clocks go back on Sunday 31.
    expect(dashboardWeeks(new Date("2027-10-27T10:00:00Z"), 1)).toEqual([
      {
        week: "2027-10-25",
        from: new Date("2027-10-24T22:00:00Z"),
        to: new Date("2027-10-31T23:00:00Z"),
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
      // Three took the test; Léa and Sam also took it four weeks before.
      checkpointGain: { tested: 3, students: 2, meanPoints: 25, smallCohort: true },
      // Léa's and Sam's sessions; Zoé's has no answered step.
      recallFirst: figure(1, 2, 0.5, 2),
      // Zoé's two answers, Léa's step, Sam's question.
      unattemptedReveals: figure(0, 4, 0, 3),
      // The three questions were opened, by the three of them; Sam flagged one.
      flaggedItems: figure(1, 3, 1 / 3, 3),
      // Nobody was active the week before.
      returning: NONE,
    });
    expect(weekOf(read.weeks, "2027-02-08")).toEqual(emptyWeek("2027-02-08"));
    // The ladder's own statistic, over everything, is what it was: the
    // exercise Léa left, out of eleven graded or revealed (five, two, and
    // four in the three weeks), Tom's included.
    expect(await k.t.app.solutionRevealStats(k.reviewer)).toEqual({
      ok: true,
      gradedExercises: 11,
      revealedWithoutAttempt: 1,
      share: 1 / 11,
    });
    expect(weekOf(read.weeks, "2027-02-01")).toEqual({
      ...emptyWeek("2027-02-01"),
      // The question Léa and Noé opened the week before; no flag this week.
      flaggedItems: figure(0, 1, 0, 2),
      // Léa and Noé were active the week before; neither came back.
      returning: figure(0, 2, 0, 2),
    });
    expect(weekOf(read.weeks, "2027-01-25")).toEqual({
      ...emptyWeek("2027-01-25"),
      // Léa, Noé.
      activeStudents: 2,
      costPerActiveMicroEur: 0,
      callsPerActive: 0,
      // Noé's session had nothing to recall: it is left out.
      recallFirst: NONE,
      // Léa's answer and Noé's.
      unattemptedReveals: figure(0, 2, 0, 2),
      // Opened this week or the week before: two questions and the
      // exercise, by Léa, Sam, and Noé. No flag this week.
      flaggedItems: figure(0, 3, 0, 3),
      // Of Léa, Sam, and Zoé, Léa.
      returning: figure(1, 3, 1 / 3, 3),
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
      // Léa and Sam took the test; neither had taken one before.
      checkpointGain: { tested: 2, students: 0, meanPoints: null, smallCohort: true },
      // Léa's and Sam's three graded answers, and the exercise Léa left.
      unattemptedReveals: figure(1, 4, 0.25, 2),
      // Two questions and the exercise were opened, by Léa and Sam; Léa flagged one.
      flaggedItems: figure(1, 3, 1 / 3, 2),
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
      returning: figure(0, 1, 0, 1),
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

  /** Signs the address in again: a session lasts 30 days. */
  const again = (email: string) => signIn(k.t, email);

  test("a gain counts over three, four, or five weeks, not over two or six; a test with nothing answered counts nowhere", async () => {
    const q1 = await k.approved(qcm("c1-01"));
    await k.approved(qcm("c1-02"));
    const names = ["trois", "quatre", "cinq", "deux", "six", "vide"];
    const sessions: Record<string, string> = {};
    for (const name of names) {
      sessions[name] = await k.newStudent(`${name}@example.test`, { displayName: name });
      await study(sessions[name]!, q1);
    }
    // The first test of each, on two questions: week 0 is that of 18 January.
    const first: Record<number, [string, number][]> = {
      0: [["six", 2]],
      1: [["cinq", 1]],
      2: [["quatre", 1], ["vide", 2]],
      3: [["trois", 2]],
      4: [["deux", 0]],
    };
    for (let week = 0; week <= 4; week += 1) {
      for (const [name, rights] of first[week]!) await take(sessions[name]!, rights);
      k.t.advance(days(7));
    }
    // Week 6, that of 1 March.
    k.t.advance(days(7));
    for (const name of names) sessions[name] = await again(`${name}@example.test`);
    // Three weeks apart: 100 then 0. Four: 50 then 100. Five: 50 then 50.
    await take(sessions.trois!, 0);
    await take(sessions.quatre!, 2);
    await take(sessions.cinq!, 1);
    await take(sessions.deux!, 2);
    await take(sessions.six!, 2);
    // Started and ended at once: nothing answered.
    expect((await k.t.app.startCheckpoint(sessions.vide!)).ok).toBe(true);
    expect((await k.t.app.finishCheckpoint(sessions.vide!)).ok).toBe(true);

    const { weeks } = await dashboard(await again("admin@example.test"));

    // (-100 + 50 + 0) / 3 = -16.67.
    expect(weeks[0]).toMatchObject({
      week: "2027-03-01",
      checkpointGain: { tested: 5, students: 3, meanPoints: -16.7, smallCohort: true },
    });
    // Week 4, that of 15 February: one test, and its student had none before.
    expect(weekOf(weeks, "2027-02-15").checkpointGain).toEqual({
      tested: 1,
      students: 0,
      meanPoints: null,
      smallCohort: true,
    });
  });

  test("the calls made for a student who then deleted their account stay in the week's cost", async () => {
    k.t.tutorModel.always("explanation", {
      text: "HORS-PROGRAMME\nRéponse d’essai.",
      usage: { inputTokens: 15_000 },
    });
    await k.reply(k.student, { message: "Qu'est-ce qu'une suite ?" });
    expect((await dashboard()).weeks[0]).toMatchObject({ activeStudents: 1, aiCalls: 2 });

    expect(await k.t.app.deleteAccount(k.student, "lea@example.test")).toEqual({ ok: true });

    // Her message went with her; the two calls and their cost did not.
    expect((await dashboard()).weeks[0]).toMatchObject({
      activeStudents: 0,
      aiCalls: 2,
      costMicroEur: 1500,
      costPerActiveMicroEur: null,
      callsPerActive: null,
    });
  });

  test("a flag sent the week after the question was opened counts in the week of the flag", async () => {
    const q1 = await k.approved(qcm("c1-01"));
    await study(k.student, q1);
    k.t.advance(days(7));
    expect(await k.t.app.flagItem(k.student, q1, "La réponse est fausse.")).toEqual({ ok: true });

    const { weeks } = await dashboard();

    expect(weeks[0]).toMatchObject({ week: "2027-01-25", flaggedItems: figure(1, 1, 1, 1) });
    expect(weeks[1]).toMatchObject({ week: "2027-01-18", flaggedItems: figure(0, 1, 0, 1) });
  });

  test("an exercise revealed on Sunday and answered on Monday counts once, in the week of the reveal", async () => {
    const exercise = await k.attemptOn(drafts.recall);
    // Sunday 24 January, 23:30 in Paris.
    k.t.advance(days(6) + minutes(14 * 60 + 30));
    for (const message of ["Donne-moi la solution.", "Je veux vraiment la solution."]) {
      k.t.tutorModel.script("attempt-check", "SOLUTION");
      await k.reply(k.student, { message, attemptId: exercise.attemptId });
    }
    // Monday 25 January, 00:30.
    k.t.advance(minutes(60));
    await k.t.app.stateConfidence(k.student, exercise.attemptId, 1);
    const graded = await k.t.app.submitAnswer(k.student, exercise.attemptId, { knewIt: true });
    if (!graded.ok) throw new Error(graded.reason);

    const { weeks } = await dashboard();

    expect(weeks[0]).toMatchObject({ week: "2027-01-25", unattemptedReveals: NONE });
    expect(weeks[1]).toMatchObject({
      week: "2027-01-18",
      unattemptedReveals: figure(1, 1, 1, 1),
    });
  });

  test("what a student did before becoming staff is counted nowhere: sessions, reveals, opened questions", async () => {
    const q1 = await k.approved(qcm("c1-01"));
    await study(k.student, q1);
    // The next day, a session that opens with recall, and its first step.
    k.t.advance(days(1));
    const opened = await session(k.student);
    expect(opened.steps[opened.currentIndex!]!.phase).toBe("recall");
    await answer(k.student, opened.current!.id, opened.current!.item);
    const exercise = await k.attemptOn(drafts.recall);
    for (const message of ["Donne-moi la solution.", "Je veux vraiment la solution."]) {
      k.t.tutorModel.script("attempt-check", "SOLUTION");
      await k.reply(k.student, { message, attemptId: exercise.attemptId });
    }
    expect((await dashboard()).weeks[0]).toMatchObject({
      activeStudents: 1,
      recallFirst: figure(1, 1, 1, 1),
      // Two answers and the exercise left.
      unattemptedReveals: figure(1, 3, 1 / 3, 1),
      flaggedItems: figure(0, 2, 0, 1),
    });

    expect(await k.t.app.setRole(k.admin, "lea@example.test", "reviewer")).toEqual({ ok: true });

    // The calls to the model stay: they were paid for.
    expect((await dashboard()).weeks[0]).toEqual({
      ...emptyWeek("2027-01-18"),
      partial: true,
      aiCalls: 5,
    });
  });

  test("a figure that rests on five students is not marked, whatever the week's cohort", async () => {
    const q1 = await k.approved(qcm("c1-01"));
    const five = [k.student];
    for (const name of ["a", "b", "c", "d"]) five.push(await k.newStudent(`${name}@example.test`));
    for (const token of five) await study(token, q1);

    const [week] = (await dashboard()).weeks;

    expect(week).toMatchObject({
      unattemptedReveals: { part: 0, whole: 5, share: 0, students: 5, smallCohort: false },
      flaggedItems: { part: 0, whole: 1, share: 0, students: 5, smallCohort: false },
      // No session yet: nothing behind the figure.
      recallFirst: NONE,
    });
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

  test("the last run of the retention job is shown with its counts; none before it first runs", async () => {
    expect((await dashboard()).retention).toBeNull();

    k.t.advance(days(2));
    const report = await k.t.jobs.runRetention();
    if (!report.ran) throw new Error("The job did not run");

    const read = await dashboard();
    // Two days after the start, 08:00 UTC; its counts, the links of the
    // kit's three sign-ins among them.
    const { ran: _ran, ...counts } = report;
    expect(read.retention).toEqual({ ranAt: new Date("2027-01-20T08:00:00Z"), counts });
    expect(counts).toMatchObject({ linksRemoved: 3 });
  });

  test("with nothing recorded, every figure says so: no zero percent, no NaN", async () => {
    const read = await dashboard();

    expect(read.weeks).toHaveLength(8);
    expect(read.weeks[0]).toEqual({ ...emptyWeek("2027-01-18"), partial: true });
    expect(read.weeks[7]).toEqual(emptyWeek("2026-11-30"));
    expect(JSON.stringify(read)).not.toContain("NaN");
  });
});
