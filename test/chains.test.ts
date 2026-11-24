import { afterEach, beforeEach, describe, expect, test } from "vitest";
import type { ChainView, ProfileInput } from "../src/server/app.ts";
import { createTestApp, days, minutes, signIn, type TestApp } from "./harness.ts";

const ADMIN = "admin@example.test";
const REVIEWER = "prof@example.test";
const KEY = "maths-2019";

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
      ],
    },
  ],
  prerequisites: [{ node: "AN.2", requires: "AN.1.C2" }],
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

// The suite u(n+1) = 2 u(n) + 1, from three starting values. Worked by hand:
// from 1: 3, 7. From 2: 5, 11, 23. From 3: 7, 15, 31.
const chainBody = {
  title: "Calculer les termes d’une suite récurrente",
  stages: [
    {
      kind: "worked",
      statement: "$u_0 = 1$ et $u_{n+1} = 2u_n + 1$. Calcule $u_2$.",
      steps: [
        { text: "$u_1 = 2 \\times 1 + 1 = 3$", expected: "3" },
        { text: "$u_2 = 2 \\times 3 + 1 = 7$", expected: "7" },
      ],
    },
    {
      kind: "half",
      statement: "$u_0 = 2$ et $u_{n+1} = 2u_n + 1$. Calcule $u_3$.",
      steps: [
        { text: "$u_1 = 2 \\times 2 + 1 = 5$", expected: "5", given: true },
        { text: "$u_2 = 2 \\times 5 + 1 = 11$", expected: "11" },
        { text: "$u_3 = 2 \\times 11 + 1 = 23$", expected: "23" },
      ],
    },
    {
      kind: "solo",
      statement: "$u_0 = 3$ et $u_{n+1} = 2u_n + 1$. Calcule $u_3$.",
      steps: [
        { text: "$u_1 = 2 \\times 3 + 1 = 7$", expected: "7" },
        { text: "$u_2 = 2 \\times 7 + 1 = 15$", expected: "15" },
        { text: "$u_3 = 2 \\times 15 + 1 = 31$", expected: "31" },
      ],
    },
  ],
};

const chainDraft = {
  ref: "suites-chaine-1",
  nodes: ["AN.1.C1"],
  type: "chain",
  ...credits,
  body: chainBody,
};

const mathsDraft = {
  ref: "suites-maths-1",
  nodes: ["AN.1.C1"],
  type: "short-answer",
  ...credits,
  body: {
    prompt: "Calcule la limite de $\\frac{2n+1}{n}$.",
    answer: "$2$",
    accept: { kind: "maths", expected: "2" },
  },
};

type Draft = Record<string, unknown> & { ref: string };

/** Imports one item, leaves it pending, and returns its id. */
async function imported(draft: Draft, key = KEY, programme = programmeId): Promise<string> {
  const result = await t.app.importItems(admin, { programme: key, items: [draft] });
  if (!result.ok) throw new Error(`Import failed: ${JSON.stringify(result)}`);
  const list = await t.app.listItems(reviewer, { programmeId: programme });
  if (!list.ok) throw new Error(`List failed: ${list.reason}`);
  const found = list.items.find((entry) => entry.ref === draft.ref);
  if (!found) throw new Error(`Item ${draft.ref} was not imported`);
  // The draft checks asked the maths checker about the item: the tests
  // below count what a student's answers ask.
  t.mathsChecker.calls.length = 0;
  return found.id;
}

/** Imports one item, has the reviewer approve it, and returns its id. */
async function approved(draft: Draft, key = KEY, programme = programmeId): Promise<string> {
  const id = await imported(draft, key, programme);
  // These fixtures reuse one question under several refs: kept knowingly.
  const result = await t.app.reviewItem(reviewer, id, {
    action: "approve",
    version: 1,
    confirmDuplicate: true,
  });
  if (!result.ok) throw new Error(`Approval failed: ${JSON.stringify(result)}`);
  return id;
}

/** Starts the chain for the student and returns the chain attempt's id. */
async function started(itemId: string, session = student): Promise<string> {
  const result = await t.app.startChain(session, itemId);
  if (!result.ok) throw new Error(`Start failed: ${result.reason}`);
  return result.chainAttemptId;
}

async function view(chainAttemptId: string, session = student): Promise<ChainView> {
  const result = await t.app.chain(session, chainAttemptId);
  if (!result.ok) throw new Error(`Chain not read: ${result.reason}`);
  return result.chain;
}

/** Proposes each text in turn and expects each to be accepted. */
async function propose(chainAttemptId: string, ...texts: string[]) {
  for (const text of texts) {
    const result = await t.app.proposeStep(student, chainAttemptId, text);
    if (!result.ok || !result.accepted) {
      throw new Error(`"${text}" was not accepted: ${JSON.stringify(result)}`);
    }
  }
}

/** A chain attempt brought to the start of its half-worked stage. */
async function atHalf(itemId: string): Promise<string> {
  const id = await started(itemId);
  expect(await t.app.advanceChain(student, id)).toEqual({ ok: true, stage: "half" });
  return id;
}

/** A chain attempt brought to the start of its solo stage, without an error. */
async function atSolo(itemId: string): Promise<string> {
  const id = await atHalf(itemId);
  await propose(id, "11", "23");
  expect(await t.app.advanceChain(student, id)).toEqual({ ok: true, stage: "solo" });
  return id;
}

async function events(session = student) {
  const result = await t.app.myLearningEvents(session);
  if (!result.ok) throw new Error(result.reason);
  return result.events;
}

