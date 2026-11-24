import { afterEach, beforeEach, describe, expect, test } from "vitest";
import type { ErrorType, ProfileInput } from "../src/server/app.ts";
import { percentOf } from "../src/app/errors/labels.ts";
import { calibrationVerdict, defaultErrorType } from "../src/server/errors.ts";
import { createTestApp, days, signIn, type TestApp } from "./harness.ts";

const ADMIN = "admin@example.test";
const REVIEWER = "prof@example.test";
const KEY = "maths-2019";
const PHYSICS = "physique-2019";

let t: TestApp;
let admin: string;
let reviewer: string;
let student: string;
let programmeId: string;

/** A small made-up programme the student follows through the maths spécialité. */
const programme = (changes: Record<string, unknown> = {}) => ({
  key: KEY,
  subject: "maths-specialite",
  track: "generale",
  level: "terminale",
  title: "Programme de 2019",
  boReference: "BO spécial n° 8 du 25 juillet 2019",
  nor: "MENE1921246A",
  sourceUrl: "https://example.test/2019.pdf",
  firstSchoolYear: 2020,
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
            { code: "AN.1.C1", type: "notion", wording: "Suites récurrentes." },
            { code: "AN.1.C2", type: "notion", wording: "Limite d’une suite." },
          ],
        },
        {
          code: "AN.2",
          type: "chapter",
          wording: "Limites des fonctions",
          children: [{ code: "AN.2.C1", type: "notion", wording: "Limite en un point." }],
        },
        {
          code: "AN.3",
          type: "chapter",
          wording: "Continuité",
          children: [{ code: "AN.3.C1", type: "notion", wording: "Fonction continue." }],
        },
      ],
    },
  ],
  // The last chapter waits for a notion with a question of its own.
  prerequisites: [{ node: "AN.3", requires: "AN.2.C1" }],
  ...changes,
});

const physics = () =>
  programme({
    key: PHYSICS,
    subject: "physique-chimie-specialite",
    title: "Physique-chimie de 2019",
    nodes: [
      {
        code: "ME",
        type: "theme",
        wording: "Mouvement",
        children: [{ code: "ME.1", type: "chapter", wording: "Décrire un mouvement" }],
      },
    ],
    prerequisites: [],
  });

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

beforeEach(async () => {
  t = await createTestApp({ firstAdminEmail: ADMIN });
  admin = await signIn(t, ADMIN);
  reviewer = await signIn(t, REVIEWER);
  await t.app.setRole(admin, REVIEWER, "reviewer");
  programmeId = await publish(programme());
  student = await newStudent("lea@example.test");
});
afterEach(async () => {
  await t.close();
});

const credits = {
  source: "Rédaction de l’association",
  licence: "CC BY 4.0",
  attribution: "Association Terminale, 2027",
  pool: "open",
};

type Draft = Record<string, unknown> & { ref: string };

/** A QCM whose right choice is “oui”. */
const qcm = (ref: string, nodes = ["AN.1.C1"]): Draft => ({
  ref,
  nodes,
  type: "qcm",
  ...credits,
  body: { prompt: `Question ${ref}`, choices: ["oui", "non"], correct: 0 },
});

/** A maths short answer whose answer is 2. */
const maths = (ref: string, nodes = ["AN.1.C1"]): Draft => ({
  ref,
  nodes,
  type: "short-answer",
  ...credits,
  body: { prompt: `Calcul ${ref}`, answer: "$2$", accept: { kind: "maths", expected: "2" } },
});

/** A text short answer whose answer is “convergente”. */
const text = (ref: string, nodes = ["AN.1.C1"]): Draft => ({
  ref,
  nodes,
  type: "short-answer",
  ...credits,
  body: {
    prompt: `Vocabulaire ${ref}`,
    answer: "Convergente.",
    accept: { kind: "text", answers: ["convergente"] },
  },
});

const recall = (ref: string, nodes = ["AN.1.C1"]): Draft => ({
  ref,
  nodes,
  type: "recall",
  ...credits,
  body: { prompt: `Rappel ${ref}`, answer: "Réponse." },
});

/** Imports one item, leaves it pending, and returns its id. */
async function imported(draft: Draft, key = KEY, programme = programmeId): Promise<string> {
  const result = await t.app.importItems(admin, { programme: key, items: [draft] });
  if (!result.ok) throw new Error(`Import failed: ${JSON.stringify(result)}`);
  const list = await t.app.listItems(reviewer, { programmeId: programme });
  if (!list.ok) throw new Error(`List failed: ${list.reason}`);
  const found = list.items.find((entry) => entry.ref === draft.ref);
  if (!found) throw new Error(`Item ${draft.ref} was not imported`);
  return found.id;
}

