import { afterEach, beforeEach, describe, expect, test } from "vitest";
import type { ProfileInput } from "../src/server/app.ts";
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
            {
              code: "AN.1.C1",
              type: "notion",
              wording: "La suite $(u_n)$ tend vers $+\\infty$.",
            },
            {
              code: "AN.1.K1",
              type: "expected-skill",
              wording: "Établir la convergence d’une suite.",
            },
          ],
        },
        { code: "AN.2", type: "chapter", wording: "Limites des fonctions" },
      ],
    },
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

const RECALL_ANSWER =
  "Tout intervalle $[A, +\\infty[$ contient tous les termes à partir d’un certain rang.";
const QCM_CHOICES = ["convergente", "divergente vers $+\\infty$", "bornée"];

const credits = {
  source: "Rédaction de l’association",
  licence: "CC BY 4.0",
  attribution: "Association Terminale, 2027",
  pool: "open",
};

/** One drafted item of each answerable kind, tagged to the notion AN.1.C1. */
const drafts = {
  recall: {
    ref: "suites-a-recall",
    nodes: ["AN.1.C1"],
    type: "recall",
    ...credits,
    body: { prompt: "Que signifie $u_n \\to +\\infty$ ?", answer: RECALL_ANSWER },
  },
  qcm: {
    ref: "suites-b-qcm",
    nodes: ["AN.1.C1"],
    type: "qcm",
    ...credits,
    body: {
      prompt: "La suite $u_n = n^2$ est :",
      choices: QCM_CHOICES,
      correct: 1,
      explanation: "Elle dépasse tout réel $A$.",
    },
  },
  text: {
    ref: "suites-c-text",
    nodes: ["AN.1.C1"],
    type: "short-answer",
    ...credits,
    body: {
      prompt: "Comment appelle-t-on une suite qui admet une limite finie ?",
      answer: "Une suite convergente.",
      accept: { kind: "text", answers: ["convergente", "une suite convergente"] },
      explanation: "Converger, c’est admettre une limite finie.",
    },
  },
  maths: {
    ref: "suites-d-maths",
    nodes: ["AN.1.C1"],
    type: "short-answer",
    ...credits,
    body: {
      prompt: "Calcule la limite de $\\frac{2n+1}{n}$.",
      answer: "$2$",
      accept: { kind: "maths", expected: "2" },
      explanation: "On divise numérateur et dénominateur par $n$.",
    },
  },
} as const;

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

describe("starting an attempt", () => {
  test("a student starts an attempt on an approved recall item and receives the question, not the answer", async () => {
    const id = await approved(drafts.recall);

    const started = await t.app.startAttempt(student, id);

    expect(started).toEqual({
      ok: true,
      attemptId: expect.any(String),
      answerInput: "self-grade",
      item: {
        id,
        version: 1,
        type: "recall",
        body: { prompt: "Que signifie $u_n \\to +\\infty$ ?" },
        teacherChecked: true,
        source: "Rédaction de l’association",
        licence: "CC BY 4.0",
        attribution: "Association Terminale, 2027",
      },
    });
    expect(JSON.stringify(started)).not.toContain("Tout intervalle");
  });

  test("a QCM is served with the keyed choices in the student's own order, without the correct one", async () => {
    const id = await approved(drafts.qcm);
    const listed = await t.app.practiceItems(student, "AN.1");
    if (!listed.ok) throw new Error(listed.reason);

    const started = await t.app.startAttempt(student, id);

    if (!started.ok) throw new Error(started.reason);
    expect(started.answerInput).toBe("choice");
    expect(started.item).toEqual(listed.items[0]);
    const body = started.item.body as { choices: { key: string; text: string }[] };
    expect(body.choices.map((choice) => choice.text).sort()).toEqual([...QCM_CHOICES].sort());
    expect(Object.keys(started.item.body).sort()).toEqual(["choices", "prompt"]);
  });

  test("a short answer says whether text or maths is expected, and nothing of the answer", async () => {
    const text = await t.app.startAttempt(student, await approved(drafts.text));
    const maths = await t.app.startAttempt(student, await approved(drafts.maths));

    expect(text).toMatchObject({
      ok: true,
      answerInput: "text",
      item: { body: { prompt: drafts.text.body.prompt } },
    });
    expect(maths).toMatchObject({
      ok: true,
      answerInput: "maths",
      item: { body: { prompt: drafts.maths.body.prompt } },
    });
    if (!text.ok || !maths.ok) throw new Error("refused");
    expect(Object.keys(text.item.body)).toEqual(["prompt"]);
    expect(Object.keys(maths.item.body)).toEqual(["prompt"]);
  });

  test("without a session, nothing starts", async () => {
    const id = await approved(drafts.recall);

    expect(await t.app.startAttempt(undefined, id)).toEqual({
      ok: false,
      reason: "not-signed-in",
    });
    expect(await t.app.startAttempt("not-a-session", id)).toEqual({
      ok: false,
      reason: "not-signed-in",
    });
  });

  test("a student without a profile cannot practise", async () => {
    const id = await approved(drafts.recall);
    const newcomer = await signIn(t, "nouveau@example.test");

    expect(await t.app.startAttempt(newcomer, id)).toEqual({
      ok: false,
      reason: "not-active",
    });
  });

  test("a student under 15 whose parent has not confirmed cannot practise", async () => {
    const id = await approved(drafts.recall);
    const locked = await signIn(t, "tom@example.test");
    const signedUp = await t.app.completeProfile(
      locked,
      profile({ birthYear: 2013, parentEmail: "parent@example.test" }),
    );
    expect(signedUp).toEqual({ ok: true, status: "awaiting-parent" });

    expect(await t.app.startAttempt(locked, id)).toEqual({
      ok: false,
      reason: "not-active",
    });
  });

  test("reviewers and admins are not students: they cannot practise", async () => {
    const id = await approved(drafts.recall);

    expect(await t.app.startAttempt(reviewer, id)).toEqual({ ok: false, reason: "not-active" });
    expect(await t.app.startAttempt(admin, id)).toEqual({ ok: false, reason: "not-active" });
  });

  test("an item still waiting for review cannot be started", async () => {
    const id = await imported(drafts.qcm);

    expect(await t.app.startAttempt(student, id)).toEqual({ ok: false, reason: "not-found" });
  });

  test("a rejected item cannot be started", async () => {
    const id = await imported(drafts.qcm);
    await t.app.reviewItem(reviewer, id, { action: "reject", version: 1, reason: "Faux." });

    expect(await t.app.startAttempt(student, id)).toEqual({ ok: false, reason: "not-found" });
  });

  test("a withdrawn item cannot be started, until it is reinstated", async () => {
    const id = await approved(drafts.qcm);
    await t.app.withdrawItem(reviewer, id, "Signalé.");

    expect(await t.app.startAttempt(student, id)).toEqual({ ok: false, reason: "not-found" });

    await t.app.reinstateItem(reviewer, id);
    expect(await t.app.startAttempt(student, id)).toMatchObject({ ok: true });
  });

  test("a non-commercial item cannot be started while its pool is closed", async () => {
    const id = await approved({ ...drafts.qcm, pool: "non-commercial" });

    expect(await t.app.startAttempt(student, id)).toEqual({ ok: false, reason: "not-found" });

    await t.app.setNonCommercialPool(admin, { enabled: true, clearedByLawyer: true });
    expect(await t.app.startAttempt(student, id)).toMatchObject({ ok: true });
  });

  test("an item of a programme the student does not follow cannot be started", async () => {
    const ses = await publish(
      programme({
        key: "ses-2019",
        subject: "ses-specialite",
        nodes: [{ code: "EC", type: "theme", wording: "Science économique" }],
      }),
    );
    const id = await approved({ ...drafts.qcm, nodes: ["EC"] }, "ses-2019", ses);

    expect(await t.app.startAttempt(student, id)).toEqual({ ok: false, reason: "not-found" });
  });

  test("an unknown or malformed item id starts nothing", async () => {
    await approved(drafts.qcm);

    for (const id of ["00000000-0000-4000-8000-000000000000", "nope", "", 12, null]) {
      expect(await t.app.startAttempt(student, id as string)).toEqual({
        ok: false,
        reason: "not-found",
      });
    }
  });

  test.each(["chain", "exam-task", "summary"] as const)(
    "a %s item is not answered here",
    async (type) => {
      const id = await approved({ ...drafts.recall, ref: `autre-${type}`, type, body: others[type] });

      expect(await t.app.startAttempt(student, id)).toEqual({
        ok: false,
        reason: "not-answerable",
      });
    },
  );

  test("the attempt is on the newest approved version, not on a later pending one", async () => {
    const id = await approved(drafts.recall);
    const edited = await t.app.reviewItem(reviewer, id, {
      action: "edit",
      version: 1,
      body: { prompt: "Définis : $u_n \\to +\\infty$.", answer: RECALL_ANSWER },
    });
    expect(edited).toMatchObject({ ok: true, version: 2 });
    await t.app.importItems(admin, {
      programme: KEY,
      items: [{ ...drafts.recall, body: { prompt: "Brouillon ?", answer: "Brouillon." } }],
    });

    expect(await t.app.startAttempt(student, id)).toMatchObject({
      ok: true,
      item: { version: 2, body: { prompt: "Définis : $u_n \\to +\\infty$." } },
    });
  });
});