describe("the three stages, in order", () => {
  test("a started chain shows its worked example whole, and nothing of the stages to come", async () => {
    const itemId = await approved(chainDraft);

    const start = await t.app.startChain(student, itemId);

    expect(start).toEqual({ ok: true, chainAttemptId: expect.any(String), resumed: false });
    const chain = await view((start as { chainAttemptId: string }).chainAttemptId);
    expect(chain).toEqual({
      id: (start as { chainAttemptId: string }).chainAttemptId,
      item: {
        id: itemId,
        version: 1,
        title: "Calculer les termes d’une suite récurrente",
        teacherChecked: true,
        source: "Rédaction de l’association",
        licence: "CC BY 4.0",
        attribution: "Association Terminale, 2027",
      },
      stages: [
        {
          kind: "worked",
          statement: "$u_0 = 1$ et $u_{n+1} = 2u_n + 1$. Calcule $u_2$.",
          steps: [
            { status: "shown", text: "$u_1 = 2 \\times 1 + 1 = 3$", expected: "3" },
            { status: "shown", text: "$u_2 = 2 \\times 3 + 1 = 7$", expected: "7" },
          ],
          complete: true,
        },
      ],
      current: null,
      completed: false,
      flagged: false,
      solutionRevealed: false,
      wrongProposals: 0,
    });
  });
});

describe("the half-worked stage", () => {
  test("leaving the worked example shows the given steps and the place of those to find, without their answers", async () => {
    const id = await atHalf(await approved(chainDraft));

    const chain = await view(id);

    expect(chain.stages.map((stage) => stage.kind)).toEqual(["worked", "half"]);
    expect(chain.stages[1]).toEqual({
      kind: "half",
      statement: "$u_0 = 2$ et $u_{n+1} = 2u_n + 1$. Calcule $u_3$.",
      steps: [
        { status: "given", text: "$u_1 = 2 \\times 2 + 1 = 5$" },
        { status: "current" },
        { status: "pending" },
      ],
      complete: false,
    });
    expect(chain.current).toEqual({
      stage: "half",
      step: 1,
      wrongProposals: 0,
      canReveal: false,
    });
    // Neither the steps to find nor anything of the solo stage.
    expect(JSON.stringify(chain.stages)).not.toMatch(/11|23|15|31/);
  });

  test("a proposal equivalent to the expected expression confirms the step, which then shows its official text", async () => {
    const id = await atHalf(await approved(chainDraft));
    t.mathsChecker.script("5+6", "11", "equivalent");

    const result = await t.app.proposeStep(student, id, "5+6");

    expect(result).toEqual({
      ok: true,
      accepted: true,
      covered: 0,
      stageComplete: false,
      completed: false,
    });
    // Checked through the maths checker against the current step.
    expect(t.mathsChecker.calls).toEqual([{ student: "5+6", expected: "11" }]);
    const chain = await view(id);
    expect(chain.stages[1]!.steps).toEqual([
      { status: "given", text: "$u_1 = 2 \\times 2 + 1 = 5$" },
      { status: "confirmed", text: "$u_2 = 2 \\times 5 + 1 = 11$", expected: "11" },
      { status: "current" },
    ]);
    expect(chain.current).toMatchObject({ stage: "half", step: 2 });
  });

  test("a wrong proposal names the current step as the first wrong one, gives no correction, and moves nothing", async () => {
    const id = await atHalf(await approved(chainDraft));

    const result = await t.app.proposeStep(student, id, "12");

    expect(result).toEqual({
      ok: true,
      accepted: false,
      firstWrongStep: { stage: "half", step: 1 },
      wrongProposals: 1,
      canReveal: false,
    });
    const chain = await view(id);
    expect(chain.stages[1]!.steps).toEqual([
      { status: "given", text: "$u_1 = 2 \\times 2 + 1 = 5$" },
      { status: "current" },
      { status: "pending" },
    ]);
    expect(chain.current).toEqual({
      stage: "half",
      step: 1,
      wrongProposals: 1,
      canReveal: false,
    });
    expect(chain.wrongProposals).toBe(1);
    expect(JSON.stringify(chain.stages)).not.toMatch(/11|23/);
  });

  test("after a wrong step, the next step is not judged until the wrong one is fixed", async () => {
    const id = await atHalf(await approved(chainDraft));
    await t.app.proposeStep(student, id, "12");

    // Still judged against the first wrong step, whose answer is 11.
    expect(await t.app.proposeStep(student, id, "13")).toMatchObject({
      accepted: false,
      firstWrongStep: { stage: "half", step: 1 },
      wrongProposals: 2,
    });
    await propose(id, "11");
    expect((await view(id)).current).toMatchObject({ step: 2, wrongProposals: 0 });
  });

  test("the half-worked stage is left only once its steps are behind; the solo stage then shows its statement alone", async () => {
    const id = await atHalf(await approved(chainDraft));

    expect(await t.app.advanceChain(student, id)).toEqual({
      ok: false,
      reason: "stage-incomplete",
    });
    await propose(id, "11");
    expect(await t.app.advanceChain(student, id)).toEqual({
      ok: false,
      reason: "stage-incomplete",
    });
    expect(await t.app.proposeStep(student, id, "23")).toEqual({
      ok: true,
      accepted: true,
      covered: 0,
      stageComplete: true,
      completed: false,
    });
    expect((await view(id)).current).toBeNull();
    expect((await view(id)).stages[1]!.complete).toBe(true);

    expect(await t.app.advanceChain(student, id)).toEqual({ ok: true, stage: "solo" });

    const chain = await view(id);
    expect(chain.stages.map((stage) => stage.kind)).toEqual(["worked", "half", "solo"]);
    expect(chain.stages[2]).toEqual({
      kind: "solo",
      statement: "$u_0 = 3$ et $u_{n+1} = 2u_n + 1$. Calcule $u_3$.",
      steps: [{ status: "current" }],
      complete: false,
    });
    expect(chain.current).toMatchObject({ stage: "solo", step: 0 });
    expect(JSON.stringify(chain.stages[2])).not.toMatch(/15|31/);
  });

  test("nothing is proposed in the worked stage, nor in a stage that is complete", async () => {
    const itemId = await approved(chainDraft);
    const id = await started(itemId);

    expect(await t.app.proposeStep(student, id, "3")).toEqual({
      ok: false,
      reason: "nothing-to-propose",
    });
    expect(await t.app.revealStep(student, id)).toEqual({
      ok: false,
      reason: "nothing-to-propose",
    });
    await t.app.advanceChain(student, id);
    await propose(id, "11", "23");
    expect(await t.app.proposeStep(student, id, "23")).toEqual({
      ok: false,
      reason: "nothing-to-propose",
    });
    expect(t.mathsChecker.calls).toHaveLength(2);
  });
});