/** Imports one item, has the reviewer approve it, and returns its id. */
async function approved(draft: Draft, key = KEY, programme = programmeId): Promise<string> {
  const id = await imported(draft, key, programme);
  const result = await t.app.reviewItem(reviewer, id, { action: "approve", version: 1 });
  if (!result.ok) throw new Error(`Approval failed: ${JSON.stringify(result)}`);
  return id;
}

type Given = {
  right: boolean;
  confidence?: number;
  /** How long the answer takes, in milliseconds. */
  after?: number;
  session?: string;
};

/**
 * Answers the item, right or wrong, whatever its type, and returns the
 * attempt as the student then sees it.
 */
async function answer(itemId: string, given: Given) {
  const session = given.session ?? student;
  const started = await t.app.startAttempt(session, itemId);
  if (!started.ok) throw new Error(`Start failed: ${started.reason}`);
  const stated = await t.app.stateConfidence(session, started.attemptId, given.confidence ?? 3);
  if (!stated.ok) throw new Error(`Confidence refused: ${stated.reason}`);
  t.advance(given.after ?? 0);
  const body = started.item.body as { choices?: { key: string; text: string }[] };
  const reply =
    started.answerInput === "self-grade"
      ? { knewIt: given.right }
      : started.answerInput === "choice"
        ? {
            key: body.choices!.find((choice) => (choice.text === "oui") === given.right)!.key,
          }
        : started.answerInput === "maths"
          ? { text: given.right ? "2" : "3" }
          : { text: given.right ? "convergente" : "divergente" };
  const graded = await t.app.submitAnswer(session, started.attemptId, reply);
  if (!graded.ok) throw new Error(`Answer refused: ${graded.reason}`);
  if (graded.correct !== given.right) throw new Error("Not graded as intended");
  const seen = await t.app.attempt(session, started.attemptId);
  if (!seen.ok) throw new Error(`Attempt not read: ${seen.reason}`);
  return seen.attempt;
}

/** A wrong answer to the item, typed by the student as the given error. */
async function wrong(itemId: string, type?: ErrorType, session = student) {
  const attempt = await answer(itemId, { right: false, session });
  const eventId = attempt.result!.eventId;
  if (type) {
    expect(await t.app.setErrorType(session, eventId, type)).toEqual({ ok: true });
  }
  return eventId;
}

async function log(session = student) {
  const result = await t.app.errorLog(session);
  if (!result.ok) throw new Error(result.reason);
  return result;
}

describe("one typed entry for each wrong answer", () => {
  test("a wrong answer creates one entry, with a proposed type the student has not chosen yet", async () => {
    const itemId = await approved(qcm("q1"));

    const attempt = await answer(itemId, { right: false });

    expect(attempt.result).toMatchObject({
      correct: false,
      eventId: expect.any(String),
      error: { type: "concept", chosen: false },
    });
    expect(await log()).toEqual({
      ok: true,
      subjects: [
        {
          subject: "maths-specialite",
          total: 1,
          counts: [{ type: "concept", count: 1, confirmed: 0 }],
        },
      ],
      recent: [
        {
          eventId: attempt.result!.eventId,
          itemId,
          subject: "maths-specialite",
          nodes: ["AN.1.C1"],
          type: "concept",
          chosen: false,
          at: new Date("2027-01-18T08:00:00Z"),
        },
      ],
    });
  });
});

/** Imports the drafts in one batch, has each approved, and returns their ids in order. */
async function approvedAll(drafts: Draft[], key = KEY, programme = programmeId) {
  const result = await t.app.importItems(admin, { programme: key, items: drafts });
  if (!result.ok) throw new Error(`Import failed: ${JSON.stringify(result)}`);
  const list = await t.app.listItems(reviewer, { programmeId: programme });
  if (!list.ok) throw new Error(`List failed: ${list.reason}`);
  const ids: string[] = [];
  for (const draft of drafts) {
    const found = list.items.find((entry) => entry.ref === draft.ref)!;
    const reviewed = await t.app.reviewItem(reviewer, found.id, {
      action: "approve",
      version: 1,
    });
    if (!reviewed.ok) throw new Error(`Approval failed: ${JSON.stringify(reviewed)}`);
    ids.push(found.id);
  }
  return ids;
}

const numbered = (count: number, make: (ref: string) => Draft, prefix = "n") =>
  Array.from({ length: count }, (_, index) =>
    make(`${prefix}-${String(index + 1).padStart(2, "0")}`),
  );