/** Approves the draft and opens the student's attempt on it. */
async function started(draft: Draft, session = student) {
  const id = await approved(draft);
  const result = await t.app.startAttempt(session, id);
  if (!result.ok) throw new Error(`Start refused: ${result.reason}`);
  return { itemId: id, attemptId: result.attemptId, item: result.item };
}

/** The key under which the student was served the choice with this text. */
function keyOf(item: { body: unknown }, text: string): string {
  const { choices } = item.body as { choices: { key: string; text: string }[] };
  const choice = choices.find((entry) => entry.text === text);
  if (!choice) throw new Error(`No choice reads ${text}`);
  return choice.key;
}

async function events(session = student) {
  const result = await t.app.myLearningEvents(session);
  if (!result.ok) throw new Error(`Events refused: ${result.reason}`);
  return result.events;
}

describe("stating confidence", () => {
  test("stating confidence on a QCM is recorded and returns nothing secret", async () => {
    const { attemptId } = await started(drafts.qcm);

    expect(await t.app.stateConfidence(student, attemptId, 3)).toEqual({
      ok: true,
      revealed: null,
    });
  });

  test("a recall item reveals its answer once confidence is stated", async () => {
    const { attemptId } = await started(drafts.recall);

    expect(await t.app.stateConfidence(student, attemptId, 1)).toEqual({
      ok: true,
      revealed: RECALL_ANSWER,
    });
  });

  test.each([0, 5, 2.5, -1, "3", null, undefined, Number.NaN])(
    "%s is not a confidence: only 1, 2, 3, and 4 are",
    async (value) => {
      const { attemptId } = await started(drafts.recall);

      expect(await t.app.stateConfidence(student, attemptId, value as number)).toEqual({
        ok: false,
        reason: "invalid-confidence",
      });
      // The attempt is still waiting for it.
      expect(await t.app.stateConfidence(student, attemptId, 4)).toMatchObject({ ok: true });
    },
  );

  test("confidence is stated once", async () => {
    const { attemptId } = await started(drafts.recall);
    await t.app.stateConfidence(student, attemptId, 2);

    expect(await t.app.stateConfidence(student, attemptId, 4)).toEqual({
      ok: false,
      reason: "already-stated",
    });
  });

  test("two statements at once: one is recorded, the other refused", async () => {
    const { attemptId } = await started(drafts.recall);

    const results = await Promise.all([
      t.app.stateConfidence(student, attemptId, 2),
      t.app.stateConfidence(student, attemptId, 4),
    ]);

    expect(results.filter((result) => result.ok)).toHaveLength(1);
    expect(results.filter((result) => !result.ok)).toEqual([
      { ok: false, reason: "already-stated" },
    ]);
  });

  test("an attempt belongs to its student: another student cannot state confidence on it", async () => {
    const { attemptId } = await started(drafts.recall);
    const other = await newStudent("noe@example.test");

    expect(await t.app.stateConfidence(other, attemptId, 3)).toEqual({
      ok: false,
      reason: "not-found",
    });
    // In particular, the answer of the recall item was not revealed to them.
    expect(await t.app.stateConfidence(student, attemptId, 3)).toMatchObject({ ok: true });
  });

  test("an unknown or malformed attempt id is not found", async () => {
    for (const id of ["00000000-0000-4000-8000-000000000000", "nope", null]) {
      expect(await t.app.stateConfidence(student, id as string, 3)).toEqual({
        ok: false,
        reason: "not-found",
      });
    }
  });

  test("confidence needs a session of an active student", async () => {
    const { attemptId } = await started(drafts.recall);
    const newcomer = await signIn(t, "nouveau@example.test");

    expect(await t.app.stateConfidence(undefined, attemptId, 3)).toEqual({
      ok: false,
      reason: "not-signed-in",
    });
    expect(await t.app.stateConfidence(newcomer, attemptId, 3)).toEqual({
      ok: false,
      reason: "not-active",
    });
    expect(await t.app.stateConfidence(reviewer, attemptId, 3)).toEqual({
      ok: false,
      reason: "not-active",
    });
  });
});