describe("a correct step by a different valid route", () => {
  test("a proposal equivalent to a later step of the stage is accepted, and the steps it skips are covered", async () => {
    const id = await atHalf(await approved(chainDraft));

    const result = await t.app.proposeStep(student, id, "23");

    expect(result).toEqual({
      ok: true,
      accepted: true,
      covered: 1,
      stageComplete: true,
      completed: false,
    });
    expect(t.mathsChecker.calls).toEqual([
      { student: "23", expected: "11" },
      { student: "23", expected: "23" },
    ]);
    const chain = await view(id);
    expect(chain.stages[1]!.steps).toEqual([
      { status: "given", text: "$u_1 = 2 \\times 2 + 1 = 5$" },
      { status: "covered", text: "$u_2 = 2 \\times 5 + 1 = 11$", expected: "11" },
      { status: "confirmed", text: "$u_3 = 2 \\times 11 + 1 = 23$", expected: "23" },
    ]);
    expect(chain.wrongProposals).toBe(0);
  });

  test("in the solo stage a shortcut to the middle step leaves the last one to produce", async () => {
    const id = await atSolo(await approved(chainDraft));

    expect(await t.app.proposeStep(student, id, "15")).toEqual({
      ok: true,
      accepted: true,
      covered: 1,
      stageComplete: false,
      completed: false,
    });
    const chain = await view(id);
    expect(chain.stages[2]!.steps).toEqual([
      { status: "covered", text: "$u_1 = 2 \\times 3 + 1 = 7$", expected: "7" },
      { status: "confirmed", text: "$u_2 = 2 \\times 7 + 1 = 15$", expected: "15" },
      { status: "current" },
    ]);
    expect(chain.current).toMatchObject({ stage: "solo", step: 2 });
  });

  test("a chain whose given step comes after a step to find is refused: nothing shown could give a later step away", async () => {
    const result = await t.app.importItems(admin, {
      programme: KEY,
      items: [
        {
          ...chainDraft,
          body: {
            ...chainBody,
            stages: [
              chainBody.stages[0],
              {
                kind: "half",
                statement: "S",
                steps: [
                  { text: "Un", expected: "5" },
                  { text: "Deux", expected: "11", given: true },
                  { text: "Trois", expected: "23" },
                ],
              },
              chainBody.stages[2],
            ],
          },
        },
      ],
    });

    expect(result).toMatchObject({ ok: false, reason: "invalid-document" });
    expect((result as { problems: string[] }).problems).toEqual([
      expect.stringContaining("suites-chaine-1: body.stages[1].steps[1].given"),
    ]);
  });

  // Six steps in the solo stage: 7, 15, 31, 63, 127, 255.
  const longChain = {
    ...chainDraft,
    ref: "suites-chaine-longue",
    body: {
      ...chainBody,
      stages: [
        chainBody.stages[0],
        chainBody.stages[1],
        {
          kind: "solo",
          statement: "$u_0 = 3$ et $u_{n+1} = 2u_n + 1$. Calcule $u_6$.",
          steps: ["7", "15", "31", "63", "127", "255"].map((expected, index) => ({
            text: `$u_${index + 1} = ${expected}$`,
            expected,
          })),
        },
      ],
    },
  };

  test("a proposal is checked against the current step, the next two, and the last one: four checks at most", async () => {
    const id = await atSolo(await approved(longChain));
    const before = t.mathsChecker.calls.length;

    // 63 and 127 are the fourth and fifth steps: out of reach from the first.
    expect(await t.app.proposeStep(student, id, "63")).toMatchObject({
      ok: true,
      accepted: false,
      firstWrongStep: { stage: "solo", step: 0 },
    });

    expect(t.mathsChecker.calls.slice(before)).toEqual([
      { student: "63", expected: "7" },
      { student: "63", expected: "15" },
      { student: "63", expected: "31" },
      { student: "63", expected: "255" },
    ]);
  });

  test("the final answer is a shortcut from any step, and the second next step from the current one", async () => {
    const id = await atSolo(await approved(longChain));

    expect(await t.app.proposeStep(student, id, "31")).toMatchObject({
      accepted: true,
      covered: 2,
      completed: false,
    });
    expect(await t.app.proposeStep(student, id, "255")).toMatchObject({
      accepted: true,
      covered: 2,
      completed: true,
    });
  });

  test("a step of an earlier stage or of a later stage is no shortcut", async () => {
    const id = await atHalf(await approved(chainDraft));

    // 7 ends the worked example and opens the solo stage; 31 ends the solo stage.
    for (const text of ["7", "31"]) {
      expect(await t.app.proposeStep(student, id, text)).toMatchObject({
        ok: true,
        accepted: false,
      });
    }
  });
});

describe("when the checker gives no verdict", () => {
  test.each([
    ["unparseable", "unparseable-answer"],
    ["timeout", "checker-unavailable"],
    ["unavailable", "checker-unavailable"],
  ] as const)("a proposal the checker calls %s is refused as %s and nothing changes", async (outcome, reason) => {
    const id = await atHalf(await approved(chainDraft));
    const before = await view(id);
    t.mathsChecker.script("2*5+", "11", outcome);

    expect(await t.app.proposeStep(student, id, "2*5+")).toEqual({ ok: false, reason });

    expect(await view(id)).toEqual(before);
    // The student proposes again and carries on: no work is lost.
    await propose(id, "11");
  });

  test("a proposal that differs from the current step is not called wrong while a later step has no verdict", async () => {
    const id = await atHalf(await approved(chainDraft));
    const before = await view(id);
    t.mathsChecker.script("22+1", "11", "different");
    t.mathsChecker.script("22+1", "23", "timeout");

    expect(await t.app.proposeStep(student, id, "22+1")).toEqual({
      ok: false,
      reason: "checker-unavailable",
    });

    expect(await view(id)).toEqual(before);
  });

  test.each([[""], ["   "], ["x".repeat(501)], ["1\u00002"], [12], [null], [undefined]])(
    "the proposal %j is not a proposal: the checker is not asked",
    async (text) => {
      const id = await atHalf(await approved(chainDraft));

      expect(await t.app.proposeStep(student, id, text as string)).toEqual({
        ok: false,
        reason: "invalid-answer",
      });
      expect(t.mathsChecker.calls).toEqual([]);
    },
  );
});