describe("the type proposed for a wrong answer", () => {
  test("a correct answer creates no entry", async () => {
    const itemId = await approved(qcm("q1"));

    const attempt = await answer(itemId, { right: true });

    expect(attempt.result).toMatchObject({ correct: true, error: null });
    expect(await log()).toEqual({ ok: true, subjects: [], recent: [] });
  });

  test.each([
    ["a maths short answer", "calculation", maths],
    ["a text short answer", "written-expression", text],
    ["a QCM", "concept", qcm],
    ["a recall question", "concept", recall],
  ] as const)("a wrong answer to %s is put down to %s", async (_name, type, make) => {
    const itemId = await approved(make("i1"));

    const attempt = await answer(itemId, { right: false });

    expect(attempt.result!.error).toEqual({ type, chosen: false });
    expect((await log()).subjects[0]!.counts).toEqual([{ type, count: 1, confirmed: 0 }]);
  });

  test("a wrong answer more than three times slower than the student's median for that type of item is put down to time", async () => {
    const ids = await approvedAll([...numbered(6, qcm), maths("m1")]);
    // Five QCM answers of 10 seconds: the median.
    for (const id of ids.slice(0, 5)) await answer(id, { right: true, after: 10_000 });

    const slow = await answer(ids[5]!, { right: false, after: 30_001 });
    // Another type of item has its own median, and no history here.
    const other = await answer(ids[6]!, { right: false, after: 600_000 });

    expect(slow.result!.error).toEqual({ type: "time", chosen: false });
    expect(other.result!.error).toEqual({ type: "calculation", chosen: false });
  });

  test("exactly three times the median is not put down to time, and neither is a slow answer after four earlier ones", async () => {
    const ids = await approvedAll(numbered(6, qcm));
    for (const id of ids.slice(0, 4)) await answer(id, { right: true, after: 10_000 });

    const early = await answer(ids[4]!, { right: false, after: 60_000 });
    // Five earlier answers now: 10, 10, 10, 10, and 60 seconds. Median 10.
    const onTheLine = await answer(ids[5]!, { right: false, after: 30_000 });

    expect(early.result!.error).toEqual({ type: "concept", chosen: false });
    expect(onTheLine.result!.error).toEqual({ type: "concept", chosen: false });
  });

  // The rule itself, with medians worked by hand.
  test.each([
    // Five earlier answers, median 10 s: over 30 s is time.
    ["choice", 30_001, [10_000, 10_000, 10_000, 10_000, 10_000], "time"],
    ["choice", 30_000, [10_000, 10_000, 10_000, 10_000, 10_000], "concept"],
    // Four earlier answers are not enough, however slow this one is.
    ["choice", 900_000, [10_000, 10_000, 10_000, 10_000], "concept"],
    // Unsorted, odd count: 4, 8, 20, 30, 100 has median 20; three times is 60.
    ["maths", 60_001, [100_000, 4_000, 30_000, 8_000, 20_000], "time"],
    ["maths", 60_000, [100_000, 4_000, 30_000, 8_000, 20_000], "calculation"],
    // Even count: 2, 4, 6, 8, 10, 12 has median 7; three times is 21.
    ["text", 21_001, [12_000, 2_000, 10_000, 4_000, 8_000, 6_000], "time"],
    ["text", 21_000, [12_000, 2_000, 10_000, 4_000, 8_000, 6_000], "written-expression"],
    // Time comes before the kind of answer; the kind decides otherwise.
    ["self-grade", 5_000, [], "concept"],
    ["maths", 5_000, [], "calculation"],
    ["text", 5_000, [], "written-expression"],
  ] as const)(
    "a wrong %s answer of %i ms after %j is %s",
    (answerInput, durationMs, prior, type) => {
      expect(
        defaultErrorType({ answerInput, durationMs, priorDurationsMs: [...prior] }),
      ).toBe(type);
    },
  );

  test("an answer sent twice leaves one entry", async () => {
    const itemId = await approved(recall("r1"));
    const started = await t.app.startAttempt(student, itemId);
    if (!started.ok) throw new Error(started.reason);
    await t.app.stateConfidence(student, started.attemptId, 2);

    await Promise.all([
      t.app.submitAnswer(student, started.attemptId, { knewIt: false }),
      t.app.submitAnswer(student, started.attemptId, { knewIt: false }),
    ]);

    expect((await log()).recent).toHaveLength(1);
  });
});