/** Approves the draft, opens the attempt, and states the confidence. */
async function ready(draft: Draft, confidence = 3, session = student) {
  const attempt = await started(draft, session);
  const stated = await t.app.stateConfidence(session, attempt.attemptId, confidence);
  if (!stated.ok) throw new Error(`Confidence refused: ${stated.reason}`);
  return attempt;
}

const RIGHT_CHOICE = "divergente vers $+\\infty$";

describe("answering", () => {
  test("an answer is refused until confidence is stated", async () => {
    const { attemptId, item } = await started(drafts.qcm);

    expect(
      await t.app.submitAnswer(student, attemptId, { key: keyOf(item, RIGHT_CHOICE) }),
    ).toEqual({ ok: false, reason: "confidence-required" });
    expect(await events()).toEqual([]);
  });

  test("a QCM answered with the right choice is correct, and shows that choice and the explanation", async () => {
    const { attemptId, item } = await ready(drafts.qcm);
    const key = keyOf(item, RIGHT_CHOICE);

    expect(await t.app.submitAnswer(student, attemptId, { key })).toEqual({
      ok: true,
      correct: true,
      solution: {
        choice: { key, text: RIGHT_CHOICE },
        explanation: "Elle dépasse tout réel $A$.",
      },
    });
  });

  test("a QCM answered with another choice is incorrect, and shows the right one", async () => {
    const { attemptId, item } = await ready(drafts.qcm);

    expect(
      await t.app.submitAnswer(student, attemptId, { key: keyOf(item, "bornée") }),
    ).toEqual({
      ok: true,
      correct: false,
      solution: {
        choice: { key: keyOf(item, RIGHT_CHOICE), text: RIGHT_CHOICE },
        explanation: "Elle dépasse tout réel $A$.",
      },
    });
  });

  test("a graded answer records one learning event: item, version, result, confidence, and time taken", async () => {
    // Served at 08:00:00; confidence after 40 s; answer 43.5 s later.
    const { itemId, attemptId, item } = await started(drafts.qcm);
    t.advance(40_000);
    await t.app.stateConfidence(student, attemptId, 2);
    t.advance(43_500);

    await t.app.submitAnswer(student, attemptId, { key: keyOf(item, RIGHT_CHOICE) });

    expect(await events()).toEqual([
      {
        itemId,
        version: 1,
        kind: "answer",
        correct: true,
        confidence: 2,
        hintLevel: 0,
        solutionRevealed: false,
        wrongProposals: null,
        durationMs: 83_500,
        selfGraded: false,
        assisted: false,
        at: new Date("2027-01-18T08:01:23.500Z"),
      },
    ]);
  });

  test("a wrong answer records its event too, as incorrect", async () => {
    const { attemptId, item } = await ready(drafts.qcm, 4);

    await t.app.submitAnswer(student, attemptId, { key: keyOf(item, "convergente") });

    expect(await events()).toMatchObject([{ correct: false, confidence: 4, durationMs: 0 }]);
  });

  test("an attempt is answered once: the second answer is refused and records nothing", async () => {
    const { attemptId, item } = await ready(drafts.qcm);
    await t.app.submitAnswer(student, attemptId, { key: keyOf(item, "bornée") });

    expect(
      await t.app.submitAnswer(student, attemptId, { key: keyOf(item, RIGHT_CHOICE) }),
    ).toEqual({ ok: false, reason: "already-answered" });
    expect(await events()).toMatchObject([{ correct: false }]);
  });

  test("two answers at once: one is graded, the other refused, and one event is recorded", async () => {
    const { attemptId, item } = await ready(drafts.qcm);
    const answer = { key: keyOf(item, RIGHT_CHOICE) };

    const results = await Promise.all([
      t.app.submitAnswer(student, attemptId, answer),
      t.app.submitAnswer(student, attemptId, answer),
      t.app.submitAnswer(student, attemptId, answer),
    ]);

    expect(results.filter((result) => result.ok)).toHaveLength(1);
    expect(results.filter((result) => !result.ok)).toEqual([
      { ok: false, reason: "already-answered" },
      { ok: false, reason: "already-answered" },
    ]);
    expect(await events()).toHaveLength(1);
  });

  test("a QCM answer must name a choice this student was served", async () => {
    const { itemId, attemptId, item } = await ready(drafts.qcm);
    // The same choice under another student's key.
    const other = await newStudent("noe@example.test");
    const theirs = await t.app.startAttempt(other, itemId);
    if (!theirs.ok) throw new Error(theirs.reason);
    const foreign = keyOf(theirs.item, RIGHT_CHOICE);

    for (const answer of [
      { key: foreign },
      { key: "1" },
      { key: 1 },
      { key: "" },
      {},
      { knewIt: true },
      { text: RIGHT_CHOICE },
      "x",
      null,
      undefined,
      [],
    ]) {
      expect(await t.app.submitAnswer(student, attemptId, answer)).toEqual({
        ok: false,
        reason: "invalid-answer",
      });
    }
    expect(await events()).toEqual([]);
    // The attempt is still open.
    expect(
      await t.app.submitAnswer(student, attemptId, { key: keyOf(item, RIGHT_CHOICE) }),
    ).toMatchObject({ ok: true, correct: true });
  });

  test("a recall item is self-graded: “I knew it” is correct, and shows the answer", async () => {
    const { attemptId } = await ready(drafts.recall);

    expect(await t.app.submitAnswer(student, attemptId, { knewIt: true })).toEqual({
      ok: true,
      correct: true,
      solution: { answer: RECALL_ANSWER },
    });
    expect(await events()).toMatchObject([{ correct: true, selfGraded: true }]);
  });

  test("a recall item the student did not know is incorrect", async () => {
    const { attemptId } = await ready(drafts.recall);

    expect(await t.app.submitAnswer(student, attemptId, { knewIt: false })).toEqual({
      ok: true,
      correct: false,
      solution: { answer: RECALL_ANSWER },
    });
    expect(await events()).toMatchObject([{ correct: false, selfGraded: true }]);
  });

  test("a recall answer must say whether the student knew it", async () => {
    const { attemptId } = await ready(drafts.recall);

    for (const answer of [{}, { knewIt: "true" }, { knewIt: 1 }, { text: "oui" }, null, true]) {
      expect(await t.app.submitAnswer(student, attemptId, answer)).toEqual({
        ok: false,
        reason: "invalid-answer",
      });
    }
    expect(await events()).toEqual([]);
  });

  test.each([
    "convergente",
    "Convergente",
    "  convergente  ",
    "CONVERGENTE",
    "une  suite \t convergente",
    "Une suite convergente",
  ])("the text answer “%s” matches an accepted answer", async (text) => {
    const { attemptId } = await ready(drafts.text);

    expect(await t.app.submitAnswer(student, attemptId, { text })).toEqual({
      ok: true,
      correct: true,
      solution: {
        answer: "Une suite convergente.",
        explanation: "Converger, c’est admettre une limite finie.",
      },
    });
    expect(await events()).toMatchObject([{ correct: true, selfGraded: false }]);
  });

  test.each(["divergente", "convergent", "con vergente", "une suite convergente !"])(
    "the text answer “%s” matches no accepted answer",
    async (text) => {
      const { attemptId } = await ready(drafts.text);

      expect(await t.app.submitAnswer(student, attemptId, { text })).toMatchObject({
        ok: true,
        correct: false,
        solution: { answer: "Une suite convergente." },
      });
      expect(await events()).toMatchObject([{ correct: false }]);
    },
  );

  test("accents count: the same letters composed differently match, missing accents do not", async () => {
    const accented = {
      ...drafts.text,
      body: { ...drafts.text.body, accept: { kind: "text", answers: ["dérivée"] } },
    };
    const first = await ready(accented);
    // "dérivée" typed with combining accents (NFD).
    const decomposed = "dérivée";
    expect(decomposed).not.toBe("dérivée");

    expect(
      await t.app.submitAnswer(student, first.attemptId, { text: decomposed }),
    ).toMatchObject({ ok: true, correct: true });

    const again = await t.app.startAttempt(student, first.itemId);
    if (!again.ok) throw new Error(again.reason);
    await t.app.stateConfidence(student, again.attemptId, 3);
    expect(
      await t.app.submitAnswer(student, again.attemptId, { text: "derivee" }),
    ).toMatchObject({ ok: true, correct: false });
  });

  test("a text answer must be a text of 1 to 500 characters", async () => {
    const { attemptId } = await ready(drafts.text);

    for (const answer of [
      { text: "" },
      { text: "   " },
      { text: "c".repeat(501) },
      { text: 12 },
      { text: null },
      { text: ["convergente"] },
      { text: "conver\u0000gente" },
      { key: "convergente" },
      {},
      "convergente",
      null,
    ]) {
      expect(await t.app.submitAnswer(student, attemptId, answer)).toEqual({
        ok: false,
        reason: "invalid-answer",
      });
    }
    expect(await events()).toEqual([]);
    expect(
      await t.app.submitAnswer(student, attemptId, { text: "c".repeat(500) }),
    ).toMatchObject({ ok: true, correct: false });
  });

  test("a text answer never goes to the maths checker", async () => {
    const { attemptId } = await ready(drafts.text);

    await t.app.submitAnswer(student, attemptId, { text: "convergente" });

    expect(t.mathsChecker.calls).toEqual([]);
  });

  test("a maths answer the checker calls equivalent is correct", async () => {
    t.mathsChecker.script("4/2", "2", "equivalent");
    const { attemptId } = await ready(drafts.maths);

    expect(await t.app.submitAnswer(student, attemptId, { text: "4/2" })).toEqual({
      ok: true,
      correct: true,
      solution: {
        answer: "$2$",
        explanation: "On divise numérateur et dénominateur par $n$.",
      },
    });
    expect(t.mathsChecker.calls).toEqual([{ student: "4/2", expected: "2" }]);
    expect(await events()).toMatchObject([{ correct: true, selfGraded: false }]);
  });

  test("a maths answer the checker calls different is incorrect", async () => {
    t.mathsChecker.script("+inf", "2", "different");
    const { attemptId } = await ready(drafts.maths);

    expect(await t.app.submitAnswer(student, attemptId, { text: "+inf" })).toMatchObject({
      ok: true,
      correct: false,
      solution: { answer: "$2$" },
    });
    expect(await events()).toMatchObject([{ correct: false }]);
  });

  test("a maths answer the checker cannot read records nothing: the student retypes it", async () => {
    t.mathsChecker.script("2 =", "2", "unparseable");
    const { attemptId } = await started(drafts.maths);
    await t.app.stateConfidence(student, attemptId, 3);
    t.advance(20_000);

    expect(await t.app.submitAnswer(student, attemptId, { text: "2 =" })).toEqual({
      ok: false,
      reason: "unparseable-answer",
    });
    expect(await events()).toEqual([]);

    t.advance(5_000);
    expect(await t.app.submitAnswer(student, attemptId, { text: "2" })).toMatchObject({
      ok: true,
      correct: true,
    });
    // One event, timed to the answer that was graded.
    expect(await events()).toMatchObject([{ correct: true, durationMs: 25_000 }]);
  });

  test.each(["timeout", "unavailable"] as const)(
    "when the maths checker answers %s, nothing is recorded and the attempt stays open",
    async (outcome) => {
      t.mathsChecker.script("2", "2", outcome);
      const { attemptId } = await ready(drafts.maths);

      expect(await t.app.submitAnswer(student, attemptId, { text: "2" })).toEqual({
        ok: false,
        reason: "checker-unavailable",
      });
      expect(await events()).toEqual([]);

      // The service is back.
      t.mathsChecker.script("2", "2", "equivalent");
      expect(await t.app.submitAnswer(student, attemptId, { text: "2" })).toMatchObject({
        ok: true,
        correct: true,
      });
      expect(await events()).toHaveLength(1);
    },
  );

  test("the answer is graded against the version that was served, and the event names it", async () => {
    const { itemId, attemptId } = await ready(drafts.text);
    const edited = await t.app.reviewItem(reviewer, itemId, {
      action: "edit",
      version: 1,
      body: {
        ...drafts.text.body,
        answer: "Une suite qui converge.",
        accept: { kind: "text", answers: ["qui converge"] },
      },
    });
    expect(edited).toMatchObject({ ok: true, version: 2 });

    expect(
      await t.app.submitAnswer(student, attemptId, { text: "convergente" }),
    ).toMatchObject({ ok: true, correct: true, solution: { answer: "Une suite convergente." } });
    expect(await events()).toMatchObject([{ itemId, version: 1 }]);

    // The next attempt is on the new version.
    const next = await t.app.startAttempt(student, itemId);
    if (!next.ok) throw new Error(next.reason);
    await t.app.stateConfidence(student, next.attemptId, 3);
    t.advance(1000);
    await t.app.submitAnswer(student, next.attemptId, { text: "convergente" });
    expect(await events()).toMatchObject([
      { itemId, version: 2, correct: false },
      { itemId, version: 1, correct: true },
    ]);
  });

  test("an attempt belongs to its student: another student cannot answer it", async () => {
    const { attemptId } = await ready(drafts.recall);
    const other = await newStudent("noe@example.test");

    expect(await t.app.submitAnswer(other, attemptId, { knewIt: true })).toEqual({
      ok: false,
      reason: "not-found",
    });
    expect(await events()).toEqual([]);
    expect(await events(other)).toEqual([]);
  });

  test("an unknown or malformed attempt id is not found", async () => {
    for (const id of ["00000000-0000-4000-8000-000000000000", "nope", null]) {
      expect(await t.app.submitAnswer(student, id as string, { knewIt: true })).toEqual({
        ok: false,
        reason: "not-found",
      });
    }
  });

  test("answering needs a session of an active student", async () => {
    const { attemptId } = await ready(drafts.recall);
    const newcomer = await signIn(t, "nouveau@example.test");

    expect(await t.app.submitAnswer(undefined, attemptId, { knewIt: true })).toEqual({
      ok: false,
      reason: "not-signed-in",
    });
    expect(await t.app.submitAnswer(newcomer, attemptId, { knewIt: true })).toEqual({
      ok: false,
      reason: "not-active",
    });
    expect(await t.app.submitAnswer(admin, attemptId, { knewIt: true })).toEqual({
      ok: false,
      reason: "not-active",
    });
    expect(await events()).toEqual([]);
  });
});