describe("showing a step after two wrong proposals", () => {
  test("a step is not shown before two wrong proposals on it", async () => {
    const id = await atHalf(await approved(chainDraft));

    expect(await t.app.revealStep(student, id)).toEqual({
      ok: false,
      reason: "reveal-not-allowed",
    });
    await t.app.proposeStep(student, id, "12");
    expect(await t.app.revealStep(student, id)).toEqual({
      ok: false,
      reason: "reveal-not-allowed",
    });
    expect((await view(id)).solutionRevealed).toBe(false);
  });

  test("after two wrong proposals the step may be shown: its text and expression appear and the chain moves on", async () => {
    const id = await atHalf(await approved(chainDraft));
    await t.app.proposeStep(student, id, "12");
    expect(await t.app.proposeStep(student, id, "13")).toMatchObject({
      accepted: false,
      wrongProposals: 2,
      canReveal: true,
    });
    expect((await view(id)).current).toMatchObject({ wrongProposals: 2, canReveal: true });

    const revealed = await t.app.revealStep(student, id);

    expect(revealed).toEqual({
      ok: true,
      step: { text: "$u_2 = 2 \\times 5 + 1 = 11$", expected: "11" },
      stageComplete: false,
      completed: false,
    });
    const chain = await view(id);
    expect(chain.stages[1]!.steps).toEqual([
      { status: "given", text: "$u_1 = 2 \\times 2 + 1 = 5$" },
      { status: "revealed", text: "$u_2 = 2 \\times 5 + 1 = 11$", expected: "11" },
      { status: "current" },
    ]);
    expect(chain.solutionRevealed).toBe(true);
    expect(chain.wrongProposals).toBe(2);
    // The count starts again on the next step.
    expect(chain.current).toEqual({
      stage: "half",
      step: 2,
      wrongProposals: 0,
      canReveal: false,
    });
    expect(await t.app.revealStep(student, id)).toEqual({
      ok: false,
      reason: "reveal-not-allowed",
    });
  });

  test("a proposal without a verdict does not count towards the two", async () => {
    const id = await atHalf(await approved(chainDraft));
    await t.app.proposeStep(student, id, "12");
    t.mathsChecker.script("13", "11", "unavailable");
    await t.app.proposeStep(student, id, "13");

    expect(await t.app.revealStep(student, id)).toEqual({
      ok: false,
      reason: "reveal-not-allowed",
    });
  });
});

describe("the learning event of a chain", () => {
  test("no event is recorded before the solo stage is complete", async () => {
    const id = await atSolo(await approved(chainDraft));
    await propose(id, "7", "15");
    await t.app.proposeStep(student, id, "32");

    expect(await events()).toEqual([]);
    const schedule = await t.app.mySchedule(student);
    expect(schedule.ok && schedule.items).toEqual([]);
  });

  test("completing the solo stage records exactly one event: correct, without a confidence, with the wrong proposals counted", async () => {
    const itemId = await approved(chainDraft);
    const id = await started(itemId);
    t.advance(minutes(1));
    await t.app.advanceChain(student, id);
    await t.app.proposeStep(student, id, "12");
    await propose(id, "11", "23");
    await t.app.advanceChain(student, id);
    await propose(id, "7");
    await t.app.proposeStep(student, id, "16");
    await propose(id, "15");
    t.advance(minutes(3));

    const last = await t.app.proposeStep(student, id, "31");

    expect(last).toEqual({
      ok: true,
      accepted: true,
      covered: 0,
      stageComplete: true,
      completed: true,
    });
    expect(await events()).toEqual([
      {
        itemId,
        version: 1,
        kind: "chain",
        correct: true,
        confidence: null,
        hintLevel: 0,
        solutionRevealed: false,
        wrongProposals: 2,
        durationMs: minutes(4),
        selfGraded: false,
        assisted: true,
        at: new Date("2027-01-18T08:04:00Z"),
      },
    ]);
    const chain = await view(id);
    expect(chain.completed).toBe(true);
    expect(chain.current).toBeNull();
    expect(chain.stages[2]).toEqual({
      kind: "solo",
      statement: "$u_0 = 3$ et $u_{n+1} = 2u_n + 1$. Calcule $u_3$.",
      steps: [
        { status: "confirmed", text: "$u_1 = 2 \\times 3 + 1 = 7$", expected: "7" },
        { status: "confirmed", text: "$u_2 = 2 \\times 7 + 1 = 15$", expected: "15" },
        { status: "confirmed", text: "$u_3 = 2 \\times 15 + 1 = 31$", expected: "31" },
      ],
      complete: true,
    });
  });

  test("a completed chain takes no more proposals and records nothing more", async () => {
    const id = await atSolo(await approved(chainDraft));
    await propose(id, "7", "15", "31");

    expect(await t.app.proposeStep(student, id, "31")).toEqual({
      ok: false,
      reason: "nothing-to-propose",
    });
    expect(await t.app.revealStep(student, id)).toEqual({
      ok: false,
      reason: "nothing-to-propose",
    });
    expect(await t.app.advanceChain(student, id)).toEqual({
      ok: false,
      reason: "already-completed",
    });
    expect(await events()).toHaveLength(1);
  });

  test("the final answer given at once completes the solo stage by a shortcut", async () => {
    const id = await atSolo(await approved(chainDraft));

    expect(await t.app.proposeStep(student, id, "31")).toEqual({
      ok: true,
      accepted: true,
      covered: 2,
      stageComplete: true,
      completed: true,
    });
    expect(await events()).toMatchObject([{ kind: "chain", correct: true, wrongProposals: 0 }]);
  });

  test("two final proposals sent at once record one event", async () => {
    const id = await atSolo(await approved(chainDraft));
    await propose(id, "7", "15");

    const asked = t.mathsChecker.calls.length;
    const release = t.mathsChecker.hold();
    const both = Promise.all([
      t.app.proposeStep(student, id, "31"),
      t.app.proposeStep(student, id, "31"),
    ]);
    await checksAsked(asked + 2);
    release();
    const results = await both;

    expect(results.filter((result) => result.ok && result.accepted)).toHaveLength(1);
    expect(await events()).toHaveLength(1);
  });

  test("a chain completed with a shown step records an event with a revealed solution", async () => {
    const id = await atSolo(await approved(chainDraft));
    await propose(id, "7", "15");
    await t.app.proposeStep(student, id, "30");
    await t.app.proposeStep(student, id, "32");

    expect(await t.app.revealStep(student, id)).toEqual({
      ok: true,
      step: { text: "$u_3 = 2 \\times 15 + 1 = 31$", expected: "31" },
      stageComplete: true,
      completed: true,
    });

    expect(await events()).toMatchObject([
      {
        kind: "chain",
        correct: true,
        confidence: null,
        solutionRevealed: true,
        assisted: true,
        wrongProposals: 2,
      },
    ]);
    expect((await view(id)).completed).toBe(true);
  });

  test("starting a completed chain again opens a new chain attempt, with its own event", async () => {
    const itemId = await approved(chainDraft);
    const first = await atSolo(itemId);
    await propose(first, "31");

    const again = await t.app.startChain(student, itemId);

    expect(again).toEqual({ ok: true, chainAttemptId: expect.any(String), resumed: false });
    const second = (again as { chainAttemptId: string }).chainAttemptId;
    expect(second).not.toBe(first);
    expect((await view(second)).stages).toHaveLength(1);
    await t.app.advanceChain(student, second);
    await propose(second, "23");
    await t.app.advanceChain(student, second);
    await propose(second, "31");
    expect(await events()).toHaveLength(2);
  });
});