describe("the student picks the type", () => {
  test("the student changes the proposed type: the entry and the feedback then show their choice", async () => {
    const itemId = await approved(maths("m1"));
    const attempt = await answer(itemId, { right: false });
    const { eventId } = attempt.result!;

    expect(await t.app.setErrorType(student, eventId, "misread-question")).toEqual({
      ok: true,
    });

    const seen = await t.app.attempt(student, attempt.id);
    expect(seen.ok && seen.attempt.result!.error).toEqual({
      type: "misread-question",
      chosen: true,
    });
    expect(await log()).toMatchObject({
      subjects: [{ total: 1, counts: [{ type: "misread-question", count: 1 }] }],
      recent: [{ eventId, type: "misread-question", chosen: true }],
    });
  });

  test("keeping the proposed type is a choice too, and a choice can be changed again", async () => {
    const eventId = await wrong(await approved(maths("m1")), "calculation");

    expect((await log()).recent).toMatchObject([{ type: "calculation", chosen: true }]);
    expect(await t.app.setErrorType(student, eventId, "procedure")).toEqual({ ok: true });
    expect((await log()).recent).toMatchObject([{ type: "procedure", chosen: true }]);
  });

  test.each(["concept", "method-choice", "procedure", "calculation", "misread-question", "written-expression", "time"] as const)(
    "%s is one of the seven types",
    async (type) => {
      const eventId = await wrong(await approved(qcm("q1")));

      expect(await t.app.setErrorType(student, eventId, type)).toEqual({ ok: true });
      expect((await log()).recent[0]!.type).toBe(type);
    },
  );

  test.each(["", "typo", "Concept", "method choice", 3, null, undefined])(
    "%j is not a type: the entry keeps its own",
    async (type) => {
      const eventId = await wrong(await approved(qcm("q1")));

      expect(await t.app.setErrorType(student, eventId, type as string)).toEqual({
        ok: false,
        reason: "invalid-type",
      });
      expect((await log()).recent).toMatchObject([{ type: "concept", chosen: false }]);
    },
  );

  test("a correct answer has no type to set", async () => {
    const attempt = await answer(await approved(qcm("q1")), { right: true });

    expect(await t.app.setErrorType(student, attempt.result!.eventId, "time")).toEqual({
      ok: false,
      reason: "not-found",
    });
    expect(await log()).toMatchObject({ subjects: [], recent: [] });
  });

  test("another student's entry is not mine to change, nor to read", async () => {
    const itemId = await approved(qcm("q1"));
    const eventId = await wrong(itemId);
    const other = await newStudent("tom@example.test");

    expect(await t.app.setErrorType(other, eventId, "time")).toEqual({
      ok: false,
      reason: "not-found",
    });
    expect(await log(other)).toEqual({ ok: true, subjects: [], recent: [] });
    expect((await log()).recent).toMatchObject([{ type: "concept", chosen: false }]);
  });

  test("an unknown or malformed event finds nothing", async () => {
    for (const id of ["00000000-0000-4000-8000-000000000000", "nope", "", 12, null]) {
      expect(await t.app.setErrorType(student, id as string, "time")).toEqual({
        ok: false,
        reason: "not-found",
      });
    }
  });

  test("only an active student has an error log", async () => {
    const eventId = await wrong(await approved(qcm("q1")));
    const newcomer = await signIn(t, "nouveau@example.test");

    for (const [session, reason] of [
      [undefined, "not-signed-in"],
      ["not-a-session", "not-signed-in"],
      [newcomer, "not-active"],
      [reviewer, "not-active"],
    ] as const) {
      const refused = { ok: false, reason };
      expect(await t.app.setErrorType(session, eventId, "time")).toEqual(refused);
      expect(await t.app.errorLog(session)).toEqual(refused);
      expect(await t.app.targetedSet(session, "maths-specialite")).toEqual(refused);
      expect(await t.app.calibration(session)).toEqual(refused);
    }
    expect((await log()).recent).toMatchObject([{ type: "concept", chosen: false }]);
  });
});