describe("learning events", () => {
  test("a student reads their own events, newest first, and no one else's", async () => {
    const first = await ready(drafts.recall, 1);
    await t.app.submitAnswer(student, first.attemptId, { knewIt: false });
    t.advance(minutes(2));
    const second = await ready(drafts.text, 4);
    await t.app.submitAnswer(student, second.attemptId, { text: "convergente" });
    const other = await newStudent("noe@example.test");

    expect(await events()).toMatchObject([
      { itemId: second.itemId, correct: true, confidence: 4 },
      { itemId: first.itemId, correct: false, confidence: 1 },
    ]);
    expect(await events(other)).toEqual([]);
  });

  test("events need a session of an active student", async () => {
    const newcomer = await signIn(t, "nouveau@example.test");

    expect(await t.app.myLearningEvents(undefined)).toEqual({
      ok: false,
      reason: "not-signed-in",
    });
    expect(await t.app.myLearningEvents(newcomer)).toEqual({ ok: false, reason: "not-active" });
    expect(await t.app.myLearningEvents(reviewer)).toEqual({ ok: false, reason: "not-active" });
  });
});

async function view(attemptId: string, session = student) {
  const result = await t.app.attempt(session, attemptId);
  if (!result.ok) throw new Error(`Attempt refused: ${result.reason}`);
  return result.attempt;
}