describe("what a completed chain means for the learner model and the schedule", () => {
  const masteryOf = async (code: string) => {
    const progress = await t.app.progress(student);
    if (!progress.ok) throw new Error(progress.reason);
    return progress.subjects[0]!.nodes[code]!;
  };

  /** A wrong proposal on the current step. */
  const miss = async (id: string, text = "1000") => {
    const result = await t.app.proposeStep(student, id, text);
    if (!result.ok || result.accepted) throw new Error("Not refused as wrong");
  };

  test("one wrong proposal on the way makes the chain an assisted correct answer: half the weight", async () => {
    const id = await atHalf(await approved(chainDraft));
    await miss(id);
    await propose(id, "11", "23");
    await t.app.advanceChain(student, id);
    await propose(id, "7", "15", "31");

    expect(await events()).toMatchObject([
      { correct: true, assisted: true, solutionRevealed: false, wrongProposals: 1 },
    ]);
    // Half a success on the uniform prior: (1 + 0.5) / (1 + 0.5 + 1).
    expect((await masteryOf("AN.1.C1")).mastery).toBeCloseTo(0.6, 10);
  });

  test("two wrong proposals, one in each stage, still make an assisted correct answer", async () => {
    const id = await atHalf(await approved(chainDraft));
    await miss(id);
    await propose(id, "11", "23");
    await t.app.advanceChain(student, id);
    await miss(id);
    await propose(id, "7", "15", "31");

    expect(await events()).toMatchObject([
      { correct: true, assisted: true, solutionRevealed: false, wrongProposals: 2 },
    ]);
    expect((await masteryOf("AN.1.C1")).mastery).toBeCloseTo(0.6, 10);
  });

  test("three wrong proposals make the chain an incorrect answer: it lowers mastery and comes back like an error", async () => {
    const chainItem = await approved(chainDraft);
    const id = await atHalf(chainItem);
    await miss(id);
    await propose(id, "11", "23");
    await t.app.advanceChain(student, id);
    await miss(id, "1000");
    await propose(id, "7");
    await miss(id, "1001");
    await propose(id, "15", "31");

    expect(await events()).toMatchObject([
      { correct: false, solutionRevealed: false, wrongProposals: 3 },
    ]);
    // One error on the uniform prior: 1 / (1 + 1 + 1).
    expect((await masteryOf("AN.1.C1")).mastery).toBeCloseTo(1 / 3, 10);
    // Rated Again, like a wrong answer to a question.
    const questionId = await approved(mathsDraft);
    const attempt = await t.app.startAttempt(student, questionId);
    if (!attempt.ok) throw new Error(attempt.reason);
    await t.app.stateConfidence(student, attempt.attemptId, 3);
    await t.app.submitAnswer(student, attempt.attemptId, { text: "3" });
    expect(await scheduled(chainItem)).toEqual(await scheduled(questionId));
  });

  test("three wrong proposals and a shown step: the chain is incorrect all the same", async () => {
    const id = await atSolo(await approved(chainDraft));
    await miss(id, "1000");
    await miss(id, "1001");
    await t.app.revealStep(student, id);
    await miss(id, "1002");
    await propose(id, "15", "31");

    expect(await events()).toMatchObject([{ correct: false, wrongProposals: 3 }]);
    expect((await masteryOf("AN.1.C1")).mastery).toBeCloseTo(1 / 3, 10);
  });

  test("a chain done again has shown every step already: only its first completion counts in mastery, and each one reschedules", async () => {
    const chainItem = await approved(chainDraft);
    for (let day = 0; day < 4; day += 1) {
      const id = await atSolo(chainItem);
      await propose(id, "7", "15", "31");
      t.advance(days(1));
    }

    expect((await events()).map((event) => [event.correct, event.solutionRevealed])).toEqual([
      [true, true],
      [true, true],
      [true, true],
      [true, false],
    ]);
    // The first completion added 1 to the successes. Each later one adds
    // nothing and, as any answer does, keeps 0.9 of what came before:
    // 1 + 0.9^3 = 1.729 against 1, so 1.729 / 2.729. Never above the 2/3
    // of the first day.
    const node = await masteryOf("AN.1.C1");
    expect(node.mastery).toBeCloseTo(1.729 / 2.729, 10);
    expect(node.state).not.toBe("solid");
    expect((await scheduled(chainItem)).reps).toBe(4);
  });

  test("a chain completed without a shown step counts as one correct unassisted answer", async () => {
    const id = await atSolo(await approved(chainDraft));
    await propose(id, "31");

    // One correct answer on the uniform prior: (1 + 1) / (1 + 1 + 1).
    const node = await masteryOf("AN.1.C1");
    expect(node.mastery).toBeCloseTo(2 / 3, 10);
    expect(node.state).toBe("shaky");
    expect((await masteryOf("AN.1")).mastery).toBeCloseTo(2 / 3, 10);
  });

  test("a chain completed with a shown step counts for nothing in mastery", async () => {
    const id = await atSolo(await approved(chainDraft));
    await t.app.proposeStep(student, id, "1");
    await t.app.proposeStep(student, id, "2");
    await t.app.revealStep(student, id);
    await propose(id, "31");

    expect(await events()).toMatchObject([{ solutionRevealed: true }]);
    // The prior, untouched: 1 / (1 + 1).
    const node = await masteryOf("AN.1.C1");
    expect(node.mastery).toBeCloseTo(0.5, 10);
  });

  /** The schedule entry of one item after its first review. */
  const scheduled = async (itemId: string) => {
    const schedule = await t.app.mySchedule(student);
    if (!schedule.ok) throw new Error(schedule.reason);
    const entry = schedule.items.find((item) => item.itemId === itemId);
    if (!entry) throw new Error("Not scheduled");
    return { stability: entry.stability, difficulty: entry.difficulty, reps: entry.reps };
  };

  /** A maths short answer answered correctly at the given confidence. */
  const answeredAt = async (confidence: number, ref: string) => {
    const itemId = await approved({ ...mathsDraft, ref });
    const attempt = await t.app.startAttempt(student, itemId);
    if (!attempt.ok) throw new Error(attempt.reason);
    await t.app.stateConfidence(student, attempt.attemptId, confidence);
    const graded = await t.app.submitAnswer(student, attempt.attemptId, { text: "2" });
    if (!graded.ok || !graded.correct) throw new Error("Not graded correct");
    return itemId;
  };

  test("a chain completed without a shown step is scheduled as a correct answer rated Good", async () => {
    const chainItem = await approved(chainDraft);
    const id = await atSolo(chainItem);
    await propose(id, "31");
    // “Assez sûr” is rated Good.
    const good = await answeredAt(3, "bonne");

    expect(await scheduled(chainItem)).toEqual(await scheduled(good));
    expect((await scheduled(chainItem)).reps).toBe(1);
  });

  test("a chain completed with a shown step is scheduled as rated Hard", async () => {
    const chainItem = await approved(chainDraft);
    const id = await atSolo(chainItem);
    await t.app.proposeStep(student, id, "1");
    await t.app.proposeStep(student, id, "2");
    await t.app.revealStep(student, id);
    await propose(id, "31");
    // “Pas sûr” is rated Hard, “assez sûr” Good.
    const hard = await answeredAt(2, "difficile");
    const good = await answeredAt(3, "bonne");

    expect(await scheduled(chainItem)).toEqual(await scheduled(hard));
    expect(await scheduled(chainItem)).not.toEqual(await scheduled(good));
  });

  test("a completed chain falls due like any item and is listed as a chain; the Today session keeps to the questions", async () => {
    const chainItem = await approved(chainDraft);
    const id = await atSolo(chainItem);
    await propose(id, "31");
    t.advance(days(20));
    // Its date has come, as the schedule shows.
    const schedule = await t.app.mySchedule(student);
    expect(
      schedule.ok &&
        schedule.items.map((item) => [
          item.itemId,
          item.dueAt.getTime() <= new Date("2027-02-07T08:00:00Z").getTime(),
        ]),
    ).toEqual([[chainItem, true]]);

    const due = await t.app.dueItems(student);
    expect(due.ok && due.items).toMatchObject([
      {
        itemId: chainItem,
        type: "chain",
        title: "Calculer les termes d’une suite récurrente",
        nodes: ["AN.1.C1"],
      },
    ]);
    const progress = await t.app.progress(student);
    expect(progress.ok && progress.reviewsDue).toBe(1);
    expect(progress.ok && progress.subjects[0]!.nodes["AN.1.C1"]!.state).toBe("due");
    expect(progress.ok && progress.subjects[0]!.nodes["AN.1"]!.state).toBe("due");
    // Chains are not part of the Today plan: with nothing else, no session.
    expect(await t.app.startToday(student)).toEqual({ ok: false, reason: "nothing-to-do" });

    const question = await approved(mathsDraft);
    expect(await t.app.startToday(student)).toMatchObject({ ok: true });
    const today = await t.app.today(student);
    expect(today.ok && today.session.steps.map((step) => step.itemId)).toEqual([question]);
  });
});