describe("the error log", () => {
  test("the types of each subject are ranked by frequency, ties in the order of the seven types", async () => {
    const physicsId = await publish(physics());
    const ids = await approvedAll(numbered(6, qcm));
    const [p1, p2] = await approvedAll(
      [qcm("p-1", ["ME.1"]), qcm("p-2", ["ME.1"])],
      PHYSICS,
      physicsId,
    );
    // Maths: two of time, two of procedure, one of concept, one of calculation.
    await wrong(ids[0]!, "time");
    await wrong(ids[1]!, "procedure");
    await wrong(ids[2]!, "calculation");
    await wrong(ids[3]!, "time");
    await wrong(ids[4]!, "procedure");
    await wrong(ids[5]!, "concept");
    // Physics: one of written expression, one of method choice.
    await wrong(p1!, "written-expression");
    await wrong(p2!, "method-choice");

    expect((await log()).subjects).toEqual([
      {
        subject: "maths-specialite",
        total: 6,
        counts: [
          { type: "procedure", count: 2, confirmed: 2 },
          { type: "time", count: 2, confirmed: 2 },
          { type: "concept", count: 1, confirmed: 1 },
          { type: "calculation", count: 1, confirmed: 1 },
        ],
      },
      {
        subject: "physique-chimie-specialite",
        total: 2,
        counts: [
          { type: "method-choice", count: 1, confirmed: 1 },
          { type: "written-expression", count: 1, confirmed: 1 },
        ],
      },
    ]);
  });

  test("each type says how many of its entries the student confirmed, and how many are still the proposed default", async () => {
    const ids = await approvedAll(numbered(4, maths));
    // Three proposed as calculation: one confirmed, two left as proposed.
    // A fourth moved to another type by the student.
    await wrong(ids[0]!, "calculation");
    await wrong(ids[1]!);
    await wrong(ids[2]!);
    await wrong(ids[3]!, "misread-question");

    expect((await log()).subjects[0]!.counts).toEqual([
      { type: "calculation", count: 3, confirmed: 1 },
      { type: "misread-question", count: 1, confirmed: 1 },
    ]);
  });

  test("the recent entries come newest first, each with its item, its nodes, its type, and its date", async () => {
    const [first, second] = await approvedAll([
      qcm("q1", ["AN.1.C1", "AN.1.C2"]),
      maths("m1", ["AN.2.C1"]),
    ]);
    const a = await wrong(first!);
    t.advance(days(1));
    const b = await wrong(second!);

    expect((await log()).recent).toEqual([
      {
        eventId: b,
        itemId: second,
        subject: "maths-specialite",
        nodes: ["AN.2.C1"],
        type: "calculation",
        chosen: false,
        at: new Date("2027-01-19T08:00:00Z"),
      },
      {
        eventId: a,
        itemId: first,
        subject: "maths-specialite",
        nodes: ["AN.1.C1", "AN.1.C2"],
        type: "concept",
        chosen: false,
        at: new Date("2027-01-18T08:00:00Z"),
      },
    ]);
  });

  test("the log lists the twenty most recent entries and counts them all", async () => {
    const ids = await approvedAll(numbered(21, recall));
    const eventIds: string[] = [];
    for (const id of ids) {
      eventIds.push(await wrong(id));
      t.advance(1000);
    }

    const result = await log();

    expect(result.subjects).toMatchObject([{ total: 21 }]);
    expect(result.recent.map((entry) => entry.eventId)).toEqual(
      eventIds.slice(1).reverse(),
    );
  });
});

