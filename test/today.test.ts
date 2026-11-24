import { afterEach, beforeEach, describe, expect, test } from "vitest";
import type { AttemptView, ProfileInput, TodaySession } from "../src/server/app.ts";
import { createTestApp, days, minutes, signIn, type TestApp } from "./harness.ts";

// The Today session through the server interface. The composing rules are
// also tested directly, case by case, in test/today-plan.test.ts.

const ADMIN = "admin@example.test";
const REVIEWER = "prof@example.test";
const MATHS = "maths-2019";
const PHYSICS = "physique-2019";

let t: TestApp;
let admin: string;
let reviewer: string;
let student: string;

const base = {
  track: "generale",
  level: "terminale",
  boReference: "BO spécial n° 8 du 25 juillet 2019",
  nor: "MENE1921246A",
  sourceUrl: "https://example.test/2019.pdf",
  firstSchoolYear: 2019,
  lastSchoolYear: null,
};

const chapter = (code: string, wording: string) => ({
  code,
  type: "chapter",
  wording,
  children: [{ code: `${code}.C1`, type: "notion", wording: `Notion de ${wording}.` }],
});

/**
 * A small made-up maths programme of four chapters. "Limites" (AN.2)
 * requires "Suites" (AN.1); the others are open from the start.
 */
const maths = {
  ...base,
  key: MATHS,
  subject: "maths-specialite",
  title: "Programme de maths",
  nodes: [
    {
      code: "AN",
      type: "theme",
      wording: "Analyse",
      children: [
        chapter("AN.1", "Suites"),
        chapter("AN.2", "Limites"),
        chapter("AN.3", "Dérivation"),
        chapter("AN.4", "Intégration"),
      ],
    },
  ],
  prerequisites: [{ node: "AN.2", requires: "AN.1" }],
};