describe("reading an attempt back", () => {
  test("an open attempt shows the question as it was served, and nothing else yet", async () => {
    const id = await approved(drafts.qcm);
    const start = await t.app.startAttempt(student, id);
    if (!start.ok) throw new Error(start.reason);

    expect(await view(start.attemptId)).toEqual({
      id: start.attemptId,
      answerInput: "choice",
      item: start.item,
      confidence: null,
      revealed: null,
      flagged: false,
      result: null,
    });
  });

  test("once confidence is stated the attempt shows it; a recall item shows its answer from then on", async () => {
    const recall = await started(drafts.recall);
    const qcm = await started(drafts.qcm);
    expect(await view(recall.attemptId)).toMatchObject({ confidence: null, revealed: null });

    await t.app.stateConfidence(student, recall.attemptId, 2);
    await t.app.stateConfidence(student, qcm.attemptId, 4);

    expect(await view(recall.attemptId)).toMatchObject({
      confidence: 2,
      revealed: RECALL_ANSWER,
      result: null,
    });
    expect(await view(qcm.attemptId)).toMatchObject({
      confidence: 4,
      revealed: null,
      result: null,
    });
  });

  test("an answered attempt shows what the student was told: the verdict and the solution", async () => {
    const { attemptId, item } = await ready(drafts.qcm);
    const told = await t.app.submitAnswer(student, attemptId, { key: keyOf(item, "bornée") });
    if (!told.ok) throw new Error(told.reason);

    expect(await view(attemptId)).toMatchObject({
      confidence: 3,
      result: { correct: false, solution: told.solution },
    });
  });

  test("an attempt is read by its own student only", async () => {
    const { attemptId } = await ready(drafts.recall);
    const other = await newStudent("noe@example.test");
    const newcomer = await signIn(t, "nouveau@example.test");

    expect(await t.app.attempt(other, attemptId)).toEqual({ ok: false, reason: "not-found" });
    expect(await t.app.attempt(student, "nope")).toEqual({ ok: false, reason: "not-found" });
    expect(await t.app.attempt(undefined, attemptId)).toEqual({
      ok: false,
      reason: "not-signed-in",
    });
    expect(await t.app.attempt(newcomer, attemptId)).toEqual({ ok: false, reason: "not-active" });
    expect(await t.app.attempt(reviewer, attemptId)).toEqual({ ok: false, reason: "not-active" });
  });

  test("nothing a student receives before the answer is graded gives it away", async () => {
    const secret = (draft: Draft, body: Record<string, unknown>) => ({
      ...draft,
      body: { ...(draft.body as object), ...body },
    });
    const hidden = [
      secret(drafts.qcm, { explanation: "SECRET-WHY" }),
      secret(drafts.text, {
        answer: "SECRET-SHOWN",
        accept: { kind: "text", answers: ["SECRET-ACCEPTED"] },
        explanation: "SECRET-WHY",
      }),
      secret(drafts.maths, {
        answer: "SECRET-SHOWN",
        accept: { kind: "maths", expected: "SECRET-EXPECTED" },
        explanation: "SECRET-WHY",
      }),
    ];
    t.mathsChecker.script("?", "SECRET-EXPECTED", "unparseable");

    // Answers that are refused: an unknown key, an empty text, and an
    // expression the checker cannot read.
    const refused = [{ key: "?" }, { text: "" }, { text: "?" }];

    for (const [index, draft] of hidden.entries()) {
      const id = await approved(draft);
      const start = await t.app.startAttempt(student, id);
      if (!start.ok) throw new Error(start.reason);
      const received: unknown[] = [
        start,
        await t.app.practiceItems(student, "AN.1"),
        await t.app.submitAnswer(student, start.attemptId, refused[index]),
        await t.app.attempt(student, start.attemptId),
        await t.app.stateConfidence(student, start.attemptId, 3),
        await t.app.attempt(student, start.attemptId),
        await t.app.submitAnswer(student, start.attemptId, refused[index]),
        await t.app.attempt(student, start.attemptId),
        await t.app.myLearningEvents(student),
      ];

      expect(received[6]).toMatchObject({ ok: false });
      expect(JSON.stringify(received)).not.toContain("SECRET");
      expect(JSON.stringify(received)).not.toContain("correct");
      expect(JSON.stringify(received)).not.toContain("explanation");
    }
  });
});