describe("before a chain is started", () => {
  test("the chain is introduced by its title, and nothing is opened by reading it", async () => {
    const itemId = await approved(chainDraft);

    const intro = await t.app.chainIntro(student, itemId);

    expect(intro).toEqual({
      ok: true,
      title: "Calculer les termes d’une suite récurrente",
      openChainAttemptId: null,
      completed: false,
    });
    expect(await t.app.chains(student, "AN.1")).toMatchObject({
      chains: [{ itemId, inProgress: false }],
    });
  });

  test("the introduction names the chain attempt that is open, and says when the chain was completed before", async () => {
    const itemId = await approved(chainDraft);
    const id = await atSolo(itemId);

    expect(await t.app.chainIntro(student, itemId)).toMatchObject({
      openChainAttemptId: id,
      completed: false,
    });
    await propose(id, "31");
    expect(await t.app.chainIntro(student, itemId)).toMatchObject({
      openChainAttemptId: null,
      completed: true,
    });
  });

  test("the introduction goes through the gate, like a start", async () => {
    const pending = await imported({ ...chainDraft, ref: "en-attente" });
    const question = await approved(mathsDraft);
    await approved({ ...mathsDraft, ref: "prerequis", nodes: ["AN.1.C2"] });
    const locked = await approved({ ...chainDraft, ref: "verrou", nodes: ["AN.2.C1"] });
    const newcomer = await signIn(t, "nouveau@example.test");

    expect(await t.app.chainIntro(student, pending)).toEqual({ ok: false, reason: "not-found" });
    expect(await t.app.chainIntro(student, "nope")).toEqual({ ok: false, reason: "not-found" });
    expect(await t.app.chainIntro(student, question)).toEqual({
      ok: false,
      reason: "not-a-chain",
    });
    expect(await t.app.chainIntro(student, locked)).toEqual({ ok: false, reason: "locked" });
    expect(await t.app.chainIntro(undefined, locked)).toEqual({
      ok: false,
      reason: "not-signed-in",
    });
    expect(await t.app.chainIntro(newcomer, locked)).toEqual({
      ok: false,
      reason: "not-active",
    });
  });
});