describe("the targeted set", () => {
  const set = async (subject = "maths-specialite") => t.app.targetedSet(student, subject);

  test("without an error in the subject there is no set, and the reason says so", async () => {
    await approved(qcm("q1"));

    expect(await set()).toEqual({ ok: false, reason: "no-errors" });
    expect(await set("physique-chimie-specialite")).toEqual({
      ok: false,
      reason: "no-errors",
    });
    for (const subject of ["nope", "", 3, null]) {
      expect(await set(subject as string)).toEqual({
        ok: false,
        reason: "unknown-subject",
      });
    }
  });

  test("the set holds the items of the nodes where the top error type occurred: the missed ones first, most recent error first, then the others not answered correctly in the last seven days", async () => {
    const [m1, m2, o1, o2, o3, x1, withdrawn] = await approvedAll([
      maths("t-m1", ["AN.1.C1"]),
      maths("t-m2", ["AN.1.C2"]),
      qcm("t-o1", ["AN.1.C1"]),
      qcm("t-o2", ["AN.1.C1"]),
      qcm("t-o3", ["AN.1.C2"]),
      qcm("t-x1", ["AN.2.C1"]),
      qcm("t-w1", ["AN.1.C1"]),
    ]);
    // Never served: one still pending, one that is not a question.
    await imported(qcm("t-p1", ["AN.1.C1"]));
    await approved({
      ref: "t-s1",
      nodes: ["AN.1.C1"],
      type: "summary",
      ...credits,
      body: { text: "Fiche." },
    });
    await t.app.withdrawItem(reviewer, withdrawn!, "Doublon");

    // 18 January: o2 answered correctly. 25 January: o3 too.
    await answer(o2!, { right: true });
    t.advance(days(7));
    await answer(o3!, { right: true });
    // 26 January: two errors of procedure, on m2 then on m1, and one of
    // concept on another node.
    t.advance(days(1));
    await wrong(m2!, "procedure");
    t.advance(60_000);
    await wrong(m1!, "procedure");
    await wrong(x1!, "concept");

    expect(await set()).toEqual({
      ok: true,
      type: "procedure",
      items: [
        { itemId: m1, nodes: ["AN.1.C1"], missed: true, answeredToday: true },
        { itemId: m2, nodes: ["AN.1.C2"], missed: true, answeredToday: true },
        { itemId: o1, nodes: ["AN.1.C1"], missed: false, answeredToday: false },
        // Correct eight days ago: back in the set. o3, correct yesterday, is not.
        { itemId: o2, nodes: ["AN.1.C1"], missed: false, answeredToday: false },
      ],
    });

    // The next day nothing of the set has been answered that day.
    t.advance(days(1));
    const tomorrow = await set();
    expect(tomorrow.ok && tomorrow.items.map((item) => item.answeredToday)).toEqual([
      false,
      false,
      false,
      false,
    ]);
  });

  test("a tie between two types goes to the first of the seven, and only its nodes count", async () => {
    const [a, b] = await approvedAll([qcm("a", ["AN.1.C1"]), qcm("b", ["AN.2.C1"])]);
    await wrong(a!, "time");
    await wrong(b!, "concept");

    expect(await set()).toEqual({
      ok: true,
      type: "concept",
      items: [{ itemId: b, nodes: ["AN.2.C1"], missed: true, answeredToday: true }],
    });
  });

  test("the set stops at ten items; once one of them is answered correctly, the eleventh comes within reach", async () => {
    const ids = await approvedAll(numbered(12, qcm));
    await wrong(ids[11]!);

    const result = await set();

    expect(result.ok && result.items.map((item) => item.itemId)).toEqual([
      ids[11],
      ...ids.slice(0, 9),
    ]);

    await answer(ids[0]!, { right: true });

    const after = await set();
    expect(after.ok && after.items.map((item) => item.itemId)).toEqual([
      ids[11],
      ...ids.slice(1, 10),
    ]);
  });

  test("a missed item leaves the set once it is answered correctly after its last error, and returns with a new error", async () => {
    const [a, b] = await approvedAll([qcm("a"), qcm("b")]);
    await wrong(a!);
    t.advance(60_000);
    await wrong(b!);
    t.advance(60_000);

    await answer(a!, { right: true });

    // Answered correctly since: no longer missed, and too recent to return
    // as another item of the node.
    expect(await set()).toEqual({
      ok: true,
      type: "concept",
      items: [{ itemId: b, nodes: ["AN.1.C1"], missed: true, answeredToday: true }],
    });

    t.advance(60_000);
    await wrong(a!);
    const again = await set();
    expect(again.ok && again.items.map((item) => [item.itemId, item.missed])).toEqual([
      [a, true],
      [b, true],
    ]);
  });

  test("answers written at the same instant count in the order they were written: the last error first, and a correct answer after the error clears it", async () => {
    // Eight questions, so that no chance order of the events' ids passes.
    const ids = await approvedAll(numbered(8, qcm));
    // The clock does not move from here on.
    for (const id of ids) await wrong(id);

    const first = await set();
    expect(first.ok && first.items.map((item) => [item.itemId, item.missed])).toEqual(
      [...ids].reverse().map((id) => [id, true]),
    );
    const listed = await log();
    expect(listed.recent.map((entry) => entry.itemId)).toEqual([...ids].reverse());

    // Right, after the error: no longer missed, and too recent to return.
    await answer(ids[7]!, { right: true });
    const second = await set();
    expect(second.ok && second.items.map((item) => item.itemId)).toEqual(
      ids.slice(0, 7).reverse(),
    );

    // Right, then wrong again: missed, and now the most recent error.
    await answer(ids[0]!, { right: true });
    await wrong(ids[0]!);
    const third = await set();
    expect(third.ok && third.items.map((item) => [item.itemId, item.missed])).toEqual(
      [ids[0]!, ...ids.slice(1, 7).reverse()].map((id) => [id, true]),
    );
  });

  test("when the most frequent type has nothing left to serve, the set is made for the next type that has", async () => {
    const [p1, p2, c1] = await approvedAll([
      qcm("p1", ["AN.1.C1"]),
      qcm("p2", ["AN.1.C1"]),
      qcm("c1", ["AN.2.C1"]),
    ]);
    await wrong(p1!, "procedure");
    await wrong(p2!, "procedure");
    await wrong(c1!, "time");
    expect(await set()).toMatchObject({ ok: true, type: "procedure" });

    // Both items of the notion are pulled by a reviewer.
    await t.app.withdrawItem(reviewer, p1!, "Erreur");
    await t.app.withdrawItem(reviewer, p2!, "Erreur");

    expect(await set()).toEqual({
      ok: true,
      type: "time",
      items: [{ itemId: c1, nodes: ["AN.2.C1"], missed: true, answeredToday: true }],
    });

    // With nothing to serve for any type, the set is empty under the top type.
    await t.app.withdrawItem(reviewer, c1!, "Erreur");
    expect(await set()).toEqual({ ok: true, type: "procedure", items: [] });
  });

  test("an item whose node is now locked is left out of the set", async () => {
    // AN.3 waits for AN.2.C1, which has no question yet: the chapter is open.
    const itemId = await approved(qcm("k1", ["AN.3.C1"]));
    await wrong(itemId);
    expect(await set()).toMatchObject({ ok: true, items: [{ itemId }] });

    // A question arrives on the prerequisite: the chapter now waits for it.
    await approved(qcm("pre", ["AN.2.C1"]));

    expect(await set()).toEqual({ ok: true, type: "concept", items: [] });
  });

  test("the set of one subject holds nothing of another", async () => {
    const physicsId = await publish(physics());
    const itemId = await approved(qcm("q1"));
    const physicsItem = await approved(qcm("p-1", ["ME.1"]), PHYSICS, physicsId);
    await wrong(itemId, "procedure");
    await wrong(physicsItem, "time");

    expect(await set("physique-chimie-specialite")).toEqual({
      ok: true,
      type: "time",
      items: [{ itemId: physicsItem, nodes: ["ME.1"], missed: true, answeredToday: true }],
    });
    expect(await set()).toMatchObject({ type: "procedure", items: [{ itemId }] });
  });

  test("each item of the set is started through the usual attempt", async () => {
    const itemId = await approved(qcm("q1"));
    await wrong(itemId);
    const result = await set();
    if (!result.ok) throw new Error(result.reason);

    expect(await t.app.startAttempt(student, result.items[0]!.itemId)).toMatchObject({
      ok: true,
      answerInput: "choice",
    });
  });
});