/** Opens the next attempt under the node and answers it at once. */
async function answerNext(node = "AN.1", session = student): Promise<string> {
  const next = await t.app.startNextAttempt(session, node);
  if (!next.ok) throw new Error(`Next refused: ${next.reason}`);
  await t.app.stateConfidence(session, next.attemptId, 3);
  const answer =
    next.answerInput === "self-grade"
      ? { knewIt: true }
      : next.answerInput === "choice"
        ? { key: keyOf(next.item, RIGHT_CHOICE) }
        : { text: "convergente" };
  const graded = await t.app.submitAnswer(session, next.attemptId, answer);
  if (!graded.ok) throw new Error(`Answer refused: ${graded.reason}`);
  return next.item.id;
}

describe("the next question of a node", () => {
  test("the first question is the first answerable item under the node, and its attempt is open", async () => {
    const qcm = await approved(drafts.qcm);
    const recall = await approved(drafts.recall);
    await approved({ ...drafts.recall, ref: "aaa-fiche", type: "summary", body: others.summary });
    expect(qcm).not.toBe(recall);

    const next = await t.app.startNextAttempt(student, "AN.1");

    expect(next).toMatchObject({
      ok: true,
      attemptId: expect.any(String),
      answerInput: "self-grade",
      item: { id: recall, type: "recall" },
    });
    if (!next.ok) throw new Error(next.reason);
    expect(await view(next.attemptId)).toMatchObject({ item: { id: recall }, confidence: null });
  });

  test("a question answered today is not asked again: the next one comes", async () => {
    const recall = await approved(drafts.recall);
    const qcm = await approved(drafts.qcm);

    expect(await answerNext()).toBe(recall);

    expect(await t.app.startNextAttempt(student, "AN.1")).toMatchObject({
      ok: true,
      item: { id: qcm },
    });
    // Opened but not answered: it is still the next one.
    expect(await t.app.startNextAttempt(student, "AN.1")).toMatchObject({
      ok: true,
      item: { id: qcm },
    });
  });

  test("when every question was answered today, the student is told so, and may start again from the one answered longest ago", async () => {
    const recall = await approved(drafts.recall);
    const qcm = await approved(drafts.qcm);
    await answerNext();
    t.advance(minutes(1));
    await answerNext();

    expect(await t.app.startNextAttempt(student, "AN.1")).toEqual({
      ok: false,
      reason: "all-answered-today",
    });

    const again = await t.app.startNextAttempt(student, "AN.1", { again: true });
    expect(again).toMatchObject({ ok: true, item: { id: recall } });
    if (!again.ok) throw new Error(again.reason);
    t.advance(minutes(1));
    await t.app.stateConfidence(student, again.attemptId, 4);
    await t.app.submitAnswer(student, again.attemptId, { knewIt: true });
    expect(await t.app.startNextAttempt(student, "AN.1", { again: true })).toMatchObject({
      ok: true,
      item: { id: qcm },
    });
  });

  test("of two questions answered at the same instant, the one answered first comes back first", async () => {
    const recall = await approved(drafts.recall);
    const qcm = await approved(drafts.qcm);
    // The clock does not move. The QCM is answered first, though the
    // recall card comes first in the node.
    const second = await t.app.startAttempt(student, qcm);
    if (!second.ok) throw new Error(second.reason);
    await t.app.stateConfidence(student, second.attemptId, 3);
    expect(
      await t.app.submitAnswer(student, second.attemptId, {
        key: keyOf(second.item, RIGHT_CHOICE),
      }),
    ).toMatchObject({ ok: true });
    const first = await t.app.startAttempt(student, recall);
    if (!first.ok) throw new Error(first.reason);
    await t.app.stateConfidence(student, first.attemptId, 3);
    expect(
      await t.app.submitAnswer(student, first.attemptId, { knewIt: true }),
    ).toMatchObject({ ok: true });

    expect(await t.app.startNextAttempt(student, "AN.1", { again: true })).toMatchObject({
      ok: true,
      item: { id: qcm },
    });
  });

  test("“today” is the day in Paris: the questions come back after midnight there", async () => {
    // 09:00 in Paris on 18 January.
    const recall = await approved(drafts.recall);
    await answerNext();

    // 23:59 in Paris.
    t.advance(minutes(14 * 60 + 59));
    expect(await t.app.startNextAttempt(student, "AN.1")).toEqual({
      ok: false,
      reason: "all-answered-today",
    });

    // 00:01 in Paris on 19 January; still 18 January in UTC.
    t.advance(minutes(2));
    expect(await t.app.startNextAttempt(student, "AN.1")).toMatchObject({
      ok: true,
      item: { id: recall },
    });
  });

  test("only the student's own answers count", async () => {
    const recall = await approved(drafts.recall);
    const other = await newStudent("noe@example.test");
    await answerNext("AN.1", other);

    expect(await t.app.startNextAttempt(student, "AN.1")).toMatchObject({
      ok: true,
      item: { id: recall },
    });
  });

  test("a node with nothing approved and answerable offers nothing", async () => {
    await imported(drafts.qcm);
    await approved({ ...drafts.recall, ref: "fiche", type: "summary", body: others.summary });
    await approved({ ...drafts.recall, nodes: ["AN.1.K1"] });

    expect(await t.app.startNextAttempt(student, "AN.1.C1")).toEqual({
      ok: false,
      reason: "nothing-to-practise",
    });
    expect(await t.app.startNextAttempt(student, "AN.2")).toEqual({
      ok: false,
      reason: "nothing-to-practise",
    });
    expect(await t.app.startNextAttempt(student, "AN.1")).toMatchObject({ ok: true });
  });

  test("a code that is no node of the student's programmes is unknown", async () => {
    await approved(drafts.recall);

    for (const code of ["ZZ.9", "", "an.1; drop", 7, null]) {
      expect(await t.app.startNextAttempt(student, code as string)).toEqual({
        ok: false,
        reason: "unknown-node",
      });
    }
  });

  test("the next question needs a session of an active student", async () => {
    await approved(drafts.recall);
    const newcomer = await signIn(t, "nouveau@example.test");

    expect(await t.app.startNextAttempt(undefined, "AN.1")).toEqual({
      ok: false,
      reason: "not-signed-in",
    });
    expect(await t.app.startNextAttempt(newcomer, "AN.1")).toEqual({
      ok: false,
      reason: "not-active",
    });
    expect(await t.app.startNextAttempt(reviewer, "AN.1")).toEqual({
      ok: false,
      reason: "not-active",
    });
  });
});

