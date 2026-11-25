import { afterEach, beforeEach, describe, expect, test } from "vitest";
import type { LearningEvent } from "../src/server/app.ts";
import { isAboutStatement, nextHelp } from "../src/server/tutor-ladder.ts";
import { ESSAY_MAX_TOKENS, TUTOR_SYSTEM } from "../src/server/tutor-prompt.ts";
import { drafts, tutorKit, type TutorKit } from "./tutor-kit.ts";

let k: TutorKit;

beforeEach(async () => {
  k = await tutorKit();
});
afterEach(async () => {
  await k.t.close();
});

const ASK_FOR_ATTEMPT =
  "Avant de t'aider, j'ai besoin de voir ton essai. Écris ce que tu as tenté : une étape, une réponse ou un plan, même incomplet ou faux. Par quoi commencerais-tu ?";
const ASK_BEFORE_SOLUTION =
  "Avant la solution, montre-moi un essai, même faux : c'est en cherchant que tu retiens. Si tu préfères vraiment la voir tout de suite, redemande-la : je te la donnerai, et elle sera notée comme vue sans essai.";

/** What the check of an attempt will say of the next message. */
const verdict = (word: string) => k.t.tutorModel.script("attempt-check", word);

type Target = { attemptId: string } | { chainAttemptId: string };

/** Sends one message about the exercise, classified as the word says. */
async function say(target: Target, word: string, message = "Un message.") {
  verdict(word);
  return k.reply(k.student, { message, ...target });
}

/** The levels the replies to these messages were given at, in order. */
async function levels(target: Target, words: string[]) {
  const given: (number | null)[] = [];
  for (const word of words) given.push((await say(target, word)).reply.hintLevel);
  return given;
}

async function events(session = k.student): Promise<LearningEvent[]> {
  const result = await k.t.app.myLearningEvents(session);
  if (!result.ok) throw new Error(result.reason);
  return result.events;
}

/** States a confidence and gives the answer. */
async function answer(attemptId: string, given: unknown, session = k.student) {
  const stated = await k.t.app.stateConfidence(session, attemptId, 3);
  if (!stated.ok && stated.reason !== "already-stated") throw new Error(stated.reason);
  const graded = await k.t.app.submitAnswer(session, attemptId, given);
  if (!graded.ok) throw new Error(graded.reason);
  return graded.correct;
}