const physics = {
  ...base,
  key: PHYSICS,
  subject: "physique-chimie-specialite",
  title: "Programme de physique-chimie",
  nodes: [
    {
      code: "PC",
      type: "theme",
      wording: "Ondes",
      children: [chapter("PC.1", "Signaux"), chapter("PC.2", "Diffraction")],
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

async function newStudent(email: string): Promise<string> {
  const session = await signIn(t, email);
  const result = await t.app.completeProfile(session, profile());
  if (!result.ok) throw new Error(`Profile refused: ${result.reason}`);
  return session;
}

const credits = {
  source: "Rédaction de l’association",
  licence: "CC BY 4.0",
  attribution: "Association Terminale, 2027",
  pool: "open",
};

type Draft = { ref: string; nodes: string[]; type: string; body: Record<string, unknown> };

/** A QCM whose right choice reads "vrai". */
const qcm = (ref: string, node: string): Draft => ({
  ref,
  nodes: [node],
  type: "qcm",
  ...credits,
  body: { prompt: `Question ${ref} ?`, choices: ["vrai", "faux", "peut-être"], correct: 0 },
});
const recall = (ref: string, node: string): Draft => ({
  ref,
  nodes: [node],
  type: "recall",
  ...credits,
  body: { prompt: `Question ${ref} ?`, answer: "Réponse." },
});
/** A text question whose right answer is "oui". */
const text = (ref: string, node: string): Draft => ({
  ref,
  nodes: [node],
  type: "short-answer",
  ...credits,
  body: { prompt: `Question ${ref} ?`, answer: "Oui.", accept: { kind: "text", answers: ["oui"] } },
});
/** A maths question whose right answer is "2". */
const calculation = (ref: string, node: string): Draft => ({
  ref,
  nodes: [node],
  type: "short-answer",
  ...credits,
  body: { prompt: `Question ${ref} ?`, answer: "$2$", accept: { kind: "maths", expected: "2" } },
});

/** `count` QCM on a node, with refs `prefix-01`, `prefix-02`, and so on. */
const series = (prefix: string, node: string, count: number): Draft[] =>
  Array.from({ length: count }, (_, index) =>
    qcm(`${prefix}-${String(index + 1).padStart(2, "0")}`, node),
  );

/** Imports and approves items of one programme; returns their ids by ref. */
async function approved(items: Draft[], key = MATHS): Promise<Record<string, string>> {
  const result = await t.app.importItems(admin, { programme: key, items });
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

type Open = Pick<AttemptView, "id" | "answerInput" | "item"> & {
  confidence?: AttemptView["confidence"];
};

/**
 * States a confidence if none is stated, lets `seconds` pass, and gives a
 * right or a wrong answer in the shape the item takes.
 */
async function finish(
  attempt: Open,
  correct: boolean,
  options: { seconds?: number; confidence?: number; session?: string } = {},
) {
  const session = options.session ?? student;
  if (attempt.confidence == null) {
    const stated = await t.app.stateConfidence(session, attempt.id, options.confidence ?? 4);
    if (!stated.ok) throw new Error(`Confidence refused: ${stated.reason}`);
  }
  t.advance((options.seconds ?? 60) * 1000);
  const answers = {
    "self-grade": { knewIt: correct },
    choice: {
      key: (attempt.item.body as { choices?: { key: string; text: string }[] }).choices?.find(
        (choice) => (choice.text === "vrai") === correct,
      )?.key,
    },
    text: { text: correct ? "oui" : "non" },
    maths: { text: correct ? "2" : "3" },
  };
  const graded = await t.app.submitAnswer(session, attempt.id, answers[attempt.answerInput]);
  if (!graded.ok) throw new Error(`Answer refused: ${graded.reason}`);
  expect(graded.correct).toBe(correct);
}

/**
 * The student answers one item outside any session, in 60 seconds unless
 * told otherwise. A minute passes afterwards, so that answers have an order.
 */
async function practise(
  itemId: string,
  correct = true,
  options: { seconds?: number; confidence?: number; session?: string } = {},
) {
  const started = await t.app.startAttempt(options.session ?? student, itemId);
  if (!started.ok) throw new Error(`Start refused: ${started.reason}`);
  await finish({ ...started, id: started.attemptId }, correct, options);
  t.advance(minutes(1));
  return started.attemptId;
}

/** Starts or resumes today's session and returns its state. */
async function begin(
  session = student,
  options?: { another?: boolean },
): Promise<TodaySession> {
  const started = await t.app.startToday(session, options);
  if (!started.ok) throw new Error(`Start refused: ${started.reason}`);
  return state(session);
}

async function state(session = student): Promise<TodaySession> {
  const result = await t.app.today(session);
  if (!result.ok) throw new Error(`No session: ${result.reason}`);
  return result.session;
}

/** Answers the current step of the session. */
async function answerStep(correct = true, session = student) {
  const { current } = await state(session);
  if (!current) throw new Error("No current step");
  await finish(current, correct, { session, seconds: 30 });
}

/** Answers every step that is left. */
async function answerAll(session = student) {
  for (let guard = 0; guard < 100; guard += 1) {
    const { current } = await state(session);
    if (!current) return;
    await finish(current, true, { session, seconds: 30 });
  }
  throw new Error("The session never ends");
}

/** The plan as `phase:ref`, given the ids by ref. */
const shape = (session: TodaySession, ids: Record<string, string>) =>
  session.steps.map((step) => {
    const ref = Object.keys(ids).find((key) => ids[key] === step.itemId);
    return `${step.phase}:${ref ?? step.itemId}`;
  });

/** The state the map shows for a node of the maths programme. */
async function stateOfNode(code: string, session = student) {
  const result = await t.app.progress(session);
  if (!result.ok) throw new Error(`No progress: ${result.reason}`);
  return result.subjects.find((subject) => subject.subject === "maths-specialite")!.nodes[code]!
    .state;
}

beforeEach(async () => {
  t = await createTestApp({ firstAdminEmail: ADMIN });
  admin = await signIn(t, ADMIN);
  reviewer = await signIn(t, REVIEWER);
  await t.app.setRole(admin, REVIEWER, "reviewer");
  await publish(maths);
  await publish(physics);
  student = await newStudent("lea@example.test");
});
afterEach(async () => {
  await t.close();
});

describe("who may have a session", () => {
  test.each([
    ["signed out", "not-signed-in"],
    ["without a profile", "not-active"],
    ["locked until a parent confirms", "not-active"],
    ["a reviewer", "not-active"],
    ["an admin", "not-active"],
  ] as const)("a caller %s is refused by every operation: %s", async (who, reason) => {
    await approved(series("a", "AN.1.C1", 2));
    let session: string | undefined;
    if (who === "without a profile") session = await signIn(t, "nouveau@example.test");
    if (who === "locked until a parent confirms") {
      session = await signIn(t, "tom@example.test");
      const locked = await t.app.completeProfile(
        session,
        profile({ birthYear: 2013, parentEmail: "parent@example.test" }),
      );
      expect(locked).toEqual({ ok: true, status: "awaiting-parent" });
    }
    if (who === "a reviewer") session = reviewer;
    if (who === "an admin") session = admin;
    const refusal = { ok: false, reason };

    expect(await t.app.startToday(session)).toEqual(refusal);
    expect(await t.app.today(session)).toEqual(refusal);
    expect(await t.app.saveReflection(session, { hardest: "Les suites" })).toEqual(refusal);
    expect(await t.app.endToday(session)).toEqual(refusal);
    expect(await t.app.todayHistory(session)).toEqual(refusal);
  });

  test("a student sees only their own sessions", async () => {
    const ids = await approved(series("a", "AN.1.C1", 2));
    await begin();
    expect(await t.app.endToday(student)).toEqual({ ok: true });
    const other = await newStudent("tom@example.test");
    // Nothing is left to serve: no session is composed for the other student.
    for (const id of Object.values(ids)) await t.app.withdrawItem(reviewer, id, "Signalé.");

    expect(await t.app.startToday(other)).toEqual({ ok: false, reason: "nothing-to-do" });
    expect(await t.app.todayHistory(other)).toEqual({ ok: true, sessions: [] });
    expect(await t.app.today(other)).toEqual({ ok: false, reason: "no-session" });
    expect(await t.app.endToday(other)).toEqual({ ok: false, reason: "no-session" });
    expect(await t.app.saveReflection(other, { hardest: "Tout" })).toEqual({
      ok: false,
      reason: "no-session",
    });
  });
});

const spec = {
  sessionYear: 2027,
  writtenExamDate: null,
  durationMinutes: 240,
  format: "Épreuve écrite",
  calculatorRule: "Selon le sujet",
};

describe("starting a session", () => {
  test("with no question to serve there is nothing to do, and no session is created", async () => {
    expect(await t.app.startToday(student)).toEqual({ ok: false, reason: "nothing-to-do" });
    expect(await t.app.today(student)).toEqual({ ok: false, reason: "no-session" });
    expect(await t.app.todayHistory(student)).toEqual({ ok: true, sessions: [] });
  });

  test("a new student has no opening: the session is the new notion, extended with its other questions", async () => {
    const ids = await approved([...series("a", "AN.1.C1", 6), ...series("d", "AN.3.C1", 2)]);

    const session = await begin();

    // Four questions of the notion, then, the session being far under 15
    // minutes, its two others. Never a second new notion. Six QCM at the
    // default 60 seconds: 6 minutes, honestly short.
    expect(shape(session, ids)).toEqual([
      "new:a-01",
      "new:a-02",
      "new:a-03",
      "new:a-04",
      "new:a-05",
      "new:a-06",
    ]);
    expect(session.estimatedMinutes).toBe(6);
    expect(session.steps.every((step) => step.status === "pending")).toBe(true);
    expect(session.currentIndex).toBe(0);
    expect(session.current).toMatchObject({
      answerInput: "choice",
      confidence: null,
      result: null,
      item: { id: ids["a-01"], type: "qcm" },
    });
    expect(session.feedback).toBeNull();
    expect(session.awaitingReflection).toBe(false);
    // The answer does not leave the server with the question.
    expect(JSON.stringify(session.current)).not.toContain("correct");
  });

  test("the opening takes the due items first, the oldest due first, then those not seen for the longest", async () => {
    const ids = await approved(series("a", "AN.1.C1", 7));
    // Day 1: one error, due the next day, then five answers given as certain.
    await practise(ids["a-07"]!, false);
    for (const ref of ["a-01", "a-02", "a-04", "a-05", "a-06"]) await practise(ids[ref]!);
    // Day 2: another error, due on day 3.
    t.advance(days(1));
    await practise(ids["a-03"]!, false);
    t.advance(days(1));
    const due = await t.app.dueItems(student);
    expect(due.ok && due.items.map((item) => item.itemId)).toEqual([ids["a-07"], ids["a-03"]]);

    const session = await begin();

    expect(shape(session, ids).slice(0, 5)).toEqual([
      "recall:a-07",
      "recall:a-03",
      "recall:a-01",
      "recall:a-02",
      "recall:a-04",
    ]);
  });

  test("the due items left over come after the opening and before the new notion, and a locked notion is never the new one", async () => {
    const ids = await approved([
      ...series("a", "AN.1.C1", 7),
      // "Limites" waits for "Suites": locked.
      ...series("l", "AN.2.C1", 2),
      ...series("d", "AN.3.C1", 2),
      ...series("i", "AN.4.C1", 2),
    ]);
    // Seven errors: all due the next day.
    for (const draft of series("a", "AN.1.C1", 7)) await practise(ids[draft.ref]!, false);
    t.advance(days(1));
    expect(await stateOfNode("AN.2.C1")).toBe("untouched");

    const session = await begin();

    expect(shape(session, ids)).toEqual([
      "recall:a-01",
      "recall:a-02",
      "recall:a-03",
      "recall:a-04",
      "recall:a-05",
      "review:a-06",
      "review:a-07",
      // The first open notion in programme order, and only that one.
      "new:d-01",
      "new:d-02",
    ]);
  });

  test("once its prerequisite is solid, the notion that was locked becomes the new one", async () => {
    const ids = await approved([
      ...series("a", "AN.1.C1", 4),
      ...series("l", "AN.2.C1", 2),
      ...series("d", "AN.3.C1", 2),
    ]);
    for (const draft of series("a", "AN.1.C1", 4)) await practise(ids[draft.ref]!);
    expect(await stateOfNode("AN.1")).toBe("solid");

    const session = await begin();

    expect(shape(session, ids)).toEqual([
      "recall:a-01",
      "recall:a-02",
      "recall:a-03",
      "recall:a-04",
      "new:l-01",
      "new:l-02",
    ]);
  });

  test("a notion that was started is finished before an untouched one is opened", async () => {
    const ids = await approved([...series("a", "AN.1.C1", 3), ...series("d", "AN.3.C1", 4)]);
    await practise(ids["d-01"]!);

    const session = await begin();

    // "Suites" comes first in the programme and is untouched: it waits.
    expect(shape(session, ids)).toEqual(["recall:d-01", "new:d-02", "new:d-03", "new:d-04"]);
  });

  test("a notion the exam does not bear on is not the new one", async () => {
    const ids = await approved([...series("a", "AN.1.C1", 2), ...series("d", "AN.3.C1", 2)]);
    const saved = await t.app.saveExamSpecs(admin, {
      specs: [
        {
          ...spec,
          subject: "maths-specialite",
          coefficient: 16,
          examinable: { programme: MATHS, nodes: ["AN.3"] },
        },
      ],
    });
    expect(saved).toMatchObject({ ok: true });

    const session = await begin();

    expect(shape(session, ids)).toEqual(["new:d-01", "new:d-02"]);
  });

  test("the new notion comes from the subject with the highest exam coefficient, then subjects take turns", async () => {
    const mathsIds = await approved(series("m", "AN.1.C1", 1));
    const physicsIds = await approved(
      [...series("p", "PC.1.C1", 1), ...series("s", "PC.2.C1", 1)],
      PHYSICS,
    );
    const ids = { ...mathsIds, ...physicsIds };
    const saved = await t.app.saveExamSpecs(admin, {
      specs: [
        { ...spec, subject: "maths-specialite", coefficient: 8 },
        { ...spec, subject: "physique-chimie-specialite", coefficient: 16 },
      ],
    });
    expect(saved).toMatchObject({ ok: true });

    const first = await begin();
    expect(shape(first, ids)).toEqual(["new:p-01"]);
    await answerAll();
    await t.app.saveReflection(student, { hardest: "Les signaux" });
    t.advance(minutes(5));
    const second = await begin(student, { another: true });

    // Physics still has an untouched notion and the higher coefficient, but
    // it had its turn: maths, never started, comes first.
    expect(shape(second, ids)).toEqual(["recall:p-01", "new:m-01"]);
  });

  test("a mastered chapter is mixed with the answered items of earlier chapters, chapters alternating, nothing repeated", async () => {
    const ids = await approved([
      ...series("a", "AN.1.C1", 8),
      ...series("d", "AN.3.C1", 8),
      ...series("i", "AN.4.C1", 2),
    ]);
    // "Suites": six answers, half of them wrong. Shaky.
    for (const [index, draft] of series("a", "AN.1.C1", 6).entries()) {
      await practise(ids[draft.ref]!, index % 2 === 0);
    }
    // "Dérivation": four right answers. Solid.
    for (const draft of series("d", "AN.3.C1", 4)) await practise(ids[draft.ref]!);
    // "Intégration", a later chapter: one answer.
    await practise(ids["i-01"]!);
    expect(await stateOfNode("AN.1")).toBe("shaky");
    expect(await stateOfNode("AN.3")).toBe("solid");
    expect(await stateOfNode("AN.4")).toBe("shaky");

    const session = await begin();

    expect(shape(session, ids)).toEqual([
      "recall:a-01",
      "recall:a-02",
      "recall:a-03",
      "recall:a-04",
      "recall:a-05",
      // What is left unseen of the notion already started.
      "new:a-07",
      "new:a-08",
      // All of the solid chapter, and of the earlier one only what was
      // answered before and is not already in the opening. Nothing of the
      // later chapter. The lone earlier item sits between two of the others.
      "mixed:d-01",
      "mixed:a-06",
      "mixed:d-02",
      "mixed:d-03",
      "mixed:d-04",
      "mixed:d-05",
      "mixed:d-06",
      "mixed:d-07",
      "mixed:d-08",
    ]);
    expect(new Set(session.steps.map((step) => step.itemId)).size).toBe(session.steps.length);
  });
});

describe("sizing", () => {
  test("with default timings and enough material the session lasts 20 minutes", async () => {
    const ids = await approved([
      recall("r-1", "AN.1.C1"),
      recall("r-2", "AN.1.C1"),
      qcm("q-1", "AN.1.C1"),
      qcm("q-2", "AN.1.C1"),
      text("t-1", "AN.3.C1"),
      text("t-2", "AN.3.C1"),
      ...series("m", "AN.1.C1", 30),
    ]);
    // Two answers of each type: too few for the student's own medians.
    for (const ref of ["r-1", "r-2", "q-1", "q-2", "t-1", "t-2"]) {
      await practise(ids[ref]!, true, { seconds: 5 });
    }
    expect(await stateOfNode("AN.1")).toBe("solid");

    const session = await begin();

    // Opening: recall 45 + 45, QCM 60 + 60, short answer 90: 300 s. Four
    // unseen QCM of the notion already started: 240 s. The solid chapter's
    // other QCM at 60 s fill the 660 s left: 11. 20 steps, 20 minutes.
    expect(shape(session, ids).slice(0, 5)).toEqual([
      "recall:r-1",
      "recall:r-2",
      "recall:q-1",
      "recall:q-2",
      "recall:t-1",
    ]);
    expect(session.steps.slice(5).map((step) => step.phase)).toEqual([
      ...Array(4).fill("new"),
      ...Array(11).fill("mixed"),
    ]);
    expect(session.estimatedMinutes).toBe(20);
  });

  test("the student's own answering times change the size", async () => {
    const ids = await approved([
      recall("r-1", "AN.1.C1"),
      recall("r-2", "AN.1.C1"),
      qcm("q-1", "AN.1.C1"),
      qcm("q-2", "AN.1.C1"),
      qcm("q-3", "AN.1.C1"),
      ...series("m", "AN.1.C1", 30),
    ]);
    await practise(ids["r-1"]!, true, { seconds: 5 });
    await practise(ids["r-2"]!, true, { seconds: 5 });
    // Three QCM answered in 20, 30, and 100 seconds: a median of 30.
    await practise(ids["q-1"]!, true, { seconds: 20 });
    await practise(ids["q-2"]!, true, { seconds: 100 });
    await practise(ids["q-3"]!, true, { seconds: 30 });

    const session = await begin();

    // Opening: recall 45 + 45 by default, QCM 3 × 30: 180 s. The 30 unseen
    // QCM, at 30 s each, all fit, four as new and 26 mixed: 900 s. 1080 s,
    // 18 minutes.
    expect(session.steps).toHaveLength(35);
    expect(session.estimatedMinutes).toBe(18);
  });
});

describe("going through a session", () => {
  test("leaving and coming back gives the same plan, the same step, and the same attempt", async () => {
    const ids = await approved(series("a", "AN.1.C1", 3));
    const first = await t.app.startToday(student);
    const before = await state();
    await t.app.stateConfidence(student, before.current!.id, 2);
    t.advance(minutes(30));

    const again = await t.app.startToday(student);
    const after = await state();

    expect(first).toEqual({ ok: true, sessionId: before.id, resumed: false });
    expect(again).toEqual({ ok: true, sessionId: before.id, resumed: true });
    expect(after.steps).toEqual(before.steps);
    expect(shape(after, ids)).toEqual(["new:a-01", "new:a-02", "new:a-03"]);
    expect(after.currentIndex).toBe(0);
    expect(after.current!.id).toBe(before.current!.id);
    // The attempt is where it was left.
    expect(after.current!.confidence).toBe(2);
    expect(after.estimatedMinutes).toBe(before.estimatedMinutes);
  });

  test("a graded answer completes the step and the next one becomes current", async () => {
    const ids = await approved(series("a", "AN.1.C1", 2));
    await begin();

    await answerStep(false);

    const session = await state();
    expect(session.steps.map((step) => step.status)).toEqual(["done", "pending"]);
    expect(session.currentIndex).toBe(1);
    expect(session.current!.item.id).toBe(ids["a-02"]);
    expect(session.awaitingReflection).toBe(false);
  });

  test("after hours away from a question, its answering time counts from the return", async () => {
    const ids = await approved(series("a", "AN.1.C1", 2));
    const before = await begin();
    t.advance(minutes(180));

    const after = await state();
    await finish(after.current!, true, { seconds: 30 });

    expect(after.current!.id).toBe(before.current!.id);
    const events = await t.app.myLearningEvents(student);
    expect(events.ok && events.events.map((event) => [event.itemId, event.durationMs])).toEqual([
      [ids["a-01"], 30_000],
    ]);
  });

  test("the server decides the order: an attempt opened elsewhere on a later step is not the current step", async () => {
    const ids = await approved(series("a", "AN.1.C1", 3));
    await begin();
    const elsewhere = await t.app.startAttempt(student, ids["a-03"]!);
    if (!elsewhere.ok) throw new Error(elsewhere.reason);

    const result = await t.app.today(student, { feedbackFor: elsewhere.attemptId });

    expect(result).toMatchObject({
      ok: true,
      session: { currentIndex: 0, current: { item: { id: ids["a-01"] } }, feedback: null },
    });
  });

  test("the feedback of an answer given before the session is not returned for a pending step", async () => {
    const ids = await approved(series("a", "AN.1.C1", 3));
    const old = await practise(ids["a-01"]!);
    const session = await begin();
    expect(shape(session, ids)[0]).toBe("recall:a-01");

    const result = await t.app.today(student, { feedbackFor: old });

    expect(result).toMatchObject({
      ok: true,
      session: { currentIndex: 0, current: { result: null }, feedback: null },
    });
    expect(JSON.stringify(result)).not.toContain("solution");
  });

  test("at the very instant a session starts or ends, an answer belongs to it when it was written in between", async () => {
    const ids = await approved(series("a", "AN.1.C1", 3));
    // The clock does not move from here on. One answer before the session.
    const earlier = await t.app.startAttempt(student, ids["a-01"]!);
    if (!earlier.ok) throw new Error(earlier.reason);
    await finish({ ...earlier, id: earlier.attemptId }, true, { seconds: 0 });

    const session = await begin();
    expect(shape(session, ids)).toEqual(["recall:a-01", "new:a-02", "new:a-03"]);
    // Given before the start: its step is still to do, its feedback not shown.
    expect(session.steps.map((step) => step.status)).toEqual(["pending", "pending", "pending"]);
    const old = await t.app.today(student, { feedbackFor: earlier.attemptId });
    expect(old).toMatchObject({ ok: true, session: { currentIndex: 0, feedback: null } });

    // Given after the start: the step is done, and its feedback is shown.
    const { current } = await state();
    await finish(current!, true, { seconds: 0 });
    const after = await t.app.today(student, { feedbackFor: current!.id });
    expect(after).toMatchObject({
      ok: true,
      session: {
        currentIndex: 1,
        feedback: { index: 0, attempt: { id: current!.id } },
      },
    });
    expect(after.ok && after.session.steps.map((step) => step.status)).toEqual([
      "done",
      "pending",
      "pending",
    ]);

    // Ended; an answer to a question of the plan given afterwards is not
    // one of its steps.
    expect(await t.app.endToday(student)).toEqual({ ok: true });
    const late = await t.app.startAttempt(student, ids["a-02"]!);
    if (!late.ok) throw new Error(late.reason);
    await finish({ ...late, id: late.attemptId }, true, { seconds: 0 });
    const history = await t.app.todayHistory(student);
    expect(history.ok && history.sessions).toMatchObject([
      { id: session.id, stepsDone: 1, stepsPlanned: 3 },
    ]);

    // Another session, started and ended at the same instant: listed first.
    const next = await begin(student, { another: true });
    for (let guard = 0; guard < 10; guard += 1) {
      const step = (await state()).current;
      if (!step) break;
      await finish(step, true, { seconds: 0 });
    }
    expect(await t.app.saveReflection(student, { hardest: "Les limites" })).toEqual({
      ok: true,
    });
    const both = await t.app.todayHistory(student);
    expect(both.ok && both.sessions.map((past) => past.id)).toEqual([next.id, session.id]);
    const summary = await t.app.today(student);
    expect(summary).toMatchObject({
      ok: false,
      reason: "finished-today",
      summary: { id: next.id },
    });
  });

  test("the feedback of an answer given during the session on an item outside its plan is not returned", async () => {
    const ids = await approved([...series("a", "AN.1.C1", 2), ...series("d", "AN.3.C1", 1)]);
    const session = await begin();
    expect(shape(session, ids)).toEqual(["new:a-01", "new:a-02"]);
    const outside = await practise(ids["d-01"]!);

    const result = await t.app.today(student, { feedbackFor: outside });

    expect(result).toMatchObject({ ok: true, session: { currentIndex: 0, feedback: null } });
  });

  test("the feedback of a step answered in the session is returned with its place, to its student only", async () => {
    const ids = await approved(series("a", "AN.1.C1", 2));
    const other = await newStudent("tom@example.test");
    const before = await begin();
    await begin(other);
    await answerStep();

    const result = await t.app.today(student, { feedbackFor: before.current!.id });
    const prying = await t.app.today(other, { feedbackFor: before.current!.id });
    const nonsense = await t.app.today(student, { feedbackFor: "not-an-attempt" });

    expect(result).toMatchObject({
      ok: true,
      session: {
        currentIndex: 1,
        current: { item: { id: ids["a-02"] } },
        feedback: {
          index: 0,
          attempt: { id: before.current!.id, result: { correct: true } },
        },
      },
    });
    expect(prying).toMatchObject({ ok: true, session: { currentIndex: 0, feedback: null } });
    expect(nonsense).toMatchObject({ ok: true, session: { feedback: null } });
  });

  test("an attempt left open before the session with no confidence stated is dropped: the step starts afresh", async () => {
    const ids = await approved([recall("r-1", "AN.1.C1")]);
    await practise(ids["r-1"]!);
    const stale = await t.app.startAttempt(student, ids["r-1"]!);
    if (!stale.ok) throw new Error(stale.reason);
    t.advance(minutes(10));

    const session = await begin();

    expect(session.current).toMatchObject({ item: { id: ids["r-1"] }, confidence: null });
    expect(session.current!.id).not.toBe(stale.attemptId);
    expect(await t.app.attempt(student, stale.attemptId)).toEqual({
      ok: false,
      reason: "not-found",
    });
  });

  test("an attempt whose confidence was stated before the session is kept: a revealed answer cannot be answered afresh", async () => {
    const ids = await approved([recall("r-1", "AN.1.C1")]);
    await practise(ids["r-1"]!);
    const stale = await t.app.startAttempt(student, ids["r-1"]!);
    if (!stale.ok) throw new Error(stale.reason);
    expect(await t.app.stateConfidence(student, stale.attemptId, 1)).toEqual({
      ok: true,
      revealed: "Réponse.",
    });
    t.advance(minutes(10));

    const session = await begin();

    // The same attempt, as it stood: the first confidence, the answer shown.
    expect(session.current).toMatchObject({
      id: stale.attemptId,
      item: { id: ids["r-1"] },
      confidence: 1,
      revealed: "Réponse.",
    });
    expect(await t.app.stateConfidence(student, stale.attemptId, 4)).toEqual({
      ok: false,
      reason: "already-stated",
    });
    t.advance(30_000);
    await t.app.submitAnswer(student, stale.attemptId, { knewIt: true });
    const events = await t.app.myLearningEvents(student);
    // Newest first: the session's answer, with the first confidence and a
    // clock that never stopped, then the earlier practice answer.
    expect(events.ok && events.events.map((event) => [event.confidence, event.durationMs])).toEqual([
      [1, minutes(10) + 30_000],
      [4, 60_000],
    ]);
    expect((await state()).steps.map((step) => step.status)).toEqual(["done"]);
  });

  test("an answer the maths checker cannot read leaves the step to do", async () => {
    await approved([calculation("a-calc", "AN.1.C1"), qcm("b-qcm", "AN.1.C1")]);
    const before = await begin();
    t.mathsChecker.script("2+", "2", "unparseable");
    await t.app.stateConfidence(student, before.current!.id, 3);
    t.advance(minutes(1));

    const refused = await t.app.submitAnswer(student, before.current!.id, { text: "2+" });

    expect(refused).toEqual({ ok: false, reason: "unparseable-answer" });
    const session = await state();
    expect(session.steps.map((step) => step.status)).toEqual(["pending", "pending"]);
    expect(session.currentIndex).toBe(0);
    expect(session.current!.id).toBe(before.current!.id);
  });

  test("an answer given before the session started does not complete a step", async () => {
    const ids = await approved(series("a", "AN.1.C1", 3));
    for (const ref of ["a-01", "a-02", "a-03"]) await practise(ids[ref]!);

    const session = await begin();

    expect(session.steps.map((step) => step.status)).toEqual(["pending", "pending", "pending"]);
  });

  test("a step whose item was withdrawn is skipped, not blocking", async () => {
    const ids = await approved(series("a", "AN.1.C1", 3));
    await begin();
    await t.app.withdrawItem(reviewer, ids["a-01"]!, "Signalé.");

    const session = await state();

    expect(session.steps.map((step) => step.status)).toEqual(["skipped", "pending", "pending"]);
    expect(session.currentIndex).toBe(1);
    expect(session.current!.item.id).toBe(ids["a-02"]);
  });

  test("when every step is done or skipped the session awaits its reflection", async () => {
    const ids = await approved(series("a", "AN.1.C1", 3));
    await begin();
    await answerStep();
    await t.app.withdrawItem(reviewer, ids["a-02"]!, "Signalé.");
    await answerStep();

    const session = await state();

    expect(session.steps.map((step) => step.status)).toEqual(["done", "skipped", "done"]);
    expect(session.currentIndex).toBeNull();
    expect(session.current).toBeNull();
    expect(session.awaitingReflection).toBe(true);
  });

  test("a session with steps left since yesterday is abandoned and a new one composed", async () => {
    const ids = await approved(series("a", "AN.1.C1", 6));
    const yesterday = await begin();
    await answerStep();
    // 9 h in Paris the next day.
    t.advance(days(1));

    const started = await t.app.startToday(student);

    expect(started).toMatchObject({ ok: true, resumed: false });
    const session = await state();
    expect(session.id).not.toBe(yesterday.id);
    expect(shape(session, ids)[0]).toBe("recall:a-01");
    expect(session.steps.every((step) => step.status === "pending")).toBe(true);
    const history = await t.app.todayHistory(student);
    expect(history).toEqual({
      ok: true,
      sessions: [
        {
          id: yesterday.id,
          startedAt: yesterday.startedAt,
          endedAt: null,
          abandoned: true,
          stepsDone: 1,
          stepsPlanned: 6,
          // Nothing had been answered before: nothing could be recalled.
          openedWithRecall: true,
          reflection: null,
        },
      ],
    });
  });

  test("a stale session is not shown either: reading it abandons it", async () => {
    await approved(series("a", "AN.1.C1", 2));
    const yesterday = await begin();
    t.advance(days(1));

    expect(await t.app.today(student)).toEqual({ ok: false, reason: "no-session" });
    const history = await t.app.todayHistory(student);
    expect(history.ok && history.sessions).toMatchObject([{ id: yesterday.id, abandoned: true }]);
  });

  test("a student answering across midnight carries on; an hour after the last answer the session is abandoned", async () => {
    await approved(series("a", "AN.1.C1", 3));
    // From 9 h to 23 h 30 in Paris.
    t.advance(minutes(14 * 60 + 30));
    const first = await begin();
    // 23 h 50: a first answer.
    t.advance(minutes(19.5));
    await answerStep();

    // 0 h 10: twenty minutes after the answer.
    t.advance(minutes(20));
    expect(await t.app.startToday(student)).toEqual({
      ok: true,
      sessionId: first.id,
      resumed: true,
    });
    expect((await state()).currentIndex).toBe(1);
    // 0 h 50: exactly an hour after the answer is not yet more than an hour.
    t.advance(minutes(40));
    expect((await state()).id).toBe(first.id);
    // 0 h 51.
    t.advance(minutes(1));
    const next = await t.app.startToday(student);

    expect(next).toMatchObject({ ok: true, resumed: false });
    expect(next.ok && next.sessionId).not.toBe(first.id);
  });

  test("a session that only awaits its reflection is never abandoned", async () => {
    await approved(series("a", "AN.1.C1", 2));
    const session = await begin();
    await answerAll();
    t.advance(days(3));

    expect(await t.app.startToday(student)).toEqual({
      ok: true,
      sessionId: session.id,
      resumed: true,
    });
    expect((await state()).awaitingReflection).toBe(true);
    expect(await t.app.saveReflection(student, { hardest: "Les suites" })).toEqual({ ok: true });
  });

  test("once a session is ended, the day's session is done: another starts only when asked for", async () => {
    await approved(series("a", "AN.1.C1", 3));
    const first = await begin();
    await answerAll();
    await t.app.saveReflection(student, { hardest: "Les suites", next: "Les limites" });
    t.advance(minutes(5));

    const again = await t.app.startToday(student);
    const shown = await t.app.today(student);

    expect(again).toEqual({ ok: false, reason: "done-today" });
    expect(shown).toMatchObject({
      ok: false,
      reason: "finished-today",
      summary: {
        id: first.id,
        stepsDone: 3,
        stepsPlanned: 3,
        reflection: { hardest: "Les suites", next: "Les limites" },
      },
    });
    const history = await t.app.todayHistory(student);
    expect(history.ok && history.sessions).toHaveLength(1);

    const another = await t.app.startToday(student, { another: true });

    expect(another).toMatchObject({ ok: true, resumed: false });
    expect((await state()).id).not.toBe(first.id);
  });

  test("the next day a new session starts without being asked for, and yesterday's summary is gone", async () => {
    await approved(series("a", "AN.1.C1", 3));
    await begin();
    await answerAll();
    await t.app.saveReflection(student, { hardest: "Les suites" });
    t.advance(days(1));

    expect(await t.app.today(student)).toEqual({ ok: false, reason: "no-session" });
    expect(await t.app.startToday(student)).toMatchObject({ ok: true, resumed: false });
  });

  test("two starts sent at once create one session", async () => {
    await approved(series("a", "AN.1.C1", 2));

    const [one, two] = await Promise.all([
      t.app.startToday(student),
      t.app.startToday(student),
    ]);

    expect(one.ok && two.ok && one.sessionId === two.sessionId).toBe(true);
    expect(one.ok && two.ok && [one.resumed, two.resumed].sort()).toEqual([false, true]);
    expect(await t.app.endToday(student)).toEqual({ ok: true });
    const history = await t.app.todayHistory(student);
    expect(history.ok && history.sessions).toHaveLength(1);
  });
});

describe("ending a session", () => {
  /** Three answered items, then a session of three recall and two new steps. */
  async function sessionWithOpening() {
    const ids = await approved([...series("a", "AN.1.C1", 3), ...series("d", "AN.3.C1", 2)]);
    for (const ref of ["a-01", "a-02", "a-03"]) await practise(ids[ref]!, false);
    const session = await begin();
    expect(session.steps.map((step) => step.phase)).toEqual([
      "recall",
      "recall",
      "recall",
      "new",
      "new",
    ]);
    return session;
  }

  test("the reflection is refused while a step is left", async () => {
    await sessionWithOpening();
    await answerStep();

    expect(await t.app.saveReflection(student, { hardest: "Les suites" })).toEqual({
      ok: false,
      reason: "steps-remaining",
    });
    expect((await state()).awaitingReflection).toBe(false);
  });

  test("the reflection is saved, trimmed, with the session, which ends", async () => {
    const session = await sessionWithOpening();
    await answerAll();
    t.advance(minutes(1));
    const end = new Date(session.startedAt.getTime() + 5 * 30_000 + minutes(1));

    const saved = await t.app.saveReflection(student, {
      hardest: "  Les limites de suites.\n",
      next: " Le théorème des gendarmes ",
    });

    expect(saved).toEqual({ ok: true });
    expect(await t.app.today(student)).toMatchObject({ ok: false, reason: "finished-today" });
    expect(await t.app.todayHistory(student)).toEqual({
      ok: true,
      sessions: [
        {
          id: session.id,
          startedAt: session.startedAt,
          endedAt: end,
          abandoned: false,
          stepsDone: 5,
          stepsPlanned: 5,
          openedWithRecall: true,
          reflection: {
            hardest: "Les limites de suites.",
            next: "Le théorème des gendarmes",
            at: end,
          },
        },
      ],
    });
  });

  test("a skipped step holds back neither the reflection nor an early end", async () => {
    const session = await sessionWithOpening();
    await t.app.withdrawItem(reviewer, session.steps[0]!.itemId, "Signalé.");
    await answerStep();
    await answerStep();
    await t.app.withdrawItem(reviewer, session.steps[4]!.itemId, "Signalé.");
    // The recall steps are behind: one skipped, two done.
    expect((await state()).recallDone).toBe(true);
    await answerStep();

    expect(await t.app.saveReflection(student, { hardest: "Les suites" })).toEqual({ ok: true });
    const history = await t.app.todayHistory(student);
    expect(history.ok && history.sessions[0]).toMatchObject({ stepsDone: 3, stepsPlanned: 5 });
  });

  test("recall steps that were all withdrawn do not hold back an early end", async () => {
    const session = await sessionWithOpening();
    for (const step of session.steps.slice(0, 3)) {
      await t.app.withdrawItem(reviewer, step.itemId, "Signalé.");
    }

    expect(await t.app.endToday(student)).toEqual({ ok: true });
  });

  test("what to review next may be left empty", async () => {
    await sessionWithOpening();
    await answerAll();

    expect(await t.app.saveReflection(student, { hardest: "Rien", next: "   " })).toEqual({
      ok: true,
    });
    const history = await t.app.todayHistory(student);
    expect(history.ok && history.sessions[0]!.reflection).toMatchObject({
      hardest: "Rien",
      next: null,
    });
  });

  test.each([
    ["an empty text", { hardest: "" }, "hardest-required"],
    ["only spaces", { hardest: "  \n " }, "hardest-required"],
    ["no text at all", {}, "hardest-required"],
    ["501 characters", { hardest: "a".repeat(501) }, "hardest-too-long"],
    ["a next step of 501 characters", { hardest: "Les suites", next: "b".repeat(501) }, "next-too-long"],
    ["something that is not a text", { hardest: 12 }, "invalid-reflection"],
    ["a next step that is not a text", { hardest: "Les suites", next: ["x"] }, "invalid-reflection"],
    ["nothing", null, "invalid-reflection"],
  ])("a reflection with %s is refused and the session stays open", async (_name, input, reason) => {
    await sessionWithOpening();
    await answerAll();

    const refused = await t.app.saveReflection(
      student,
      input as unknown as { hardest: string },
    );

    expect(refused).toEqual({ ok: false, reason });
    expect((await state()).awaitingReflection).toBe(true);
  });

  test("texts of exactly 500 characters are accepted", async () => {
    await sessionWithOpening();
    await answerAll();

    expect(
      await t.app.saveReflection(student, {
        hardest: ` ${"é".repeat(500)} `,
        next: "b".repeat(500),
      }),
    ).toEqual({ ok: true });
  });

  test("a second reflection is refused", async () => {
    await sessionWithOpening();
    await answerAll();
    await t.app.saveReflection(student, { hardest: "Les suites" });

    expect(await t.app.saveReflection(student, { hardest: "Autre chose" })).toEqual({
      ok: false,
      reason: "no-session",
    });
    const history = await t.app.todayHistory(student);
    expect(history.ok && history.sessions.map((entry) => entry.reflection?.hardest)).toEqual([
      "Les suites",
    ]);
  });

  test("of two reflections sent at once, one is saved", async () => {
    await sessionWithOpening();
    await answerAll();

    const results = await Promise.all([
      t.app.saveReflection(student, { hardest: "Une" }),
      t.app.saveReflection(student, { hardest: "Deux" }),
    ]);

    expect(results.filter((result) => result.ok)).toHaveLength(1);
    const history = await t.app.todayHistory(student);
    expect(history.ok && history.sessions).toHaveLength(1);
  });

  test("ending early is refused until the opening recall is done", async () => {
    await sessionWithOpening();
    await answerStep();
    await answerStep();

    expect((await state()).recallDone).toBe(false);
    expect(await t.app.endToday(student)).toEqual({ ok: false, reason: "recall-first" });
    expect((await state()).currentIndex).toBe(2);
  });

  test("once the recall steps are done the session can be ended early, without reflection", async () => {
    const session = await sessionWithOpening();
    await answerStep();
    await answerStep();
    await answerStep();
    expect((await state()).recallDone).toBe(true);

    expect(await t.app.endToday(student)).toEqual({ ok: true });

    expect(await t.app.today(student)).toMatchObject({
      ok: false,
      reason: "finished-today",
      summary: { id: session.id, reflection: null },
    });
    expect(await t.app.endToday(student)).toEqual({ ok: false, reason: "no-session" });
    expect(await t.app.todayHistory(student)).toEqual({
      ok: true,
      sessions: [
        {
          id: session.id,
          startedAt: session.startedAt,
          endedAt: new Date(session.startedAt.getTime() + 3 * 30_000),
          abandoned: false,
          stepsDone: 3,
          stepsPlanned: 5,
          openedWithRecall: true,
          reflection: null,
        },
      ],
    });
  });

  test("the history lists the sessions that are over, newest first", async () => {
    const first = await sessionWithOpening();
    await answerAll();
    await t.app.saveReflection(student, { hardest: "Les suites" });
    t.advance(minutes(10));

    const second = await begin(student, { another: true });
    await answerAll();
    await t.app.saveReflection(student, { hardest: "La dérivation" });

    expect(second.id).not.toBe(first.id);
    const history = await t.app.todayHistory(student);
    expect(history.ok && history.sessions.map((entry) => entry.id)).toEqual([
      second.id,
      first.id,
    ]);
  });
});