describe("the nodes a student can practise", () => {
  test("a node can be practised when an approved, answerable item sits on it or beneath it", async () => {
    await approved(drafts.qcm);

    expect(await t.app.practiceNodes(student)).toEqual({
      ok: true,
      codes: ["AN", "AN.1", "AN.1.C1"],
    });
  });

  test("pending, withdrawn, closed-pool, and unanswerable items open no node", async () => {
    await imported(drafts.qcm);
    const pulled = await approved(drafts.recall);
    await t.app.withdrawItem(reviewer, pulled, "Signalé.");
    await approved({ ...drafts.text, pool: "non-commercial" });
    await approved({ ...drafts.recall, ref: "fiche", type: "summary", body: others.summary });

    expect(await t.app.practiceNodes(student)).toEqual({ ok: true, codes: [] });
  });

  test("the nodes need a session of an active student", async () => {
    const newcomer = await signIn(t, "nouveau@example.test");

    expect(await t.app.practiceNodes(undefined)).toEqual({ ok: false, reason: "not-signed-in" });
    expect(await t.app.practiceNodes(newcomer)).toEqual({ ok: false, reason: "not-active" });
    expect(await t.app.practiceNodes(admin)).toEqual({ ok: false, reason: "not-active" });
  });
});

describe("one open attempt per item", () => {
  test("opening an item again while its attempt is open returns that attempt", async () => {
    const id = await approved(drafts.qcm);
    const first = await t.app.startAttempt(student, id);

    expect(await t.app.startAttempt(student, id)).toEqual(first);
  });

  test("a revealed recall answer cannot be escaped: reopening keeps the first confidence and the first start", async () => {
    const id = await approved(drafts.recall);
    const first = await t.app.startAttempt(student, id);
    if (!first.ok) throw new Error(first.reason);
    await t.app.stateConfidence(student, first.attemptId, 1);
    t.advance(30_000);

    const again = await t.app.startAttempt(student, id);

    expect(again).toMatchObject({ ok: true, attemptId: first.attemptId });
    expect(await view(first.attemptId)).toMatchObject({ confidence: 1, revealed: RECALL_ANSWER });
    expect(await t.app.stateConfidence(student, first.attemptId, 4)).toEqual({
      ok: false,
      reason: "already-stated",
    });
    t.advance(10_000);
    await t.app.submitAnswer(student, first.attemptId, { knewIt: true });
    expect(await events()).toMatchObject([{ confidence: 1, durationMs: 40_000 }]);
    expect(await events()).toHaveLength(1);
  });

  test("coming back to a question before stating confidence restarts its clock: the time away is not answering time", async () => {
    const id = await approved(drafts.text);
    const first = await t.app.startAttempt(student, id);
    if (!first.ok) throw new Error(first.reason);
    // Three hours away from the question.
    t.advance(minutes(180));

    const again = await t.app.startAttempt(student, id);

    expect(again).toEqual(first);
    await t.app.stateConfidence(student, first.attemptId, 3);
    t.advance(40_000);
    await t.app.submitAnswer(student, first.attemptId, { text: "convergente" });
    expect(await events()).toMatchObject([{ correct: true, durationMs: 40_000 }]);
  });

  test("the next question of a node is the open attempt too, not a fresh one", async () => {
    await approved(drafts.recall);
    const first = await t.app.startNextAttempt(student, "AN.1");
    if (!first.ok) throw new Error(first.reason);
    await t.app.stateConfidence(student, first.attemptId, 2);

    expect(await t.app.startNextAttempt(student, "AN.1")).toEqual(first);
    expect(await view(first.attemptId)).toMatchObject({ confidence: 2 });
  });

  test("several starts at once open one attempt", async () => {
    const id = await approved(drafts.qcm);

    const results = await Promise.all([
      t.app.startAttempt(student, id),
      t.app.startAttempt(student, id),
      t.app.startAttempt(student, id),
      t.app.startAttempt(student, id),
    ]);

    const ids = results.map((result) => (result.ok ? result.attemptId : result.reason));
    expect(new Set(ids).size).toBe(1);
    expect(results[0]).toMatchObject({ ok: true });
  });

  test("once answered, the item opens a new attempt; each student has their own", async () => {
    const { itemId, attemptId } = await ready(drafts.recall);
    const other = await newStudent("noe@example.test");
    const theirs = await t.app.startAttempt(other, itemId);
    expect(theirs).toMatchObject({ ok: true });
    expect(theirs).not.toMatchObject({ attemptId });
    await t.app.submitAnswer(student, attemptId, { knewIt: false });

    const next = await t.app.startAttempt(student, itemId);

    expect(next).toMatchObject({ ok: true });
    expect(next).not.toMatchObject({ attemptId });
    if (!next.ok) throw new Error(next.reason);
    expect(await view(next.attemptId)).toMatchObject({ confidence: null, revealed: null });
  });
});

