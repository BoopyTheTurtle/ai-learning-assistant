import { afterEach, beforeEach, describe, expect, test } from "vitest";
import type { ProfileInput } from "../src/server/app.ts";
import { estimate, stateOf } from "../src/server/learner.ts";
import { createTestApp, days, minutes, signIn, type TestApp } from "./harness.ts";

const ADMIN = "admin@example.test";
const REVIEWER = "prof@example.test";
const KEY = "maths-2019";
const PREMIERE = "maths-premiere-2019";

let t: TestApp;
let admin: string;
let reviewer: string;
let student: string;

const base = {
  subject: "maths-specialite",
  track: "generale",
  boReference: "BO spécial n° 8 du 25 juillet 2019",
  nor: "MENE1921246A",
  sourceUrl: "https://example.test/2019.pdf",
  firstSchoolYear: 2019,
  lastSchoolYear: null,
};

/** A Première text: no Terminale student follows it. */
const premiere = {
  ...base,
  key: PREMIERE,
  level: "premiere",
  title: "Programme de Première",
  nodes: [{ code: "P.1", type: "chapter", wording: "Dérivation en Première" }],
};

/**
 * A small made-up Terminale programme. "Limites" requires "Suites";
 * "Dérivation" requires a chapter of Première; "Calcul intégral" requires
 * "Primitives".
 */
const programme = (changes: Record<string, unknown> = {}) => ({
  ...base,
  key: KEY,
  level: "terminale",
  title: "Programme de 2019",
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
          children: [
            { code: "AN.2.C1", type: "notion", wording: "Limite en l’infini." },
            { code: "AN.2.K1", type: "expected-skill", wording: "Lever une indétermination." },
          ],
        },
        {
          code: "AN.3",
          type: "chapter",
          wording: "Dérivation",
          children: [{ code: "AN.3.C1", type: "notion", wording: "Dérivée seconde." }],
        },
        {
          code: "AN.4",
          type: "chapter",
          wording: "Calcul intégral",
          children: [{ code: "AN.4.C1", type: "notion", wording: "Intégrale d’une fonction." }],
        },
        {
          code: "AN.5",
          type: "chapter",
          wording: "Primitives",
          children: [{ code: "AN.5.C1", type: "notion", wording: "Primitive d’une fonction." }],
        },
      ],
    },
  ],
  // "Primitives" has no question at first: see the tests on locking.
  prerequisites: [
    { node: "AN.2", requires: "AN.1" },
    { node: "AN.3", requires: `${PREMIERE}#P.1` },
    { node: "AN.4", requires: "AN.5" },
  ],
  ...changes,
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