describe("resuming", () => {
  test("starting a chain that is open returns it as it stands", async () => {
    const itemId = await approved(chainDraft);
    const id = await atHalf(itemId);
    await t.app.proposeStep(student, id, "12");
    await propose(id, "11");

    const again = await t.app.startChain(student, itemId);

    expect(again).toEqual({ ok: true, chainAttemptId: id, resumed: true });
    const chain = await view(id);
    expect(chain.current).toMatchObject({ stage: "half", step: 2 });
    expect(chain.wrongProposals).toBe(1);
  });

  test("two starts sent at once open one chain attempt", async () => {
    const itemId = await approved(chainDraft);

    const [a, b] = await Promise.all([
      t.app.startChain(student, itemId),
      t.app.startChain(student, itemId),
    ]);

    expect(a.ok && b.ok && a.chainAttemptId === b.chainAttemptId).toBe(true);
  });

  test("a chain stays on the version that was served when a newer one is approved", async () => {
    const itemId = await approved(chainDraft);
    const id = await atHalf(itemId);
    const edited = await t.app.reviewItem(reviewer, itemId, {
      action: "edit",
      version: 1,
      body: { ...chainBody, title: "Nouveau titre" },
    });
    expect(edited).toMatchObject({ ok: true, version: 2 });

    expect((await view(id)).item).toMatchObject({
      version: 1,
      title: "Calculer les termes d’une suite récurrente",
    });
    expect(await t.app.startChain(student, itemId)).toMatchObject({
      chainAttemptId: id,
      resumed: true,
    });
  });
});

describe("who may work on a chain, and on which", () => {
  test("only an active student works on a chain", async () => {
    const itemId = await approved(chainDraft);
    const id = await started(itemId);
    const newcomer = await signIn(t, "nouveau@example.test");

    for (const [session, reason] of [
      [undefined, "not-signed-in"],
      ["not-a-session", "not-signed-in"],
      [newcomer, "not-active"],
      [reviewer, "not-active"],
    ] as const) {
      const refused = { ok: false, reason };
      expect(await t.app.startChain(session, itemId)).toEqual(refused);
      expect(await t.app.chain(session, id)).toEqual(refused);
      expect(await t.app.advanceChain(session, id)).toEqual(refused);
      expect(await t.app.proposeStep(session, id, "11")).toEqual(refused);
      expect(await t.app.revealStep(session, id)).toEqual(refused);
      expect(await t.app.chains(session, "AN.1")).toEqual(refused);
      expect(await t.app.chainNodes(session)).toEqual(refused);
    }
    expect((await view(id)).stages).toHaveLength(1);
  });

  test("another student's chain attempt does not exist for me", async () => {
    const itemId = await approved(chainDraft);
    const id = await atHalf(itemId);
    const other = await newStudent("tom@example.test");
    const refused = { ok: false, reason: "not-found" };

    expect(await t.app.chain(other, id)).toEqual(refused);
    expect(await t.app.advanceChain(other, id)).toEqual(refused);
    expect(await t.app.proposeStep(other, id, "11")).toEqual(refused);
    expect(await t.app.revealStep(other, id)).toEqual(refused);
    expect(t.mathsChecker.calls).toEqual([]);
    expect((await view(id)).current).toMatchObject({ step: 1, wrongProposals: 0 });
  });

  test("an unknown or malformed id finds nothing", async () => {
    await approved(chainDraft);
    const refused = { ok: false, reason: "not-found" };

    for (const id of ["00000000-0000-4000-8000-000000000000", "nope", "", 12, null]) {
      expect(await t.app.startChain(student, id as string)).toEqual(refused);
      expect(await t.app.chain(student, id as string)).toEqual(refused);
      expect(await t.app.advanceChain(student, id as string)).toEqual(refused);
      expect(await t.app.proposeStep(student, id as string, "1")).toEqual(refused);
      expect(await t.app.revealStep(student, id as string)).toEqual(refused);
    }
  });

  test("a chain that is not approved is not started", async () => {
    const itemId = await imported(chainDraft);

    expect(await t.app.startChain(student, itemId)).toEqual({
      ok: false,
      reason: "not-found",
    });
  });

  test("an item that is not a chain is not started as one", async () => {
    const itemId = await approved(mathsDraft);

    expect(await t.app.startChain(student, itemId)).toEqual({
      ok: false,
      reason: "not-a-chain",
    });
  });

  test("a chain of a programme the student does not follow is not started", async () => {
    const itemId = await approved(chainDraft);
    const other = await newStudent("zoe@example.test", {
      specialities: ["physique-chimie", "svt"],
    });

    expect(await t.app.startChain(other, itemId)).toEqual({
      ok: false,
      reason: "not-found",
    });
  });

  test("a chain in the non-commercial pool is not started while the pool is closed", async () => {
    const itemId = await approved({ ...chainDraft, pool: "non-commercial" });

    expect(await t.app.startChain(student, itemId)).toEqual({
      ok: false,
      reason: "not-found",
    });
  });

  test("a chain withdrawn while the student works on it stops there, and records nothing", async () => {
    const itemId = await approved(chainDraft);
    const id = await atSolo(itemId);
    await propose(id, "7", "15");
    await t.app.proposeStep(student, id, "1");
    await t.app.proposeStep(student, id, "2");

    await t.app.withdrawItem(reviewer, itemId, "Erreur dans l’énoncé");

    const refused = { ok: false, reason: "not-found" };
    expect(await t.app.chain(student, id)).toEqual(refused);
    expect(await t.app.proposeStep(student, id, "31")).toEqual(refused);
    expect(await t.app.revealStep(student, id)).toEqual(refused);
    expect(await t.app.advanceChain(student, id)).toEqual(refused);
    expect(await t.app.startChain(student, itemId)).toEqual(refused);
    expect(await events()).toEqual([]);

    // Reinstated, it is taken up where it stood.
    await t.app.reinstateItem(reviewer, itemId);
    expect((await view(id)).current).toMatchObject({ stage: "solo", step: 2, canReveal: true });
  });

  test("a lock that comes down on the chain's node stops the chain where it stands", async () => {
    // AN.2 waits for AN.1.C2. With no question there, nothing can be
    // measured and the chapter is open.
    const itemId = await approved({ ...chainDraft, ref: "limites-chaine", nodes: ["AN.2.C1"] });
    const id = await atHalf(itemId);

    // A question arrives on the prerequisite: the chapter now waits for it.
    await approved({ ...mathsDraft, nodes: ["AN.1.C2"] });

    const refused = { ok: false, reason: "not-found" };
    expect(await t.app.chain(student, id)).toEqual(refused);
    expect(await t.app.proposeStep(student, id, "11")).toEqual(refused);
    expect(await t.app.advanceChain(student, id)).toEqual(refused);
    expect(await t.app.revealStep(student, id)).toEqual(refused);
    expect(t.mathsChecker.calls).toEqual([]);
  });

  test("a chain on a locked node is not started, and is not listed", async () => {
    // AN.2 waits for AN.1.C2, which has a question the student has not answered.
    await approved({ ...mathsDraft, nodes: ["AN.1.C2"] });
    const itemId = await approved({ ...chainDraft, ref: "limites-chaine", nodes: ["AN.2.C1"] });

    expect(await t.app.startChain(student, itemId)).toEqual({ ok: false, reason: "locked" });
    expect(await t.app.chains(student, "AN.2")).toEqual({ ok: true, chains: [] });
    expect(await t.app.chainNodes(student)).toEqual({ ok: true, codes: [] });
  });
});