describe("an item pulled after the attempt started", () => {
  const gone = { ok: false, reason: "not-found" };

  test("a withdrawn item's attempt cannot be read, until the item is reinstated", async () => {
    const { itemId, attemptId } = await started(drafts.qcm);
    await t.app.withdrawItem(reviewer, itemId, "Signalé.");

    expect(await t.app.attempt(student, attemptId)).toEqual(gone);

    await t.app.reinstateItem(reviewer, itemId);
    expect(await t.app.attempt(student, attemptId)).toMatchObject({ ok: true });
  });

  test("a withdrawn recall item reveals nothing: the confidence is refused and not recorded", async () => {
    const { itemId, attemptId } = await started(drafts.recall);
    await t.app.withdrawItem(reviewer, itemId, "Signalé.");

    expect(await t.app.stateConfidence(student, attemptId, 3)).toEqual(gone);

    await t.app.reinstateItem(reviewer, itemId);
    expect(await view(attemptId)).toMatchObject({ confidence: null, revealed: null });
  });

  test("an answer to a withdrawn item is refused and records no event", async () => {
    const { itemId, attemptId } = await ready(drafts.recall);
    await t.app.withdrawItem(reviewer, itemId, "Signalé.");

    expect(await t.app.submitAnswer(student, attemptId, { knewIt: true })).toEqual(gone);
    expect(await events()).toEqual([]);

    await t.app.reinstateItem(reviewer, itemId);
    expect(await t.app.submitAnswer(student, attemptId, { knewIt: true })).toMatchObject({
      ok: true,
    });
    expect(await events()).toHaveLength(1);
  });

  test("an answered attempt on an item withdrawn since no longer shows its solution", async () => {
    const { itemId, attemptId } = await ready(drafts.recall);
    await t.app.submitAnswer(student, attemptId, { knewIt: true });
    await t.app.withdrawItem(reviewer, itemId, "Réponse fausse.");

    expect(await t.app.attempt(student, attemptId)).toEqual(gone);
  });

  test("closing the non-commercial pool stops its attempts at every step", async () => {
    await t.app.setNonCommercialPool(admin, { enabled: true, clearedByLawyer: true });
    const open = await started({ ...drafts.recall, pool: "non-commercial" });
    const stated = await ready({ ...drafts.text, pool: "non-commercial" });
    await t.app.setNonCommercialPool(admin, { enabled: false });

    expect(await t.app.attempt(student, open.attemptId)).toEqual(gone);
    expect(await t.app.stateConfidence(student, open.attemptId, 3)).toEqual(gone);
    expect(
      await t.app.submitAnswer(student, stated.attemptId, { text: "convergente" }),
    ).toEqual(gone);
    expect(await events()).toEqual([]);
  });

  test("a student who drops the spécialité can no longer answer its items", async () => {
    const { attemptId } = await ready(drafts.recall);
    const changed = await t.app.changeStudyChoices(student, {
      specialities: ["ses", "physique-chimie"],
      options: [],
    });
    expect(changed).toEqual({ ok: true });

    expect(await t.app.submitAnswer(student, attemptId, { knewIt: true })).toEqual(gone);
    expect(await events()).toEqual([]);
  });

  test("a newer approved version does not stop an attempt on the one that was served", async () => {
    const { itemId, attemptId } = await started(drafts.recall);
    await t.app.reviewItem(reviewer, itemId, {
      action: "edit",
      version: 1,
      body: { prompt: "Définis : $u_n \\to +\\infty$.", answer: "Autre réponse." },
    });

    expect(await t.app.stateConfidence(student, attemptId, 3)).toEqual({
      ok: true,
      revealed: RECALL_ANSWER,
    });
    expect(await t.app.submitAnswer(student, attemptId, { knewIt: true })).toMatchObject({
      ok: true,
    });
    expect(await events()).toMatchObject([{ version: 1 }]);
  });
});

describe("what counts as the same text", () => {
  /** Approves a text item accepting these answers; grades each text in turn. */
  async function verdicts(accepted: string[], texts: string[]): Promise<boolean[]> {
    const id = await approved({
      ...drafts.text,
      body: { ...drafts.text.body, accept: { kind: "text", answers: accepted } },
    });
    const results: boolean[] = [];
    for (const text of texts) {
      const start = await t.app.startAttempt(student, id);
      if (!start.ok) throw new Error(start.reason);
      await t.app.stateConfidence(student, start.attemptId, 3);
      const graded = await t.app.submitAnswer(student, start.attemptId, { text });
      if (!graded.ok) throw new Error(graded.reason);
      results.push(graded.correct);
    }
    return results;
  }

  test("a straight apostrophe in the accepted answer matches a typographic one, a modifier one, and a backtick", async () => {
    expect(await verdicts(["l'eau"], ["l'eau", "l’eau", "lʼeau", "l`eau", "leau"])).toEqual([
      true,
      true,
      true,
      true,
      false,
    ]);
  });

  test("a typographic apostrophe in the accepted answer matches a straight one", async () => {
    expect(await verdicts(["l’eau"], ["l'eau", "l’eau", "l eau"])).toEqual([true, true, false]);
  });

  test("one trailing full stop and trailing spaces are ignored, on either side", async () => {
    expect(
      await verdicts(
        ["convergente", "Une suite convergente."],
        ["convergente.", "convergente .  ", "une suite convergente", "convergente..", ".convergente"],
      ),
    ).toEqual([true, true, true, false, false]);
  });

  test("a ligature is its own letter: “coeur” is not “cœur” unless both are accepted", async () => {
    expect(await verdicts(["cœur"], ["cœur", "coeur", "CŒUR"])).toEqual([true, false, true]);
  });

  test("both spellings are accepted when the item lists both", async () => {
    expect(await verdicts(["cœur", "coeur"], ["cœur", "coeur"])).toEqual([true, true]);
  });
});

/** Bodies of the types that are not answered in this ticket. */
const others = {
  chain: {
    title: "Limite d’un quotient",
    stages: [
      {
        kind: "worked",
        statement: "Limite de $\\frac{n+1}{n}$",
        steps: [{ text: "On conclut.", expected: "1" }],
      },
      {
        kind: "half",
        statement: "Limite de $\\frac{3n+1}{n}$",
        steps: [
          { text: "Factorise par $n$.", expected: "3 + 1/n", given: true },
          { text: "Conclus.", expected: "3" },
        ],
      },
      {
        kind: "solo",
        statement: "Limite de $\\frac{5n-2}{n}$",
        steps: [{ text: "Réponse finale", expected: "5" }],
      },
    ],
  },
  "exam-task": {
    statement: "Étudier la convergence de la suite.",
    durationMinutes: 40,
    grid: [{ criterion: "Conjecture de la limite", points: 1 }],
  },
  summary: { text: "Une suite tend vers $+\\infty$ si…" },
} as const;