/** Imports and approves questions of one programme; returns their ids by ref. */
async function approved(
  items: ReturnType<typeof question>[],
  key = KEY,
): Promise<Record<string, string>> {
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

/**
 * The student answers one question, rightly or wrongly. A minute passes
 * after each answer, so that answers have an order in time.
 */
async function answer(itemId: string, correct: boolean, session = student) {
  const started = await t.app.startAttempt(session, itemId);
  if (!started.ok) throw new Error(`Start refused: ${started.reason}`);
  await t.app.stateConfidence(session, started.attemptId, 3);
  const graded = await t.app.submitAnswer(session, started.attemptId, {
    text: correct ? "oui" : "non",
  });
  if (!graded.ok) throw new Error(`Answer refused: ${graded.reason}`);
  expect(graded.correct).toBe(correct);
  t.advance(minutes(1));
}

/** The student's progress on the maths programme. */
async function maths(session = student) {
  const result = await t.app.progress(session);
  if (!result.ok) throw new Error(`No progress: ${result.reason}`);
  const subject = result.subjects.find((entry) => entry.subject === "maths-specialite");
  if (!subject) throw new Error("No maths subject");
  return subject;
}

/** The questions most tests answer: one per notion, and one on two notions. */
let items: Record<string, string>;

beforeEach(async () => {
  t = await createTestApp({ firstAdminEmail: ADMIN });
  admin = await signIn(t, ADMIN);
  reviewer = await signIn(t, REVIEWER);
  await t.app.setRole(admin, REVIEWER, "reviewer");
  await publish(premiere);
  await publish(programme());
  items = await approved([
    question("q-c1", ["AN.1.C1"]),
    question("q-c1-bis", ["AN.1.C1"]),
    question("q-c2", ["AN.1.C2"]),
    question("q-both", ["AN.1.C1", "AN.1.C2"]),
    question("q-limites", ["AN.2.C1"]),
    question("q-derivation", ["AN.3.C1"]),
    question("q-integrale", ["AN.4.C1"]),
  ]);
  student = await newStudent("lea@example.test");
});
afterEach(async () => {
  await t.close();
});

describe("mastery from answers", () => {
  test("before any answer every node is untouched, at the prior", async () => {
    const { nodes } = await maths();

    // Uniform prior: alpha 1, beta 1, mastery 1/2, uncertainty 1.
    expect(Object.keys(nodes).sort()).toEqual([
      "AN",
      "AN.1",
      "AN.1.C1",
      "AN.1.C2",
      "AN.2",
      "AN.2.C1",
      "AN.2.K1",
      "AN.3",
      "AN.3.C1",
      "AN.4",
      "AN.4.C1",
      "AN.5",
      "AN.5.C1",
    ]);
    for (const node of Object.values(nodes)) {
      expect(node.state).toBe("untouched");
      expect(node.mastery).toBe(0.5);
      expect(node.uncertainty).toBe(1);
    }
  });

  test("one correct answer raises the notion to 2/3", async () => {
    await answer(items["q-c1"]!, true);

    const { nodes } = await maths();

    // alpha 1 + 1 = 2, beta 1: mastery 2/3.
    // Variance 2·1 / (3² · 4) = 1/18; the prior's is 1/12; so the
    // uncertainty is sqrt(12/18) = sqrt(2/3) = 0.81650.
    expect(nodes["AN.1.C1"]!.mastery).toBeCloseTo(2 / 3, 10);
    expect(nodes["AN.1.C1"]!.uncertainty).toBeCloseTo(0.8164966, 6);
    expect(nodes["AN.1.C1"]!.state).toBe("shaky");
    // Nothing was answered on the other notion.
    expect(nodes["AN.1.C2"]).toMatchObject({ state: "untouched", mastery: 0.5 });
  });

  test("one error lowers the notion to 1/3", async () => {
    await answer(items["q-c1"]!, false);

    const { nodes } = await maths();

    // alpha 1, beta 1 + 1 = 2: mastery 1/3. Same spread as 2/3: sqrt(2/3).
    expect(nodes["AN.1.C1"]!.mastery).toBeCloseTo(1 / 3, 10);
    expect(nodes["AN.1.C1"]!.uncertainty).toBeCloseTo(0.8164966, 6);
    expect(nodes["AN.1.C1"]!.state).toBe("shaky");
  });

  test("recent answers weigh more: the same two answers in the other order give another mastery", async () => {
    const other = await newStudent("tom@example.test");

    // Léa: correct, then wrong. After the first, alpha - 1 = 1. Before the
    // second, it fades to 0.9; the error makes beta - 1 = 1.
    // alpha 1.9, beta 2: mastery 1.9/3.9 = 0.487179.
    await answer(items["q-c1"]!, true);
    await answer(items["q-c1-bis"]!, false);
    // Tom: wrong, then correct. beta - 1 = 1 fades to 0.9; alpha - 1 = 1.
    // alpha 2, beta 1.9: mastery 2/3.9 = 0.512821.
    await answer(items["q-c1"]!, false, other);
    await answer(items["q-c1-bis"]!, true, other);

    expect((await maths()).nodes["AN.1.C1"]!.mastery).toBeCloseTo(0.487179, 6);
    expect((await maths(other)).nodes["AN.1.C1"]!.mastery).toBeCloseTo(0.512821, 6);
  });

  test("a chapter and its theme gather the answers given on their notions", async () => {
    await answer(items["q-c1"]!, true);
    await answer(items["q-c2"]!, false);

    const { nodes } = await maths();

    // Each notion has its own answer.
    expect(nodes["AN.1.C1"]!.mastery).toBeCloseTo(2 / 3, 10);
    expect(nodes["AN.1.C2"]!.mastery).toBeCloseTo(1 / 3, 10);
    // The chapter has both, correct then wrong: 1.9/3.9, as worked above.
    expect(nodes["AN.1"]).toMatchObject({ state: "shaky" });
    expect(nodes["AN.1"]!.mastery).toBeCloseTo(0.487179, 6);
    expect(nodes["AN"]!.mastery).toBeCloseTo(0.487179, 6);
    // The other chapters have none.
    expect(nodes["AN.2"]).toMatchObject({ state: "untouched", mastery: 0.5 });
    expect(nodes["AN.2.C1"]).toMatchObject({ state: "untouched", mastery: 0.5 });
  });

  test("an answer to a question on two notions counts for each, and once for their chapter", async () => {
    await answer(items["q-both"]!, true);

    const { nodes } = await maths();

    // One correct answer everywhere: 2/3. Counted twice, the chapter would
    // stand at 2.9/3.9 = 0.7436.
    expect(nodes["AN.1.C1"]!.mastery).toBeCloseTo(2 / 3, 10);
    expect(nodes["AN.1.C2"]!.mastery).toBeCloseTo(2 / 3, 10);
    expect(nodes["AN.1"]!.mastery).toBeCloseTo(2 / 3, 10);
    expect(nodes["AN"]!.mastery).toBeCloseTo(2 / 3, 10);
  });

  test("an answer to a question on a notion and on its own chapter counts once for the chapter", async () => {
    const extra = await approved([question("q-chapitre", ["AN.1", "AN.1.C1"])]);
    await answer(extra["q-chapitre"]!, true);

    const { nodes } = await maths();

    // One correct answer: 2/3, not 2.9/3.9.
    expect(nodes["AN.1.C1"]!.mastery).toBeCloseTo(2 / 3, 10);
    expect(nodes["AN.1"]!.mastery).toBeCloseTo(2 / 3, 10);
    expect(nodes["AN"]!.mastery).toBeCloseTo(2 / 3, 10);
  });

  test("only the first answer to a question on a Paris calendar day counts", async () => {
    // 9 h in Paris: an error. alpha 1, beta 2: mastery 1/3.
    await answer(items["q-c1"]!, false);
    // The same question again, three times right, the same day: practice.
    for (let count = 0; count < 3; count += 1) await answer(items["q-c1"]!, true);
    // Still at 23 h 30 in Paris.
    t.advance(minutes(14 * 60 + 26));
    await answer(items["q-c1"]!, true);

    let { nodes } = await maths();
    expect(nodes["AN.1.C1"]!.mastery).toBeCloseTo(1 / 3, 10);
    expect(nodes["AN.1"]!.mastery).toBeCloseTo(1 / 3, 10);
    // The answers are recorded all the same.
    const events = await t.app.myLearningEvents(student);
    expect(events.ok && events.events).toHaveLength(5);

    // 0 h 01 in Paris, the next day there, 23 h 01 UTC the same day: it counts.
    // beta - 1 = 1 fades to 0.9; alpha - 1 = 1. 2/3.9 = 0.512821.
    t.advance(minutes(30));
    await answer(items["q-c1"]!, true);
    ({ nodes } = await maths());
    expect(nodes["AN.1.C1"]!.mastery).toBeCloseTo(0.512821, 6);
  });
});

// No operation records a hint or a revealed solution yet, and a test may not
// write tables: these weights alone are checked on the formula itself. This
// is the one exception to testing through the interface; move these tests
// there once the tutor's hint ladder exists.
describe("the weight of an assisted answer", () => {
  const unassisted = { hintLevel: 0, assisted: false, solutionRevealed: false };

  test("a correct answer after a hint counts for half", () => {
    // alpha 1 + 0.5 = 1.5, beta 1: mastery 1.5/2.5 = 0.6.
    expect(
      estimate([{ ...unassisted, correct: true, hintLevel: 1 }]).mastery,
    ).toBeCloseTo(0.6, 10);
    expect(
      estimate([{ ...unassisted, correct: true, assisted: true }]).mastery,
    ).toBeCloseTo(0.6, 10);
  });

  test("a correct answer after the solution was revealed counts for nothing", () => {
    // alpha 1, beta 1: still the prior, 1/2.
    expect(
      estimate([{ ...unassisted, correct: true, solutionRevealed: true }]).mastery,
    ).toBe(0.5);
    // Even when a hint came first.
    expect(
      estimate([
        { correct: true, hintLevel: 2, assisted: true, solutionRevealed: true },
      ]).mastery,
    ).toBe(0.5);
  });

  test("an error counts in full whatever the help", () => {
    // alpha 1, beta 2: mastery 1/3.
    for (const help of [{ hintLevel: 1 }, { assisted: true }, { solutionRevealed: true }]) {
      expect(
        estimate([{ ...unassisted, ...help, correct: false }]).mastery,
      ).toBeCloseTo(1 / 3, 10);
    }
  });

  test("unassisted mastery leaves assisted answers out; mastery keeps them", () => {
    const result = estimate([
      { ...unassisted, correct: true },
      { ...unassisted, correct: true, hintLevel: 1 },
      { ...unassisted, correct: false, solutionRevealed: true },
    ]);

    // All three: alpha - 1 goes 1, then 0.9 + 0.5 = 1.4, then fades to 1.26;
    // beta - 1 = 1. alpha 2.26, beta 2: mastery 2.26/4.26 = 0.530516.
    expect(result.mastery).toBeCloseTo(0.530516, 6);
    // Unassisted: the first answer alone, 2/3.
    expect(result.unassistedMastery).toBeCloseTo(2 / 3, 10);
    expect(result.attempts).toBe(3);
  });
});

describe("the state of a node", () => {
  test("a notion turns solid with the fourth correct answer in a row", async () => {
    // One question, answered right on four days running. alpha - 1 after n
    // correct answers: 1, 1.9, 2.71, 3.439 (each time the earlier sum times
    // 0.9, plus 1). beta stays 1.
    for (let count = 0; count < 3; count += 1) {
      await answer(items["q-c1"]!, true);
      t.advance(days(1));
    }

    // Three: 3.71/4.71 = 0.787686, under 0.8.
    let { nodes } = await maths();
    expect(nodes["AN.1.C1"]!.mastery).toBeCloseTo(0.787686, 6);
    expect(nodes["AN.1.C1"]!.state).toBe("shaky");

    await answer(items["q-c1"]!, true);

    // Four: 4.439/5.439 = 0.816143, past 0.8.
    ({ nodes } = await maths());
    expect(nodes["AN.1.C1"]!.mastery).toBeCloseTo(0.816143, 6);
    expect(nodes["AN.1.C1"]!.state).toBe("solid");
    expect(nodes["AN.1"]!.state).toBe("solid");
    expect(nodes["AN.1.C2"]!.state).toBe("untouched");
  });
  // The decay of 0.9 never lands an answered node on 0.8 exactly, so the
  // threshold itself is checked on the function that names the state.
  test("unassisted mastery of exactly 0.8 is solid; just under is shaky", () => {
    expect(stateOf({ unassistedMastery: 0.8, attempts: 5 }, false)).toBe("solid");
    expect(stateOf({ unassistedMastery: 0.7999, attempts: 5 }, false)).toBe("shaky");
  });

  test("a review that is due shows before solid or shaky", () => {
    expect(stateOf({ unassistedMastery: 0.9, attempts: 5 }, true)).toBe("due");
    expect(stateOf({ unassistedMastery: 0.4, attempts: 5 }, true)).toBe("due");
  });
});

describe("locking by prerequisites", () => {
  const SUITES = { code: "AN.1", wording: "Suites" };

  test("a chapter is locked while its prerequisite is not solid, and everything under it with it", async () => {
    const { nodes } = await maths();

    expect(nodes["AN.2"]).toMatchObject({ locked: true, lockedBy: [SUITES] });
    // Inherited from the chapter.
    expect(nodes["AN.2.C1"]).toMatchObject({ locked: true, lockedBy: [SUITES] });
    expect(nodes["AN.2.K1"]).toMatchObject({ locked: true, lockedBy: [SUITES] });
    // Nothing is required of these.
    for (const code of ["AN", "AN.1", "AN.1.C1", "AN.1.C2"]) {
      expect(nodes[code]).toMatchObject({ locked: false, lockedBy: [] });
    }
  });

  test("a prerequisite from Première cannot be measured and locks nothing", async () => {
    const { nodes } = await maths();

    expect(nodes["AN.3"]).toMatchObject({ locked: false, lockedBy: [] });
    expect(nodes["AN.3.C1"]).toMatchObject({ locked: false, lockedBy: [] });
  });

  test("the fourth correct answer on the prerequisite unlocks the chapter, and a later error does not lock it again", async () => {
    // "Suites" gathers the answers to its four questions: 0.787686 after
    // three correct answers, 0.816143 after four, as worked above.
    for (const ref of ["q-c1", "q-c1-bis", "q-c2"]) await answer(items[ref]!, true);
    let { nodes } = await maths();
    expect(nodes["AN.1"]!.mastery).toBeCloseTo(0.787686, 6);
    expect(nodes["AN.2"]).toMatchObject({ locked: true, lockedBy: [SUITES] });

    await answer(items["q-both"]!, true);
    ({ nodes } = await maths());
    expect(nodes["AN.1"]!.state).toBe("solid");
    for (const code of ["AN.2", "AN.2.C1", "AN.2.K1"]) {
      expect(nodes[code]).toMatchObject({ locked: false, lockedBy: [] });
    }

    // An error the next day: alpha - 1 fades to 3.439 × 0.9 = 3.0951,
    // beta - 1 = 1. 4.0951/6.0951 = 0.671868, under 0.8 again: "Suites"
    // is shaky, but what it once opened stays open.
    t.advance(days(1));
    await answer(items["q-c1"]!, false);
    ({ nodes } = await maths());
    expect(nodes["AN.1"]!.mastery).toBeCloseTo(0.671868, 6);
    expect(nodes["AN.1"]!.state).toBe("shaky");
    for (const code of ["AN.2", "AN.2.C1", "AN.2.K1"]) {
      expect(nodes[code]).toMatchObject({ locked: false, lockedBy: [] });
    }
    expect(await t.app.startNextAttempt(student, "AN.2")).toMatchObject({ ok: true });
  });

  test("the server refuses practice on a locked node, and serves it once unlocked", async () => {
    expect(await t.app.startNextAttempt(student, "AN.2")).toEqual({
      ok: false,
      reason: "locked",
    });
    expect(await t.app.startNextAttempt(student, "AN.2.C1")).toEqual({
      ok: false,
      reason: "locked",
    });

    for (const ref of ["q-c1", "q-c1-bis", "q-c2", "q-both"]) {
      await answer(items[ref]!, true);
    }

    expect(await t.app.startNextAttempt(student, "AN.2")).toMatchObject({
      ok: true,
      item: { id: items["q-limites"] },
    });
  });

  test("a question whose notions are all locked cannot be started; one with an open notion can", async () => {
    const extra = await approved([question("q-mixed", ["AN.1.C1", "AN.2.C1"])]);

    expect(await t.app.startAttempt(student, items["q-limites"]!)).toEqual({
      ok: false,
      reason: "locked",
    });
    expect(await t.app.startAttempt(student, extra["q-mixed"]!)).toMatchObject({ ok: true });
    // Behind a Première prerequisite only: open.
    expect(await t.app.startAttempt(student, items["q-derivation"]!)).toMatchObject({
      ok: true,
    });
  });

  test("practising an open node skips the questions that sit only on locked nodes beneath it", async () => {
    // The theme is open; "Limites" beneath it is locked.
    const served: string[] = [];
    for (;;) {
      const started = await t.app.startNextAttempt(student, "AN");
      if (!started.ok) {
        expect(started.reason).toBe("all-answered-today");
        break;
      }
      served.push(started.item.id);
      await t.app.stateConfidence(student, started.attemptId, 3);
      // Wrong answers: nothing unlocks on the way.
      await t.app.submitAnswer(student, started.attemptId, { text: "non" });
    }

    // In the order of the refs, without q-limites.
    expect(served).toEqual(
      ["q-both", "q-c1", "q-c1-bis", "q-c2", "q-derivation", "q-integrale"].map(
        (ref) => items[ref],
      ),
    );
  });

  const PRIMITIVES = { code: "AN.5", wording: "Primitives" };

  test("a prerequisite with no question to serve cannot be measured and locks nothing, until one is approved", async () => {
    // "Calcul intégral" requires "Primitives", which has no question.
    let { nodes } = await maths();
    for (const code of ["AN.4", "AN.4.C1"]) {
      expect(nodes[code]).toMatchObject({ locked: false, lockedBy: [] });
    }
    expect(await t.app.startNextAttempt(student, "AN.4")).toMatchObject({ ok: true });

    // A question waiting for review is not served: still nothing to measure.
    const pending = await t.app.importItems(admin, {
      programme: KEY,
      items: [question("q-primitive", ["AN.5.C1"])],
    });
    expect(pending).toMatchObject({ ok: true, created: 1 });
    ({ nodes } = await maths());
    expect(nodes["AN.4"]).toMatchObject({ locked: false, lockedBy: [] });

    // Approved: "Primitives" can be measured, and is not solid.
    await approved([question("q-primitive", ["AN.5.C1"])]);
    ({ nodes } = await maths());
    for (const code of ["AN.4", "AN.4.C1"]) {
      expect(nodes[code]).toMatchObject({ locked: true, lockedBy: [PRIMITIVES] });
    }
    expect(await t.app.startNextAttempt(student, "AN.4")).toEqual({
      ok: false,
      reason: "locked",
    });
    expect(await t.app.startAttempt(student, items["q-integrale"]!)).toEqual({
      ok: false,
      reason: "locked",
    });
  });

  test("an attempt opened before its node locked is refused at every step after", async () => {
    const extra = await approved([question("q-integrale-bis", ["AN.4.C1"])]);
    // Open while "Primitives" cannot be measured.
    const first = await t.app.startAttempt(student, items["q-integrale"]!);
    const second = await t.app.startAttempt(student, extra["q-integrale-bis"]!);
    if (!first.ok || !second.ok) throw new Error("refused");
    expect(await t.app.stateConfidence(student, second.attemptId, 3)).toMatchObject({
      ok: true,
    });

    // A question arrives on "Primitives": "Calcul intégral" locks.
    await approved([question("q-primitive", ["AN.5.C1"])]);

    const refused = { ok: false, reason: "not-found" };
    expect(await t.app.attempt(student, first.attemptId)).toEqual(refused);
    expect(await t.app.stateConfidence(student, first.attemptId, 3)).toEqual(refused);
    expect(
      await t.app.submitAnswer(student, second.attemptId, { text: "oui" }),
    ).toEqual(refused);
    // Nothing was recorded.
    expect(await t.app.myLearningEvents(student)).toEqual({ ok: true, events: [] });
    expect((await maths()).nodes["AN.4.C1"]!.state).toBe("untouched");
  });
});

describe("who may read progress", () => {
  test("no one without a session", async () => {
    expect(await t.app.progress(undefined)).toEqual({ ok: false, reason: "not-signed-in" });
    expect(await t.app.progress("not-a-session")).toEqual({
      ok: false,
      reason: "not-signed-in",
    });
  });

  test("not a student without a profile", async () => {
    const newcomer = await signIn(t, "nouveau@example.test");

    expect(await t.app.progress(newcomer)).toEqual({ ok: false, reason: "not-active" });
  });

  test("not a student under 15 whose parent has not confirmed", async () => {
    const locked = await signIn(t, "tom@example.test");
    const signedUp = await t.app.completeProfile(
      locked,
      profile({ birthYear: 2013, parentEmail: "parent@example.test" }),
    );
    expect(signedUp).toEqual({ ok: true, status: "awaiting-parent" });

    expect(await t.app.progress(locked)).toEqual({ ok: false, reason: "not-active" });
  });

  test("not reviewers or admins: they are not students", async () => {
    expect(await t.app.progress(reviewer)).toEqual({ ok: false, reason: "not-active" });
    expect(await t.app.progress(admin)).toEqual({ ok: false, reason: "not-active" });
  });

  test("a student sees their own progress, not another's", async () => {
    const other = await newStudent("tom@example.test");
    await answer(items["q-c1"]!, true);

    expect((await maths()).nodes["AN.1.C1"]!.state).toBe("shaky");
    expect((await maths(other)).nodes["AN.1.C1"]!.state).toBe("untouched");
  });
});

describe("the countdown to the written exam", () => {
  /** A made-up exam spec: the figures are not official. */
  const examSpec = (changes: Record<string, unknown> = {}) => ({
    sessionYear: 2027,
    subject: "maths-specialite",
    coefficient: 16,
    writtenExamDate: "2027-06-16",
    durationMinutes: 240,
    format: "Épreuve écrite",
    calculatorRule: "Selon le sujet",
    ...changes,
  });

  async function saveSpecs(...specs: Record<string, unknown>[]) {
    const saved = await t.app.saveExamSpecs(admin, { specs });
    if (!saved.ok) throw new Error(`Specs refused: ${JSON.stringify(saved)}`);
  }

  test("the coefficient and the date come from the exam spec of the student's session", async () => {
    // Without a spec, nothing is known.
    expect(await maths()).toMatchObject({
      coefficient: null,
      writtenExamDate: null,
      daysToExam: null,
    });

    // Another session's spec is not this student's.
    await saveSpecs(
      examSpec({ sessionYear: 2028, coefficient: 12, writtenExamDate: "2028-06-14" }),
    );
    expect(await maths()).toMatchObject({ coefficient: null, daysToExam: null });

    await saveSpecs(examSpec());
    // The clock reads 18 January 2027, 9 h in Paris. To 16 June: 13 days to
    // 31 January, then 28 + 31 + 30 + 31 for February to May, then 16: 149.
    expect(await maths()).toMatchObject({
      coefficient: 16,
      writtenExamDate: "2027-06-16",
      daysToExam: 149,
    });
  });

  test("days are counted on the Paris calendar: 0 on the day, nothing after it", async () => {
    await saveSpecs(examSpec({ writtenExamDate: "2027-01-19" }));
    const days = async () => (await maths()).daysToExam;

    // 18 January, 9 h in Paris (8 h UTC; Paris is one hour ahead in winter).
    expect(await days()).toBe(1);
    // 23 h 59 in Paris, still the day before.
    t.advance(minutes(14 * 60 + 59));
    expect(await days()).toBe(1);
    // Midnight in Paris, 23 h UTC on the 18th: the day itself.
    t.advance(minutes(1));
    expect(await days()).toBe(0);
    // 23 h 59 in Paris on the day.
    t.advance(minutes(23 * 60 + 59));
    expect(await days()).toBe(0);
    // Midnight: the day after.
    t.advance(minutes(1));
    expect(await days()).toBeNull();
    expect((await maths()).writtenExamDate).toBe("2027-01-19");
  });

  test("in June, Paris is two hours ahead: the day turns at 22 h UTC", async () => {
    await saveSpecs(examSpec());
    // To 15 June 2027, 21 h 59 UTC: 23 h 59 in Paris, the eve of the exam.
    t.advance(Date.parse("2027-06-15T21:59:00Z") - Date.parse("2027-01-18T08:00:00Z"));
    // Sessions do not last five months.
    student = await signIn(t, "lea@example.test");
    expect((await maths()).daysToExam).toBe(1);

    t.advance(minutes(1));
    expect((await maths()).daysToExam).toBe(0);

    // 16 June, 22 h UTC: midnight in Paris, the exam is over.
    t.advance(minutes(24 * 60));
    expect((await maths()).daysToExam).toBeNull();
  });

  test("the notions not yet worked on are counted, and only notions", async () => {
    // Six notions; the expected skill AN.2.K1 and the chapters are not counted.
    expect((await maths()).untouchedNotions).toBe(6);

    await answer(items["q-c1"]!, false);
    expect((await maths()).untouchedNotions).toBe(5);

    // AN.1.C1 again, and AN.1.C2 for the first time.
    await answer(items["q-both"]!, true);
    expect((await maths()).untouchedNotions).toBe(4);
  });

  test("when the exam spec lists what is examinable, only those notions are counted, and the rest is marked", async () => {
    // Without a list, the whole programme is examinable.
    await saveSpecs(examSpec());
    let subject = await maths();
    expect(subject.untouchedNotions).toBe(6);
    expect(Object.values(subject.nodes).every((node) => node.examinable)).toBe(true);

    // The chapter "Suites" and one notion of "Limites".
    await saveSpecs(
      examSpec({ examinable: { programme: KEY, nodes: ["AN.1", "AN.2.C1"] } }),
    );
    subject = await maths();
    // AN.1.C1 and AN.1.C2, under the listed chapter, and AN.2.C1 itself.
    expect(subject.untouchedNotions).toBe(3);
    const examinable = Object.keys(subject.nodes)
      .filter((code) => subject.nodes[code]!.examinable)
      .sort();
    // Listed, under a listed node, or above one.
    expect(examinable).toEqual(["AN", "AN.1", "AN.1.C1", "AN.1.C2", "AN.2", "AN.2.C1"]);

    await answer(items["q-c1"]!, true);
    // A notion that is not examinable does not change the count.
    await answer(items["q-derivation"]!, true);
    expect((await maths()).untouchedNotions).toBe(2);

    // The page names the session the marker speaks of.
    expect(await t.app.progress(student)).toMatchObject({ ok: true, sessionYear: 2027 });
  });
});

describe("the order of the subjects", () => {
  test("highest coefficient first, subjects without a spec last, then by subject", async () => {
    const other = (key: string, subject: string) => ({
      ...base,
      key,
      subject,
      level: "terminale",
      title: `Programme ${key}`,
      nodes: [{ code: "T", type: "theme", wording: "Thème" }],
    });
    await publish(other("pc-2019", "physique-chimie-specialite"));
    await publish(other("expertes-2020", "maths-expertes"));
    await publish(other("dgemc-2020", "dgemc"));
    const session = await newStudent("zoe@example.test", {
      options: ["maths-expertes", "dgemc"],
    });
    const order = async () => {
      const result = await t.app.progress(session);
      if (!result.ok) throw new Error(result.reason);
      return result.subjects.map((subject) => subject.subject);
    };
    const spec = (subject: string, coefficient: number) => ({
      sessionYear: 2027,
      subject,
      coefficient,
      writtenExamDate: null,
      durationMinutes: 240,
      format: "Épreuve écrite",
      calculatorRule: "Selon le sujet",
    });

    // No spec at all: by subject.
    expect(await order()).toEqual([
      "dgemc",
      "maths-expertes",
      "maths-specialite",
      "physique-chimie-specialite",
    ]);

    // Made-up coefficients, to tell the cases apart.
    const saved = await t.app.saveExamSpecs(admin, {
      specs: [
        spec("physique-chimie-specialite", 16),
        spec("maths-specialite", 16),
        spec("maths-expertes", 2.5),
      ],
    });
    expect(saved).toMatchObject({ ok: true });

    expect(await order()).toEqual([
      "maths-specialite",
      "physique-chimie-specialite",
      "maths-expertes",
      "dgemc",
    ]);
  });
});