/** Waits until the app has asked the maths checker for that many checks. */
async function checksAsked(count: number) {
  for (let tries = 0; t.mathsChecker.calls.length < count; tries += 1) {
    if (tries > 400) throw new Error("The checks were never asked for");
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

describe("a chain that moves under two requests at once", () => {
  test("of two different proposals sent at once, one moves the chain and the other is told it is out of date", async () => {
    const id = await atSolo(await approved(chainDraft));

    // 7 confirms the first step; 15 is a shortcut to the second. Both have
    // read the chain by the time the checker answers either.
    const asked = t.mathsChecker.calls.length;
    const release = t.mathsChecker.hold();
    const both = Promise.all([
      t.app.proposeStep(student, id, "7"),
      t.app.proposeStep(student, id, "15"),
    ]);
    await checksAsked(asked + 2);
    release();
    const results = await both;

    expect(results.filter((result) => result.ok)).toHaveLength(1);
    expect(results.filter((result) => !result.ok)).toEqual([
      { ok: false, reason: "out-of-date" },
    ]);
    const chain = await view(id);
    expect(chain.current!.step).toBe(results[0].ok ? 1 : 2);
  });

  test("of two wrong proposals sent at once, one is counted", async () => {
    const id = await atHalf(await approved(chainDraft));

    const asked = t.mathsChecker.calls.length;
    const release = t.mathsChecker.hold();
    const both = Promise.all([
      t.app.proposeStep(student, id, "12"),
      t.app.proposeStep(student, id, "13"),
    ]);
    await checksAsked(asked + 2);
    release();
    const results = await both;

    expect(results.filter((result) => result.ok)).toHaveLength(1);
    expect((await view(id)).current).toMatchObject({ wrongProposals: 1, canReveal: false });
  });
});

describe("finding the chains of a chapter", () => {
  test("the nodes with a chain to start are named, with those above them", async () => {
    await approved(chainDraft);
    await approved(mathsDraft);
    await imported({ ...chainDraft, ref: "en-attente", nodes: ["AN.2.C1"] });

    expect(await t.app.chainNodes(student)).toEqual({
      ok: true,
      codes: ["AN", "AN.1", "AN.1.C1"],
    });
  });

  test("the chains of a chapter are listed with where the student stands on each", async () => {
    const first = await approved(chainDraft);
    const second = await approved({
      ...chainDraft,
      ref: "suites-chaine-2",
      nodes: ["AN.1.C2"],
      body: { ...chainBody, title: "Une autre méthode" },
    });
    const withdrawn = await approved({ ...chainDraft, ref: "suites-chaine-3" });
    await t.app.withdrawItem(reviewer, withdrawn, "Doublon");
    await approved(mathsDraft);

    expect(await t.app.chains(student, "AN.1")).toEqual({
      ok: true,
      chains: [
        {
          itemId: first,
          title: "Calculer les termes d’une suite récurrente",
          nodes: ["AN.1.C1"],
          inProgress: false,
          completed: false,
        },
        {
          itemId: second,
          title: "Une autre méthode",
          nodes: ["AN.1.C2"],
          inProgress: false,
          completed: false,
        },
      ],
    });

    const id = await atSolo(first);
    await started(second);
    expect(await t.app.chains(student, "AN.1")).toMatchObject({
      chains: [
        { itemId: first, inProgress: true, completed: false },
        { itemId: second, inProgress: true, completed: false },
      ],
    });
    await propose(id, "31");
    expect(await t.app.chains(student, "AN.1.C1")).toMatchObject({
      chains: [{ itemId: first, inProgress: false, completed: true }],
    });
  });

  test("a node that is not of the student's programme has no chains to list", async () => {
    await approved(chainDraft);

    for (const code of ["ZZ.9", "", "not a code"]) {
      expect(await t.app.chains(student, code)).toEqual({
        ok: false,
        reason: "unknown-node",
      });
    }
  });
});