describe("calibration", () => {
  // The rule on its own, at the edges of each threshold.
  test.each([
    // "Certain": overconfident under 80%, from ten answers.
    [4, 10, 7, "overconfident"],
    [4, 10, 8, "calibrated"],
    [4, 9, 0, "not-enough-data"],
    [4, 15, 11, "overconfident"],
    [4, 15, 12, "calibrated"],
    // "Assez sûr": overconfident under 60%.
    [3, 10, 5, "overconfident"],
    [3, 10, 6, "calibrated"],
    [3, 9, 5, "not-enough-data"],
    [3, 10, 10, "calibrated"],
    // "Pas sûr" and "je ne sais pas": underconfident over 80%.
    [2, 10, 9, "underconfident"],
    [2, 10, 8, "calibrated"],
    [2, 9, 9, "not-enough-data"],
    [1, 10, 9, "underconfident"],
    [1, 10, 8, "calibrated"],
    [1, 10, 0, "calibrated"],
    [1, 0, 0, "not-enough-data"],
  ] as const)(
    "at confidence %i, %i answers with %i correct is %s",
    (confidence, answers, correct, verdict) => {
      expect(calibrationVerdict(confidence, answers, correct)).toBe(verdict);
    },
  );

  test("a student who has answered nothing has an empty table", async () => {
    expect(await t.app.calibration(student)).toEqual({
      ok: true,
      levels: [1, 2, 3, 4].map((confidence) => ({
        confidence,
        answers: 0,
        correct: 0,
        share: null,
        verdict: "not-enough-data",
      })),
    });
  });

  test("each level shows its answers and its share correct; ten answers at “certain” with seven correct is overconfident", async () => {
    const ids = await approvedAll(numbered(13, recall));
    // Ten answers at “certain”: seven right, three wrong.
    for (const [index, id] of ids.slice(0, 10).entries()) {
      await answer(id, { right: index < 7, confidence: 4 });
    }
    // Two at “je ne sais pas”, both right; one at “assez sûr”, wrong.
    await answer(ids[10]!, { right: true, confidence: 1 });
    await answer(ids[11]!, { right: true, confidence: 1 });
    await answer(ids[12]!, { right: false, confidence: 3 });

    expect(await t.app.calibration(student)).toEqual({
      ok: true,
      levels: [
        { confidence: 1, answers: 2, correct: 2, share: 1, verdict: "not-enough-data" },
        { confidence: 2, answers: 0, correct: 0, share: null, verdict: "not-enough-data" },
        { confidence: 3, answers: 1, correct: 0, share: 0, verdict: "not-enough-data" },
        { confidence: 4, answers: 10, correct: 7, share: 0.7, verdict: "overconfident" },
      ],
    });
  });

  test("ten answers at “pas sûr” with nine correct is underconfident, and another student's answers are not counted", async () => {
    const ids = await approvedAll(numbered(10, recall));
    for (const [index, id] of ids.entries()) {
      await answer(id, { right: index < 9, confidence: 2 });
    }
    const other = await newStudent("tom@example.test");
    await answer(ids[0]!, { right: false, confidence: 2, session: other });

    const mine = await t.app.calibration(student);

    expect(mine.ok && mine.levels[1]).toEqual({
      confidence: 2,
      answers: 10,
      correct: 9,
      share: 0.9,
      verdict: "underconfident",
    });
  });

  test("of two answers to a question written at the same instant, the first written is the first of the day", async () => {
    // Eight questions, so that no chance order of the events' ids passes.
    const ids = await approvedAll(numbered(8, qcm));
    // The clock does not move: each question is missed at “pas sûr”, then
    // redone at “certain” once the solution was shown.
    for (const id of ids) {
      await answer(id, { right: false, confidence: 2 });
      await answer(id, { right: true, confidence: 4 });
    }

    const table = await t.app.calibration(student);
    expect(table.ok && table.levels.map((level) => [level.answers, level.correct])).toEqual([
      [0, 0],
      [8, 0],
      [0, 0],
      [0, 0],
    ]);
    // The listing gives them newest first, in the order written.
    const listed = await t.app.myLearningEvents(student);
    expect(listed.ok && listed.events.map((event) => [event.itemId, event.correct])).toEqual(
      [...ids].reverse().flatMap((id) => [
        [id, true],
        [id, false],
      ]),
    );
  });

  test("only the first answer to a question on a day counts: redoing it at “certain” after seeing the solution changes nothing", async () => {
    const itemId = await approved(qcm("q1"));
    await answer(itemId, { right: false, confidence: 2 });
    const first = await t.app.calibration(student);

    // The solution was shown; the student answers again, sure this time.
    await answer(itemId, { right: true, confidence: 4 });
    await answer(itemId, { right: true, confidence: 4 });

    expect(await t.app.calibration(student)).toEqual(first);
    expect(first.ok && first.levels.map((level) => [level.answers, level.correct])).toEqual([
      [0, 0],
      [1, 0],
      [0, 0],
      [0, 0],
    ]);

    // The next day is another day: its first answer counts.
    t.advance(days(1));
    await answer(itemId, { right: true, confidence: 4 });
    const next = await t.app.calibration(student);
    expect(next.ok && next.levels.map((level) => [level.answers, level.correct])).toEqual([
      [0, 0],
      [1, 0],
      [0, 0],
      [1, 1],
    ]);
  });

  // The share as the table prints it: one decimal, a French comma.
  test.each([
    [39, 49, "79,6 %"],
    [8, 10, "80,0 %"],
    [7, 10, "70,0 %"],
    [0, 3, "0,0 %"],
    [3, 3, "100,0 %"],
    [1, 3, "33,3 %"],
    [2, 3, "66,7 %"],
    [0, 0, "—"],
  ])("%i correct of %i reads %s", (correct, answers, shown) => {
    expect(percentOf(correct, answers)).toBe(shown);
  });

  test("a completed chain, which has no confidence, is left out of calibration", async () => {
    const chainId = await approved({
      ref: "chaine",
      nodes: ["AN.1.C1"],
      type: "chain",
      ...credits,
      body: {
        title: "Une chaîne",
        stages: [
          { kind: "worked", statement: "S", steps: [{ text: "Un", expected: "1" }] },
          {
            kind: "half",
            statement: "S",
            steps: [
              { text: "Un", expected: "1", given: true },
              { text: "Deux", expected: "2" },
            ],
          },
          { kind: "solo", statement: "S", steps: [{ text: "Trois", expected: "3" }] },
        ],
      },
    });
    const started = await t.app.startChain(student, chainId);
    if (!started.ok) throw new Error(started.reason);
    await t.app.advanceChain(student, started.chainAttemptId);
    await t.app.proposeStep(student, started.chainAttemptId, "2");
    await t.app.advanceChain(student, started.chainAttemptId);
    expect(await t.app.proposeStep(student, started.chainAttemptId, "3")).toMatchObject({
      completed: true,
    });
    const events = await t.app.myLearningEvents(student);
    expect(events.ok && events.events).toHaveLength(1);

    const result = await t.app.calibration(student);

    expect(result.ok && result.levels.map((level) => level.answers)).toEqual([0, 0, 0, 0]);
    // Nor does a chain, always completed, ever enter the error log.
    expect(await log()).toEqual({ ok: true, subjects: [], recent: [] });
  });
});