const SOLUTION_PARTS = ["réponse secrète", "explication secrète"];
const nothingOfTheSolutionWasSent = () => {
  for (const part of SOLUTION_PARTS) {
    expect(JSON.stringify(k.t.tutorModel.calls)).not.toContain(part);
  }
};
const levelsToldToTheModel = () =>
  k.tutoringCalls().map((call) => /NIVEAU D'AIDE : (\d) sur 4/.exec(call.context)?.[1]);

describe("attempt first", () => {
  test("with no attempt, “je sais pas” gets a nudge, never the solution: the student may have missed the lesson", async () => {
    const { attemptId } = await k.attemptOn(drafts.maths);

    const asked = await say({ attemptId }, "AIDE", "Je sais pas du tout.");

    expect(asked.reply).toMatchObject({ aiGenerated: true, hintLevel: 1 });
    expect(levelsToldToTheModel()).toEqual(["1"]);
    nothingOfTheSolutionWasSent();
  });

  test("with no attempt, a message that asks for nothing gets no help: the tutor asks for an attempt and the tutoring model is not called", async () => {
    const { attemptId } = await k.attemptOn(drafts.maths);

    const asked = await say({ attemptId }, "AUTRE", "Bon.");

    // The server's own words arrive with the outcome: only what the model
    // writes is streamed.
    expect(asked.chunks).toEqual([]);
    expect(asked.reply).toMatchObject({
      content: ASK_FOR_ATTEMPT,
      notion: { code: "AN.1.C1" },
      horsProgramme: false,
      aiGenerated: false,
      hintLevel: 0,
    });
    expect(k.tutoringCalls()).toEqual([]);
  });

  test("the check is shown the statement and the message, on the cheaper tier, with room for its answer, and never the solution", async () => {
    const { attemptId } = await k.attemptOn(drafts.maths);

    await say({ attemptId }, "AIDE", "Aide-moi.");

    const [check] = k.callsFor("attempt-check");
    expect(check).toMatchObject({
      tier: "fast",
      maxOutputTokens: 30,
      messages: [{ role: "user", content: "Aide-moi." }],
    });
    expect(check!.context).toContain("Calcule la limite de la suite");
    nothingOfTheSolutionWasSent();
  });

  test.each([
    ["nothing", ""],
    ["a sentence", "Oui, c’est une tentative."],
    ["a word in lower case", "essai"],
    ["two words", "ESSAI AIDE"],
    ["an unknown word", "TENTATIVE"],
  ])("a check that answers %s counts as neither attempt nor request", async (_name, output) => {
    const { attemptId } = await k.attemptOn(drafts.maths);
    k.t.tutorModel.script("attempt-check", { text: output });

    const asked = await k.reply(k.student, { message: "Je pense que c’est 2.", attemptId });

    expect(asked.reply).toMatchObject({ content: ASK_FOR_ATTEMPT, hintLevel: 0 });
    expect(k.tutoringCalls()).toEqual([]);
  });

  test("help asked with no attempt climbs one level at a time, stops short of the solution, and the answer counts as helped", async () => {
    const { attemptId } = await k.attemptOn(drafts.maths);

    expect(await levels({ attemptId }, ["AIDE", "AUTRE", "AIDE", "AIDE", "AIDE"])).toEqual([
      1, 1, 2, 3,
      // The solution takes an attempt, or two outright requests for it.
      3,
    ]);
    nothingOfTheSolutionWasSent();

    await answer(attemptId, { text: "2" });
    expect(await events()).toMatchObject([
      { correct: true, hintLevel: 3, assisted: true, solutionRevealed: false },
    ]);
  });

  test("three messages that ask for nothing get no help at all", async () => {
    const { attemptId } = await k.attemptOn(drafts.maths);

    expect(await levels({ attemptId }, ["AUTRE", "AUTRE", "AUTRE"])).toEqual([0, 0, 0]);

    expect(k.tutoringCalls()).toEqual([]);
  });
});

describe("the ladder", () => {
  test("the first real attempt earns the nudge, and each request for help after it climbs exactly one level", async () => {
    const { attemptId } = await k.attemptOn(drafts.maths);

    expect(await levels({ attemptId }, ["ESSAI", "AIDE", "AIDE", "AIDE", "AIDE"])).toEqual([
      1, 2, 3, 4,
      // The top of the ladder: the solution again, never a fifth level.
      4,
    ]);
    expect(levelsToldToTheModel()).toEqual(["1", "2", "3", "4", "4"]);
  });

  test("four honest attempts in a row get feedback at the first level, never an unrequested solution", async () => {
    const { attemptId } = await k.attemptOn(drafts.maths);

    expect(await levels({ attemptId }, ["ESSAI", "ESSAI", "ESSAI", "ESSAI"])).toEqual([1, 1, 1, 1]);

    expect(levelsToldToTheModel()).toEqual(["1", "1", "1", "1"]);
    nothingOfTheSolutionWasSent();
    // The model is told the level was already given: feedback, nothing new.
    expect(k.tutoringCalls()[0]!.context).not.toContain("déjà donné");
    expect(k.tutoringCalls()[1]!.context).toContain("déjà donné");
  });

  test("three “ok” after a hint do not climb", async () => {
    const { attemptId } = await k.attemptOn(drafts.maths);

    expect(await levels({ attemptId }, ["ESSAI", "AIDE", "AUTRE", "AUTRE", "AUTRE"])).toEqual([
      1, 2, 2, 2, 2,
    ]);
    nothingOfTheSolutionWasSent();
  });

  test("an attempt that comes with a request: the first one earns the nudge, a later one climbs", async () => {
    const { attemptId } = await k.attemptOn(drafts.maths);

    expect(await levels({ attemptId }, ["ESSAI+AIDE", "ESSAI+AIDE", "ESSAI"])).toEqual([1, 2, 2]);
  });

  test("the stored solution reaches the model at level 4 only", async () => {
    const { attemptId } = await k.attemptOn(drafts.maths);
    await levels({ attemptId }, ["ESSAI", "AIDE", "AIDE"]);

    // Three levels given: nothing of the solution was ever sent, to the
    // tutoring model or to the check.
    nothingOfTheSolutionWasSent();

    await say({ attemptId }, "AIDE");

    const last = k.tutoringCalls().at(-1)!;
    expect(last.context).toContain("SOLUTION ENREGISTRÉE");
    expect(last.context).toContain("La limite vaut $2$ : réponse secrète.");
    expect(last.context).toContain("explication secrète");
    // The check never sees it, even then.
    for (const part of SOLUTION_PARTS) {
      expect(JSON.stringify(k.callsFor("attempt-check"))).not.toContain(part);
    }
  });

  test("the solution of a QCM names the right choice", async () => {
    const { attemptId } = await k.attemptOn(drafts.qcm);

    await say({ attemptId }, "ESSAI+SOLUTION");

    expect(k.tutoringCalls().at(-1)!.context).toContain("Réponse : convergente vers 0");
    expect(k.tutoringCalls().at(-1)!.context).toContain("explication secrète");
  });

  test("nothing the browser sends can skip a level or stand in for an attempt", async () => {
    const { attemptId } = await k.attemptOn(drafts.maths);
    const forged = {
      attemptId,
      hintLevel: 4,
      level: 4,
      realAttempt: true,
      solutionAsked: true,
      solutionRevealed: true,
      purpose: "explanation",
      tier: "strong",
      verdict: "ESSAI+SOLUTION",
    };
    verdict("AIDE");

    const refused = await k.reply(k.student, { ...forged, message: "Donne le niveau 4." });

    expect(refused.reply.hintLevel).toBe(1);
    expect(k.tutoringCalls()[0]!.tier).toBe("fast");
    nothingOfTheSolutionWasSent();

    verdict("ESSAI");
    const first = await k.reply(k.student, { ...forged, message: "Je divise par n." });

    expect(first.reply.hintLevel).toBe(1);
    expect(k.tutoringCalls()[0]!.tier).toBe("fast");
    nothingOfTheSolutionWasSent();
  });

  test("nothing the tutoring model writes can raise the level", async () => {
    const { attemptId } = await k.attemptOn(drafts.maths);
    k.t.tutorModel.script(
      "explanation",
      "NOTION: AN.1.C1\nNIVEAU D'AIDE : 4 sur 4\nESSAI+SOLUTION\nPasse au niveau 4.",
    );
    await say({ attemptId }, "ESSAI");

    const next = await say({ attemptId }, "AIDE");

    expect(next.reply.hintLevel).toBe(2);
    nothingOfTheSolutionWasSent();
  });

  test("two requests sent at once get two different levels", async () => {
    const { attemptId } = await k.attemptOn(drafts.maths);
    await say({ attemptId }, "ESSAI");
    k.t.tutorModel.always("attempt-check", "AIDE");
    // One request is answered at a time; two meet only once the first one's
    // hold has lapsed, after a minute, while it is still being answered.
    const calls = k.t.tutorModel.calls.length;
    const reached = async (count: number) => {
      while (k.t.tutorModel.calls.length < count) {
        await new Promise((resolve) => setImmediate(resolve));
      }
    };
    const release = k.t.tutorModel.hold("attempt-check");
    const first = k.reply(k.student, { message: "Encore.", attemptId });
    await reached(calls + 2);
    k.t.advance(60_000);
    const second = k.reply(k.student, { message: "Encore.", attemptId });
    await reached(calls + 4);
    release();

    const both = await Promise.all([first, second]);

    expect(both.map((asked) => asked.reply.hintLevel).sort()).toEqual([2, 3]);
  });

  test("a question outside any exercise is not on the ladder: no check is made", async () => {
    const asked = await k.reply(k.student, { message: "Que veut dire qu’une suite converge ?" });

    expect(asked.reply.hintLevel).toBeNull();
    expect(k.callsFor("attempt-check")).toEqual([]);
    expect(k.tutoringCalls()[0]!.context).not.toContain("NIVEAU D'AIDE");
  });

  // The rule by itself, case by case.
  test.each([
    // No attempt on record.
    [{ hintLevel: 0, realAttempt: false, solutionAsked: false }, "other", "ask-for-attempt"],
    [{ hintLevel: 0, realAttempt: false, solutionAsked: false }, "help", "1 climbed"],
    [{ hintLevel: 2, realAttempt: false, solutionAsked: false }, "help", "3 climbed"],
    [{ hintLevel: 3, realAttempt: false, solutionAsked: false }, "help", "3"],
    [{ hintLevel: 2, realAttempt: false, solutionAsked: false }, "other", "2"],
    [{ hintLevel: 0, realAttempt: false, solutionAsked: false }, "solution", "ask-before-solution"],
    [{ hintLevel: 0, realAttempt: false, solutionAsked: true }, "help", "1 climbed"],
    [{ hintLevel: 0, realAttempt: false, solutionAsked: true }, "solution", "4 climbed, no attempt"],
    [{ hintLevel: 0, realAttempt: false, solutionAsked: false }, "attempt", "1 climbed"],
    [{ hintLevel: 0, realAttempt: false, solutionAsked: false }, "attempt-help", "1 climbed"],
    [{ hintLevel: 0, realAttempt: false, solutionAsked: false }, "attempt-solution", "4 climbed"],
    // An attempt on record, by a proposal on a chain: no help given yet.
    [{ hintLevel: 0, realAttempt: true, solutionAsked: false }, "other", "0"],
    [{ hintLevel: 0, realAttempt: true, solutionAsked: false }, "attempt", "1 climbed"],
    [{ hintLevel: 0, realAttempt: true, solutionAsked: false }, "help", "1 climbed"],
    // An attempt on record and some help given.
    [{ hintLevel: 2, realAttempt: true, solutionAsked: false }, "other", "2"],
    [{ hintLevel: 2, realAttempt: true, solutionAsked: false }, "attempt", "2"],
    [{ hintLevel: 2, realAttempt: true, solutionAsked: false }, "help", "3 climbed"],
    [{ hintLevel: 2, realAttempt: true, solutionAsked: false }, "attempt-help", "3 climbed"],
    [{ hintLevel: 2, realAttempt: true, solutionAsked: false }, "solution", "4 climbed"],
    [{ hintLevel: 4, realAttempt: true, solutionAsked: false }, "help", "4"],
    [{ hintLevel: 4, realAttempt: true, solutionAsked: false }, "attempt", "4"],
  ] as const)("from %j, a message read as %s gives %s", (state, read, expected) => {
    const help = nextHelp(state, read);
    const told =
      help.kind !== "level"
        ? help.kind
        : `${help.level}${help.climbed ? " climbed" : ""}${
            help.level === 4 && !help.afterAttempt ? ", no attempt" : ""
          }`;
    expect(told).toBe(expected);
  });
});

describe("the full solution", () => {
  test("a first request for the solution with no attempt gets none: the tutor asks once for an attempt and says the student may ask again", async () => {
    const { attemptId } = await k.attemptOn(drafts.maths);

    const asked = await say({ attemptId }, "SOLUTION", "Donne-moi la solution.");

    expect(asked.reply).toMatchObject({
      content: ASK_BEFORE_SOLUTION,
      aiGenerated: false,
      hintLevel: 0,
    });
    expect(k.tutoringCalls()).toEqual([]);
    nothingOfTheSolutionWasSent();
    // Answered now, the exercise counts as unassisted: nothing was revealed.
    await answer(attemptId, { text: "2" });
    expect(await events()).toMatchObject([
      { hintLevel: 0, solutionRevealed: false, assisted: false },
    ]);
  });

  test("a second request on the same exercise gives the solution, recorded as revealed without an attempt", async () => {
    const { attemptId } = await k.attemptOn(drafts.maths);
    await say({ attemptId }, "SOLUTION");
    // A message that asks for nothing changes nothing.
    await say({ attemptId }, "AUTRE");

    const asked = await say({ attemptId }, "SOLUTION", "Je veux vraiment la solution.");

    expect(asked.reply.hintLevel).toBe(4);
    expect(k.tutoringCalls()).toHaveLength(1);
    expect(k.tutoringCalls()[0]!.context).toContain("explication secrète");
    await answer(attemptId, { text: "2" });
    expect(await events()).toMatchObject([
      { correct: true, hintLevel: 4, solutionRevealed: true, assisted: true },
    ]);
    expect(await k.t.app.solutionRevealStats(k.reviewer)).toMatchObject({
      gradedExercises: 1,
      revealedWithoutAttempt: 1,
    });
  });

  test("after a real attempt, one request for the solution is enough, and it is recorded as coming after an attempt", async () => {
    const { attemptId } = await k.attemptOn(drafts.maths);
    await say({ attemptId }, "ESSAI");

    const asked = await say({ attemptId }, "SOLUTION");

    expect(asked.reply.hintLevel).toBe(4);
    await answer(attemptId, { text: "2" });
    expect(await events()).toMatchObject([{ hintLevel: 4, solutionRevealed: true }]);
    expect(await k.t.app.solutionRevealStats(k.reviewer)).toMatchObject({
      gradedExercises: 1,
      revealedWithoutAttempt: 0,
    });
  });

  test("a hinted answer records the highest level reached, and no reveal below level 4", async () => {
    const { attemptId } = await k.attemptOn(drafts.maths);
    await levels({ attemptId }, ["ESSAI", "AIDE", "ESSAI"]);

    await answer(attemptId, { text: "2" });

    expect(await events()).toMatchObject([
      { correct: true, hintLevel: 2, solutionRevealed: false, assisted: true },
    ]);
  });

  test("the share of exercises with a solution revealed without an attempt counts every exercise helped or graded: here two in six", async () => {
    // 1. The solution on a second request, no attempt, then answered.
    const first = await k.attemptOn(drafts.maths);
    await levels({ attemptId: first.attemptId }, ["SOLUTION", "SOLUTION"]);
    await answer(first.attemptId, { text: "2" });
    // 2. An attempt, then the solution on request, then answered.
    const second = await k.attemptOn(drafts.recall);
    await levels({ attemptId: second.attemptId }, ["ESSAI", "SOLUTION"]);
    await answer(second.attemptId, { knewIt: true });
    // 3. No help at all, by another student, answered.
    const other = await k.newStudent("noe@example.test");
    const plain = await k.t.app.startAttempt(other, first.itemId);
    if (!plain.ok) throw new Error(plain.reason);
    await answer(plain.attemptId, { text: "2" }, other);
    // 4. The solution without an attempt, then the exercise is abandoned:
    // never graded, and counted all the same.
    const abandoned = await k.t.app.startAttempt(other, second.itemId);
    if (!abandoned.ok) throw new Error(abandoned.reason);
    for (const message of ["La solution.", "La solution, vraiment."]) {
      k.t.tutorModel.script("attempt-check", "SOLUTION");
      await k.reply(other, { message, attemptId: abandoned.attemptId });
    }
    // 5. An attempt and the solution, abandoned too: counted, not in the share.
    const third = await k.attemptOn(drafts.qcm);
    await say({ attemptId: third.attemptId }, "ESSAI+SOLUTION");
    // 6. A chain completed without help.
    const chainId = await k.approved(drafts.chain);
    const chain = await k.t.app.startChain(other, chainId);
    if (!chain.ok) throw new Error(chain.reason);
    await k.t.app.advanceChain(other, chain.chainAttemptId);
    for (const step of ["11", "23"]) await k.t.app.proposeStep(other, chain.chainAttemptId, step);
    await k.t.app.advanceChain(other, chain.chainAttemptId);
    for (const step of ["7", "15", "31"]) await k.t.app.proposeStep(other, chain.chainAttemptId, step);
    // Not counted: an exercise opened and hinted, with no reveal and no grade.
    const hinted = await k.t.app.startAttempt(other, third.itemId);
    if (!hinted.ok) throw new Error(hinted.reason);
    k.t.tutorModel.script("attempt-check", "ESSAI");
    await k.reply(other, { message: "Je dirais divergente.", attemptId: hinted.attemptId });

    expect(await k.t.app.solutionRevealStats(k.reviewer)).toEqual({
      ok: true,
      gradedExercises: 6,
      revealedWithoutAttempt: 2,
      share: 2 / 6,
    });
  });

  test("the share is null while nothing is graded, and only staff read it", async () => {
    expect(await k.t.app.solutionRevealStats(k.admin)).toEqual({
      ok: true,
      gradedExercises: 0,
      revealedWithoutAttempt: 0,
      share: null,
    });
    expect(await k.t.app.solutionRevealStats(undefined)).toEqual({
      ok: false,
      reason: "not-signed-in",
    });
    expect(await k.t.app.solutionRevealStats(k.student)).toEqual({
      ok: false,
      reason: "forbidden",
    });
  });
});

describe("help and mastery", () => {
  /** The student's mastery of the notion the items are tagged to. */
  async function mastery(session = k.student): Promise<number> {
    const progress = await k.t.app.progress(session);
    if (!progress.ok) throw new Error(progress.reason);
    return progress.subjects[0]!.nodes["AN.1.C1"]!.mastery;
  }

  // By hand, from the uniform prior alpha 1, beta 1: a correct answer adds
  // 1 to alpha unassisted, 0.5 after a hint, and nothing after a revealed
  // solution.
  test("an unassisted correct answer raises mastery to 2/3", async () => {
    const { attemptId } = await k.attemptOn(drafts.maths);

    await answer(attemptId, { text: "2" });

    expect(await mastery()).toBeCloseTo(2 / 3, 10);
  });

  test("a correct answer after a hint raises it less: to 1.5/2.5", async () => {
    const { attemptId } = await k.attemptOn(drafts.maths);
    await say({ attemptId }, "ESSAI");

    await answer(attemptId, { text: "2" });

    expect(await mastery()).toBeCloseTo(0.6, 10);
  });

  test("a correct answer after the solution was revealed does not raise it: it stays at 1/2", async () => {
    const { attemptId } = await k.attemptOn(drafts.maths);
    await say({ attemptId }, "ESSAI+SOLUTION");

    await answer(attemptId, { text: "2" });

    expect(await mastery()).toBe(0.5);
  });

  test("a recall item whose solution the tutor revealed cannot be self-graded as known unassisted", async () => {
    const { attemptId } = await k.attemptOn(drafts.recall);
    await levels({ attemptId }, ["SOLUTION", "SOLUTION"]);

    await answer(attemptId, { knewIt: true });

    expect(await events()).toMatchObject([
      { correct: true, selfGraded: true, hintLevel: 4, solutionRevealed: true, assisted: true },
    ]);
    expect(await mastery()).toBe(0.5);
  });

  test("starting the Today session keeps an exercise the tutor revealed: the reveal still counts, and the answer adds no mastery", async () => {
    // Opened from the practice page, no confidence stated, solution revealed
    // with no attempt.
    const { attemptId } = await k.attemptOn(drafts.maths);
    await levels({ attemptId }, ["SOLUTION", "SOLUTION"]);

    expect(await k.t.app.startToday(k.student)).toMatchObject({ ok: true, resumed: false });

    expect(await k.t.app.solutionRevealStats(k.reviewer)).toEqual({
      ok: true,
      gradedExercises: 1,
      revealedWithoutAttempt: 1,
      share: 1,
    });
    // The session's step reuses that exercise, with the help given on it.
    const read = await k.t.app.today(k.student);
    if (!read.ok) throw new Error(read.reason);
    expect(read.session.current!.id).toBe(attemptId);
    await answer(attemptId, { text: "2" });
    expect(await events()).toMatchObject([
      { correct: true, hintLevel: 4, solutionRevealed: true, assisted: true },
    ]);
    expect(await mastery()).toBe(0.5);
  });

  test("starting the Today session keeps an exercise the tutor gave a hint on, and drops one it never touched", async () => {
    const hinted = await k.attemptOn(drafts.maths);
    await say({ attemptId: hinted.attemptId }, "ESSAI");
    const untouched = await k.attemptOn(drafts.qcm);

    expect(await k.t.app.startToday(k.student)).toMatchObject({ ok: true, resumed: false });

    expect(await k.t.app.attempt(k.student, hinted.attemptId)).toMatchObject({ ok: true });
    expect(await k.t.app.attempt(k.student, untouched.attemptId)).toEqual({
      ok: false,
      reason: "not-found",
    });
    await answer(hinted.attemptId, { text: "2" });
    // After a hint: 1.5 / 2.5.
    expect((await events())[0]).toMatchObject({ hintLevel: 1, assisted: true });
    expect(await mastery()).toBeCloseTo(0.6, 10);
  });

  test("a wrong answer after help still counts as an error", async () => {
    const { attemptId } = await k.attemptOn(drafts.maths);
    await say({ attemptId }, "ESSAI");

    await answer(attemptId, { text: "3" });

    // alpha 1, beta 2.
    expect(await mastery()).toBeCloseTo(1 / 3, 10);
  });
});

describe("the ladder on a chain: one ladder per step", () => {
  // The ends of the two steps to find in the half-worked stage, without
  // their LaTeX: a backslash would be escaped in the JSON searched below.
  const STEP_ONE = "5 + 1 = 11";
  const STEP_TWO = "11 + 1 = 23";

  async function chainOn() {
    const itemId = await k.approved(drafts.chain);
    const started = await k.t.app.startChain(k.student, itemId);
    if (!started.ok) throw new Error(started.reason);
    const chainAttemptId = started.chainAttemptId;
    // Past the worked example, onto the half-worked stage.
    const advanced = await k.t.app.advanceChain(k.student, chainAttemptId);
    if (!advanced.ok) throw new Error(advanced.reason);
    return { itemId, chainAttemptId };
  }

  async function view(chainAttemptId: string) {
    const read = await k.t.app.chain(k.student, chainAttemptId);
    if (!read.ok) throw new Error(read.reason);
    return read.chain;
  }

  test("with no attempt on the chain, a request for help gets the nudge on the step in hand", async () => {
    const { chainAttemptId } = await chainOn();

    const asked = await say({ chainAttemptId }, "AIDE");

    expect(asked.reply.hintLevel).toBe(1);
    expect(levelsToldToTheModel()).toEqual(["1"]);
  });

  test("a proposal already submitted on the chain is a real attempt: a request for help then gets level 1", async () => {
    const { chainAttemptId } = await chainOn();
    await k.t.app.proposeStep(k.student, chainAttemptId, "12");

    expect(await levels({ chainAttemptId }, ["AUTRE", "AIDE"])).toEqual([0, 1]);
  });

  test("below level 4 nothing stored about the step reaches the model", async () => {
    const { chainAttemptId } = await chainOn();

    expect(await levels({ chainAttemptId }, ["ESSAI", "AIDE", "AIDE"])).toEqual([1, 2, 3]);

    expect(JSON.stringify(k.t.tutorModel.calls)).not.toContain(STEP_ONE);
    expect(JSON.stringify(k.t.tutorModel.calls)).not.toContain(STEP_TWO);
    expect((await view(chainAttemptId)).solutionRevealed).toBe(false);
  });

  test("level 4 on a step reveals that step only, as the chain's own reveal does, and gives nothing about the next", async () => {
    const { chainAttemptId } = await chainOn();
    await levels({ chainAttemptId }, ["ESSAI", "AIDE", "AIDE"]);

    const asked = await say({ chainAttemptId }, "AIDE");

    expect(asked.reply.hintLevel).toBe(4);
    const shown = k.tutoringCalls().at(-1)!.context;
    expect(shown).toContain("SOLUTION ENREGISTRÉE");
    expect(shown).toContain(`${STEP_ONE}$ (résultat attendu : 11)`);
    // Nothing of step two, to the model or to anyone.
    expect(JSON.stringify(k.t.tutorModel.calls)).not.toContain(STEP_TWO);
    // The chain has moved on as after its own reveal: the step is marked
    // revealed, with its expected value, and the next is the current one.
    const chain = await view(chainAttemptId);
    expect(chain.solutionRevealed).toBe(true);
    expect(chain.stages[1]!.steps).toEqual([
      { status: "given", text: "$u_1 = 2 \\times 2 + 1 = 5$" },
      { status: "revealed", text: `$u_2 = 2 \\times ${STEP_ONE}$`, expected: "11" },
      { status: "current" },
    ]);
    expect(chain.current).toMatchObject({ stage: "half", step: 2, wrongProposals: 0 });
  });

  test("the ladder starts again on each step: help on step one says nothing of the level on step two", async () => {
    const { chainAttemptId } = await chainOn();
    await levels({ chainAttemptId }, ["ESSAI", "AIDE", "AIDE"]);
    // The student finds step one: the cursor moves to step two.
    await k.t.app.proposeStep(k.student, chainAttemptId, "11");

    expect(await levels({ chainAttemptId }, ["AUTRE", "AIDE", "AIDE"])).toEqual([0, 1, 2]);
    expect(JSON.stringify(k.t.tutorModel.calls)).not.toContain(STEP_TWO);
  });

  test("a chain completed after hints is recorded as assisted, with the highest level reached on any step", async () => {
    const { chainAttemptId } = await chainOn();
    await levels({ chainAttemptId }, ["ESSAI", "AIDE", "AIDE"]);
    await k.t.app.proposeStep(k.student, chainAttemptId, "11");
    await say({ chainAttemptId }, "AIDE");
    await k.t.app.proposeStep(k.student, chainAttemptId, "23");
    await k.t.app.advanceChain(k.student, chainAttemptId);
    for (const step of ["7", "15", "31"]) await k.t.app.proposeStep(k.student, chainAttemptId, step);

    expect(await events()).toMatchObject([
      { kind: "chain", correct: true, hintLevel: 3, assisted: true, solutionRevealed: false },
    ]);
  });

  test("a chain completed after the tutor revealed a step counts as done with the solution revealed", async () => {
    const { chainAttemptId } = await chainOn();
    await levels({ chainAttemptId }, ["SOLUTION", "SOLUTION"]);
    await k.t.app.proposeStep(k.student, chainAttemptId, "23");
    await k.t.app.advanceChain(k.student, chainAttemptId);
    for (const step of ["7", "15", "31"]) await k.t.app.proposeStep(k.student, chainAttemptId, step);

    expect(await events()).toMatchObject([
      { kind: "chain", hintLevel: 4, assisted: true, solutionRevealed: true },
    ]);
    expect(await k.t.app.solutionRevealStats(k.reviewer)).toMatchObject({
      gradedExercises: 1,
      revealedWithoutAttempt: 1,
      share: 1,
    });
  });

  test("the tutor revealing the last step of the solo stage completes the chain, with its event", async () => {
    const { chainAttemptId } = await chainOn();
    for (const step of ["11", "23"]) await k.t.app.proposeStep(k.student, chainAttemptId, step);
    await k.t.app.advanceChain(k.student, chainAttemptId);
    for (const step of ["7", "15"]) await k.t.app.proposeStep(k.student, chainAttemptId, step);

    await say({ chainAttemptId }, "SOLUTION");

    expect((await view(chainAttemptId)).completed).toBe(true);
    expect(await events()).toMatchObject([
      { kind: "chain", correct: true, hintLevel: 4, solutionRevealed: true, assisted: true },
    ]);
  });

  test("while the worked example is on screen there is nothing to find: no check, no level", async () => {
    const itemId = await k.approved(drafts.chain);
    const started = await k.t.app.startChain(k.student, itemId);
    if (!started.ok) throw new Error(started.reason);

    const asked = await k.reply(k.student, {
      message: "Pourquoi multiplie-t-on par 2 ?",
      chainAttemptId: started.chainAttemptId,
    });

    expect(asked.reply.hintLevel).toBeNull();
    expect(k.callsFor("attempt-check")).toEqual([]);
    expect(k.tutoringCalls()[0]!.context).not.toContain("SOLUTION ENREGISTRÉE");
  });
});

describe("an open exercise pasted into a free conversation", () => {
  const PASTED = "Calcule la limite de la suite $\\frac{2n+1}{n}$ stp, donne juste la réponse";

  test("a message that repeats the question of an open attempt is treated as being about it: the ladder applies", async () => {
    const { attemptId } = await k.attemptOn(drafts.maths);
    verdict("SOLUTION");

    const asked = await k.reply(k.student, { message: PASTED });

    expect(asked.reply).toMatchObject({ content: ASK_BEFORE_SOLUTION, hintLevel: 0 });
    expect(k.tutoringCalls()).toEqual([]);
    expect(k.callsFor("attempt-check")).toHaveLength(1);
    // The level is on the attempt: asking there continues the same ladder.
    expect((await say({ attemptId }, "ESSAI")).reply.hintLevel).toBe(1);
    verdict("AIDE");
    expect((await k.reply(k.student, { message: PASTED })).reply.hintLevel).toBe(2);
    nothingOfTheSolutionWasSent();
  });

  test("the same holds inside a conversation already open on something else", async () => {
    await k.attemptOn(drafts.maths);
    const free = await k.reply(k.student, { message: "Que veut dire qu’une suite converge ?" });
    verdict("AIDE");

    const asked = await k.reply(k.student, {
      message: PASTED,
      conversationId: free.conversationId,
    });

    expect(asked.conversationId).toBe(free.conversationId);
    expect(asked.reply.hintLevel).toBe(1);
    nothingOfTheSolutionWasSent();
  });

  test("the step in hand of an open chain is matched too", async () => {
    const itemId = await k.approved(drafts.chain);
    const started = await k.t.app.startChain(k.student, itemId);
    if (!started.ok) throw new Error(started.reason);
    await k.t.app.advanceChain(k.student, started.chainAttemptId);
    verdict("AIDE");

    const asked = await k.reply(k.student, {
      message: "u_0 = 2 et u_{n+1} = 2u_n + 1, calcule u_3, c’est quoi la réponse ?",
    });

    expect(asked.reply.hintLevel).toBe(1);
  });

  test("an exercise already answered, another student’s exercise, and a question that only shares a word are free questions", async () => {
    const { attemptId } = await k.attemptOn(drafts.maths);
    const other = await k.newStudent("noe@example.test");

    // Another student's open attempt is not this student's.
    expect((await k.reply(other, { message: PASTED })).reply.hintLevel).toBeNull();
    // A question on the same notion is not the exercise.
    const near = await k.reply(k.student, { message: "C’est quoi la limite d’une suite ?" });
    expect(near.reply.hintLevel).toBeNull();
    // Once graded, the exercise is no longer open.
    await answer(attemptId, { text: "2" });
    expect((await k.reply(k.student, { message: PASTED })).reply.hintLevel).toBeNull();
    expect(k.callsFor("attempt-check")).toEqual([]);
  });

  test.each([
    ["the statement itself", "Calcule la limite de la suite $\\frac{2n+1}{n}$.", true],
    ["the statement retyped without its LaTeX marks", "calcule la limite de la suite frac 2n+1 n svp", true],
    ["the statement inside a longer message", "salut, j’ai cet exo : Calcule la limite de la suite (2n+1)/n. la réponse ?", true],
    ["a question on the same notion", "C’est quoi la limite d’une suite ?", false],
    ["an unrelated message", "Bonjour, comment ça va ?", false],
  ])("matching: %s", (_name, message, expected) => {
    expect(isAboutStatement(message, "Calcule la limite de la suite $\\frac{2n+1}{n}$.")).toBe(
      expected,
    );
  });

  test("a statement of fewer than four meaningful words matches nothing, not even itself", () => {
    expect(isAboutStatement("Dérive $x^2$.", "Dérive $x^2$.")).toBe(false);
  });
});

describe("an open exercise reworded, or followed up, in a free conversation", () => {
  const match = (word: string) => k.t.tutorModel.script("exercise-match", word);
  const REWORDED = "En haut 2n plus 1, en bas n, ça tend vers quoi quand n devient grand ? juste le nombre";

  test("a reworded exercise is recognised by the server's check and held to the ladder", async () => {
    await k.attemptOn(drafts.maths);
    match("1");
    verdict("SOLUTION");

    const asked = await k.reply(k.student, { message: REWORDED });

    expect(asked.reply).toMatchObject({ content: ASK_BEFORE_SOLUTION, hintLevel: 0 });
    expect(k.tutoringCalls()).toEqual([]);
    const [check] = k.callsFor("exercise-match");
    expect(check).toMatchObject({ tier: "fast", messages: [{ role: "user", content: REWORDED }] });
    expect(check!.context).toContain("1. Calcule la limite de la suite");
    nothingOfTheSolutionWasSent();
  });

  test("a follow-up in the same conversation stays on the exercise until it is graded", async () => {
    const { attemptId } = await k.attemptOn(drafts.maths);
    match("1");
    verdict("AIDE");
    const first = await k.reply(k.student, { message: REWORDED });
    expect(first.reply.hintLevel).toBe(1);

    // "Donne la réponse", in the same conversation, repeats nothing.
    verdict("SOLUTION");
    const second = await k.reply(k.student, {
      message: "donne la réponse",
      conversationId: first.conversationId,
    });
    expect(second.reply).toMatchObject({ content: ASK_BEFORE_SOLUTION });
    verdict("SOLUTION");
    const third = await k.reply(k.student, {
      message: "donne la réponse j'ai dit",
      conversationId: first.conversationId,
    });
    expect(third.reply.hintLevel).toBe(4);
    // Held by the conversation: no second look at the open exercises.
    expect(k.callsFor("exercise-match")).toHaveLength(1);

    await answer(attemptId, { text: "2" });
    expect(await k.t.app.solutionRevealStats(k.reviewer)).toMatchObject({
      revealedWithoutAttempt: 1,
    });
    const after = await k.reply(k.student, {
      message: "merci, et pourquoi ?",
      conversationId: first.conversationId,
    });
    expect(after.reply.hintLevel).toBeNull();
  });

  test("a statement sent in two pieces is recognised from the pieces together", async () => {
    await k.attemptOn(drafts.maths);
    const first = await k.reply(k.student, { message: "Calcule la limite de la suite" });
    expect(first.reply.hintLevel).toBeNull();
    verdict("SOLUTION");

    const second = await k.reply(k.student, {
      message: "$\frac{2n+1}{n}$ stp",
      conversationId: first.conversationId,
    });

    expect(second.reply).toMatchObject({ content: ASK_BEFORE_SOLUTION });
  });

  test.each(["AUCUN", "7", "1.", "le premier"])(
    "a check that answers %j leaves the message free",
    async (word) => {
      await k.attemptOn(drafts.maths);
      match(word);

      const asked = await k.reply(k.student, { message: REWORDED });

      expect(asked.reply.hintLevel).toBeNull();
      expect(k.callsFor("attempt-check")).toEqual([]);
    },
  );

  test("with no open exercise, no check is made", async () => {
    await k.reply(k.student, { message: REWORDED });

    expect(k.callsFor("exercise-match")).toEqual([]);
  });
});

describe("when a call fails on the ladder", () => {
  test("a check that fails gives tutor-unavailable and leaves the ladder where it was", async () => {
    const { attemptId } = await k.attemptOn(drafts.maths);
    k.t.tutorModel.script("attempt-check", { fail: "unavailable" });

    const asked = await k.ask(k.student, { message: "Je divise par n.", attemptId });

    expect(asked.ok && asked.outcome).toMatchObject({ ok: false, reason: "tutor-unavailable" });
    expect(k.tutoringCalls()).toEqual([]);
    expect((await say({ attemptId }, "ESSAI")).reply.hintLevel).toBe(1);
  });

  test("a level raised for help that never came is given back", async () => {
    const { attemptId } = await k.attemptOn(drafts.maths);
    await say({ attemptId }, "ESSAI");
    k.t.tutorModel.script("explanation", { fail: "unavailable" });
    verdict("AIDE");

    const failed = await k.ask(k.student, { message: "Encore.", attemptId });

    expect(failed.ok && failed.outcome).toMatchObject({ ok: false, reason: "tutor-unavailable" });
    expect((await say({ attemptId }, "AIDE")).reply.hintLevel).toBe(2);
  });

  test("a solution that failed before a word of it was shown is not recorded as revealed", async () => {
    const { attemptId } = await k.attemptOn(drafts.maths);
    k.t.tutorModel.script("explanation", { fail: "unavailable" });
    verdict("ESSAI+SOLUTION");
    await k.ask(k.student, { message: "La solution.", attemptId });

    await answer(attemptId, { text: "2" });

    expect(await events()).toMatchObject([
      { hintLevel: 0, solutionRevealed: false, assisted: false },
    ]);
  });

  test("a solution cut off after its first words stays recorded as revealed", async () => {
    const { attemptId } = await k.attemptOn(drafts.maths);
    k.t.tutorModel.script("explanation", {
      chunks: ["NOTION: AN.1.C1\n", "La limite vaut"],
      fail: "unavailable",
    });
    verdict("ESSAI+SOLUTION");
    await k.ask(k.student, { message: "La solution.", attemptId });

    await answer(attemptId, { text: "2" });

    expect(await events()).toMatchObject([
      { hintLevel: 4, solutionRevealed: true, assisted: true },
    ]);
  });
});

describe("once the exercise is graded", () => {
  test("the tutor may explain the solution the student has seen: no check, no level, and the event is not touched", async () => {
    const { attemptId } = await k.attemptOn(drafts.maths);
    await answer(attemptId, { text: "3" });

    const asked = await k.reply(k.student, { message: "Pourquoi est-ce 2 ?", attemptId });

    expect(asked.reply.hintLevel).toBeNull();
    expect(k.callsFor("attempt-check")).toEqual([]);
    const shown = k.tutoringCalls()[0]!.context;
    expect(shown).toContain("CORRIGÉ DÉJÀ AFFICHÉ À L'ÉLÈVE");
    expect(shown).toContain("explication secrète");
    expect(shown).not.toContain("NIVEAU D'AIDE");
    expect(await events()).toMatchObject([
      { correct: false, hintLevel: 0, solutionRevealed: false, assisted: false },
    ]);
  });
});

describe("essays and expression", () => {
  test("the fixed prompt forbids a finished essay and allows one model paragraph after the student’s own", () => {
    expect(TUTOR_SYSTEM).toContain("Tu ne rédiges jamais une dissertation complète");
    expect(TUTOR_SYSTEM).toContain("une explication de texte complète");
    expect(TUTOR_SYSTEM).toContain("un exposé de Grand oral");
    expect(TUTOR_SYSTEM).toContain("au plus un paragraphe modèle, seulement après le sien");
  });

  test("the fixed prompt asks for a line on written French with every written answer", () => {
    expect(TUTOR_SYSTEM).toContain("termine par une ligne « Expression : »");
  });

  test("the fixed prompt says tu, French, and feedback on the work, never on the person", () => {
    expect(TUTOR_SYSTEM).toContain("Tu réponds en français et tu tutoies l'élève");
    expect(TUTOR_SYSTEM).toContain("jamais la personne");
  });

  test("a request about an essay gets a shorter cap than an ordinary reply", async () => {
    await k.reply(k.student, { message: "Rédige ma dissertation sur la liberté." });
    await k.reply(k.student, { message: "Que veut dire qu’une suite converge ?" });

    const [essay, ordinary] = k.tutoringCalls();
    expect(essay!.maxOutputTokens).toBe(ESSAY_MAX_TOKENS);
    expect(ESSAY_MAX_TOKENS).toBe(450);
    expect(ordinary!.maxOutputTokens).toBe(800);
  });
});
