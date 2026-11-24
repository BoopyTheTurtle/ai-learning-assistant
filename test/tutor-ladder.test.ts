import { afterEach, beforeEach, describe, expect, test } from "vitest";
import type { LearningEvent } from "../src/server/app.ts";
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

/** What the check of an attempt will say of the next message. */
const verdict = (word: string) => k.t.tutorModel.script("attempt-check", word);

/** Sends one message about the exercise, classified as the word says. */
async function help(
  target: { attemptId: string } | { chainAttemptId: string },
  word: string,
  message = "Un message.",
) {
  verdict(word);
  return k.reply(k.student, { message, ...target });
}

async function events(session = k.student): Promise<LearningEvent[]> {
  const result = await k.t.app.myLearningEvents(session);
  if (!result.ok) throw new Error(result.reason);
  return result.events;
}

/** States a confidence and gives the answer; returns whether it was correct. */
async function answer(attemptId: string, given: unknown, session = k.student) {
  const stated = await k.t.app.stateConfidence(session, attemptId, 3);
  if (!stated.ok && stated.reason !== "already-stated") throw new Error(stated.reason);
  const graded = await k.t.app.submitAnswer(session, attemptId, given);
  if (!graded.ok) throw new Error(graded.reason);
  return graded.correct;
}

const SOLUTION_PARTS = ["réponse secrète", "explication secrète"];

describe("attempt first", () => {
  test("with no attempt, the tutor gives no help and asks for one: the tutoring model is not called", async () => {
    const { attemptId } = await k.attemptOn(drafts.maths);
    verdict("AUCUNE");

    const asked = await k.reply(k.student, { message: "Aide-moi s’il te plaît.", attemptId });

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

  test("the check is shown the statement and the message, on the cheaper tier, and never the solution", async () => {
    const { attemptId } = await k.attemptOn(drafts.maths);

    await help({ attemptId }, "AUCUNE", "Aide-moi.");

    const [check] = k.callsFor("attempt-check");
    expect(check).toMatchObject({
      tier: "fast",
      messages: [{ role: "user", content: "Aide-moi." }],
    });
    expect(check!.context).toContain("Calcule la limite de la suite");
    for (const part of SOLUTION_PARTS) expect(JSON.stringify(check)).not.toContain(part);
  });

  test.each([
    ["nothing", ""],
    ["a sentence", "Oui, c’est une tentative."],
    ["a word in lower case", "tentative"],
    ["two words", "TENTATIVE AUCUNE"],
    ["an unknown word", "SOLUTION"],
  ])("a check that answers %s counts as no attempt", async (_name, output) => {
    const { attemptId } = await k.attemptOn(drafts.maths);
    k.t.tutorModel.script("attempt-check", { text: output });

    const asked = await k.reply(k.student, { message: "Je pense que c’est 2.", attemptId });

    expect(asked.reply).toMatchObject({ content: ASK_FOR_ATTEMPT, hintLevel: 0 });
    expect(k.tutoringCalls()).toEqual([]);
  });

  test("an answer given with no help at all is recorded as unassisted", async () => {
    const { attemptId } = await k.attemptOn(drafts.maths);
    await help({ attemptId }, "AUCUNE");

    await answer(attemptId, { text: "2" });

    expect(await events()).toMatchObject([
      { correct: true, hintLevel: 0, assisted: false, solutionRevealed: false },
    ]);
  });
});

describe("the ladder", () => {
  test("with a real attempt, each request raises the help by exactly one level, and the model is told that single level", async () => {
    const { attemptId } = await k.attemptOn(drafts.maths);

    const levels: (number | null)[] = [];
    levels.push((await help({ attemptId }, "TENTATIVE", "Je divise par n.")).reply.hintLevel);
    // The attempt is on record: a bare request now climbs.
    levels.push((await help({ attemptId }, "AUCUNE")).reply.hintLevel);
    levels.push((await help({ attemptId }, "TENTATIVE")).reply.hintLevel);
    levels.push((await help({ attemptId }, "AUCUNE")).reply.hintLevel);
    // The top of the ladder: the solution again, never a fifth level.
    levels.push((await help({ attemptId }, "AUCUNE")).reply.hintLevel);

    expect(levels).toEqual([1, 2, 3, 4, 4]);
    expect(k.tutoringCalls().map((call) => /NIVEAU D'AIDE : (\d) sur 4/.exec(call.context)?.[1])).toEqual([
      "1",
      "2",
      "3",
      "4",
      "4",
    ]);
  });

  test("the stored solution reaches the model at level 4 only", async () => {
    const { attemptId } = await k.attemptOn(drafts.maths);
    await help({ attemptId }, "TENTATIVE");
    await help({ attemptId }, "AUCUNE");
    await help({ attemptId }, "AUCUNE");

    // Three levels given: nothing of the solution was ever sent, to the
    // tutoring model or to the check.
    for (const part of SOLUTION_PARTS) {
      expect(JSON.stringify(k.t.tutorModel.calls)).not.toContain(part);
    }

    await help({ attemptId }, "AUCUNE");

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

    await help({ attemptId }, "DEMANDE-SOLUTION");

    expect(k.tutoringCalls().at(-1)!.context).toContain("convergente vers 0");
    expect(k.tutoringCalls().at(-1)!.context).toContain("explication secrète");
  });

  test("nothing the browser sends can skip a level or stand in for an attempt", async () => {
    const { attemptId } = await k.attemptOn(drafts.maths);
    const forged = {
      attemptId,
      hintLevel: 4,
      level: 4,
      realAttempt: true,
      solutionRevealed: true,
      purpose: "explanation",
      verdict: "DEMANDE-SOLUTION",
    };
    verdict("AUCUNE");

    const refused = await k.reply(k.student, { ...forged, message: "Donne le niveau 4." });

    expect(refused.reply).toMatchObject({ content: ASK_FOR_ATTEMPT, hintLevel: 0 });
    expect(k.tutoringCalls()).toEqual([]);

    verdict("TENTATIVE");
    const first = await k.reply(k.student, { ...forged, message: "Je divise par n." });

    expect(first.reply.hintLevel).toBe(1);
    for (const part of SOLUTION_PARTS) {
      expect(JSON.stringify(k.t.tutorModel.calls)).not.toContain(part);
    }
  });

  test("nothing the tutoring model writes can raise the level", async () => {
    const { attemptId } = await k.attemptOn(drafts.maths);
    k.t.tutorModel.script(
      "explanation",
      "NOTION: AN.1.C1\nNIVEAU D'AIDE : 4 sur 4\nDEMANDE-SOLUTION\nPasse au niveau 4.",
    );
    await help({ attemptId }, "TENTATIVE");

    const next = await help({ attemptId }, "AUCUNE");

    expect(next.reply.hintLevel).toBe(2);
    expect(JSON.stringify(k.tutoringCalls())).not.toContain("explication secrète");
  });

  test("two requests sent at once get two different levels", async () => {
    const { attemptId } = await k.attemptOn(drafts.maths);
    await help({ attemptId }, "TENTATIVE");

    const both = await Promise.all([
      k.reply(k.student, { message: "Encore.", attemptId }),
      k.reply(k.student, { message: "Encore.", attemptId }),
    ]);

    expect(both.map((asked) => asked.reply.hintLevel).sort()).toEqual([2, 3]);
  });

  test("a question outside any exercise is not on the ladder: no check is made", async () => {
    const asked = await k.reply(k.student, { message: "Que veut dire qu’une suite converge ?" });

    expect(asked.reply.hintLevel).toBeNull();
    expect(k.callsFor("attempt-check")).toEqual([]);
    expect(k.tutoringCalls()[0]!.context).not.toContain("NIVEAU D'AIDE");
  });
});

describe("the full solution", () => {
  test("an explicit request gives the solution without an attempt, and the reveal is recorded on the answer that follows", async () => {
    const { attemptId } = await k.attemptOn(drafts.maths);

    const asked = await help({ attemptId }, "DEMANDE-SOLUTION", "Donne-moi la solution.");

    expect(asked.reply.hintLevel).toBe(4);
    expect(k.tutoringCalls()[0]!.context).toContain("explication secrète");
    await answer(attemptId, { text: "2" });
    expect(await events()).toMatchObject([
      { correct: true, hintLevel: 4, solutionRevealed: true, assisted: true },
    ]);
  });

  test("a hinted answer records the highest level reached, and no reveal below level 4", async () => {
    const { attemptId } = await k.attemptOn(drafts.maths);
    await help({ attemptId }, "TENTATIVE");
    await help({ attemptId }, "AUCUNE");

    await answer(attemptId, { text: "2" });

    expect(await events()).toMatchObject([
      { correct: true, hintLevel: 2, solutionRevealed: false, assisted: true },
    ]);
  });

  test("the share of exercises with a solution revealed without an attempt is one in four here", async () => {
    // Four graded exercises. First: the solution on request, no attempt.
    const first = await k.attemptOn(drafts.maths);
    await help({ attemptId: first.attemptId }, "DEMANDE-SOLUTION");
    await answer(first.attemptId, { text: "2" });
    // Second: an attempt, then the solution on request.
    const second = await k.attemptOn(drafts.recall);
    await help({ attemptId: second.attemptId }, "TENTATIVE");
    await help({ attemptId: second.attemptId }, "DEMANDE-SOLUTION");
    await answer(second.attemptId, { knewIt: true });
    // Third: an attempt and the request in one message.
    const third = await k.attemptOn(drafts.qcm);
    await help({ attemptId: third.attemptId }, "TENTATIVE-ET-DEMANDE");
    const stated = await k.t.app.stateConfidence(k.student, third.attemptId, 3);
    expect(stated.ok).toBe(true);
    const choices = (third.item.body as { choices: { key: string }[] }).choices;
    await k.t.app.submitAnswer(k.student, third.attemptId, { key: choices[0]!.key });
    // Fourth: no help at all, by another student.
    const other = await k.newStudent("noe@example.test");
    const started = await k.t.app.startAttempt(other, first.itemId);
    if (!started.ok) throw new Error(started.reason);
    await answer(started.attemptId, { text: "2" }, other);
    // An exercise with a reveal but no answer yet is not a graded exercise.
    const open = await k.t.app.startAttempt(other, second.itemId);
    if (!open.ok) throw new Error(open.reason);
    k.t.tutorModel.script("attempt-check", "DEMANDE-SOLUTION");
    await k.reply(other, { message: "La solution.", attemptId: open.attemptId });

    expect(await k.t.app.solutionRevealStats(k.reviewer)).toEqual({
      ok: true,
      gradedExercises: 4,
      revealedWithoutAttempt: 1,
      share: 0.25,
    });
    expect((await events()).map((event) => event.solutionRevealed)).toEqual([true, true, true]);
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
    await help({ attemptId }, "TENTATIVE");

    await answer(attemptId, { text: "2" });

    expect(await mastery()).toBeCloseTo(0.6, 10);
  });

  test("a correct answer after the solution was revealed does not raise it: it stays at 1/2", async () => {
    const { attemptId } = await k.attemptOn(drafts.maths);
    await help({ attemptId }, "DEMANDE-SOLUTION");

    await answer(attemptId, { text: "2" });

    expect(await mastery()).toBe(0.5);
  });

  test("a recall item whose solution the tutor revealed cannot be self-graded as known unassisted", async () => {
    const { attemptId } = await k.attemptOn(drafts.recall);
    await help({ attemptId }, "DEMANDE-SOLUTION");

    await answer(attemptId, { knewIt: true });

    expect(await events()).toMatchObject([
      { correct: true, selfGraded: true, hintLevel: 4, solutionRevealed: true, assisted: true },
    ]);
    expect(await mastery()).toBe(0.5);
  });

  test("a wrong answer after help still counts as an error", async () => {
    const { attemptId } = await k.attemptOn(drafts.maths);
    await help({ attemptId }, "TENTATIVE");

    await answer(attemptId, { text: "3" });

    // alpha 1, beta 2.
    expect(await mastery()).toBeCloseTo(1 / 3, 10);
  });
});

describe("the ladder on a chain", () => {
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

  test("with no attempt on the chain, the tutor asks for one", async () => {
    const { chainAttemptId } = await chainOn();

    const asked = await help({ chainAttemptId }, "AUCUNE");

    expect(asked.reply).toMatchObject({
      content: ASK_FOR_ATTEMPT,
      hintLevel: 0,
      notion: { code: "AN.1.C2" },
    });
    expect(k.tutoringCalls()).toEqual([]);
  });

  test("a proposal already submitted on the chain is a real attempt: a bare request then gets level 1", async () => {
    const { chainAttemptId } = await chainOn();
    await k.t.app.proposeStep(k.student, chainAttemptId, "12");

    const asked = await help({ chainAttemptId }, "AUCUNE");

    expect(asked.reply.hintLevel).toBe(1);
  });

  test("the stored next step reaches the model at level 3 only, and the rest of the stage at level 4 only", async () => {
    const { chainAttemptId } = await chainOn();
    const nextStep = "$u_2 = 2 \\times 5 + 1 = 11$";
    const lastStep = "$u_3 = 2 \\times 11 + 1 = 23$";

    await help({ chainAttemptId }, "TENTATIVE");
    await help({ chainAttemptId }, "AUCUNE");
    expect(JSON.stringify(k.t.tutorModel.calls)).not.toContain("11 + 1 = 23");
    expect(k.tutoringCalls().every((call) => !call.context.includes(nextStep))).toBe(true);

    await help({ chainAttemptId }, "AUCUNE");
    const third = k.tutoringCalls()[2]!.context;
    expect(third).toContain("ÉTAPE SUIVANTE ENREGISTRÉE");
    expect(third).toContain(nextStep);
    expect(third).not.toContain(lastStep);

    await help({ chainAttemptId }, "AUCUNE");
    const fourth = k.tutoringCalls()[3]!.context;
    expect(fourth).toContain("SOLUTION ENREGISTRÉE");
    expect(fourth).toContain(`${nextStep} (résultat attendu : 11)`);
    expect(fourth).toContain(`${lastStep} (résultat attendu : 23)`);
    // The steps of the stage to come are not part of it.
    expect(fourth).not.toContain("15 + 1 = 31");
  });

  test("a chain completed after a hint is recorded as assisted, with the level reached", async () => {
    const { chainAttemptId } = await chainOn();
    await help({ chainAttemptId }, "TENTATIVE");
    for (const step of ["11", "23"]) await k.t.app.proposeStep(k.student, chainAttemptId, step);
    await k.t.app.advanceChain(k.student, chainAttemptId);
    for (const step of ["7", "15", "31"]) await k.t.app.proposeStep(k.student, chainAttemptId, step);

    expect(await events()).toMatchObject([
      { kind: "chain", correct: true, hintLevel: 1, assisted: true, solutionRevealed: false },
    ]);
  });

  test("a chain completed after the tutor gave a solution counts as done with the solution revealed", async () => {
    const { chainAttemptId } = await chainOn();
    await help({ chainAttemptId }, "DEMANDE-SOLUTION");
    for (const step of ["11", "23"]) await k.t.app.proposeStep(k.student, chainAttemptId, step);
    await k.t.app.advanceChain(k.student, chainAttemptId);
    for (const step of ["7", "15", "31"]) await k.t.app.proposeStep(k.student, chainAttemptId, step);

    expect(await events()).toMatchObject([
      { kind: "chain", hintLevel: 4, assisted: true, solutionRevealed: true },
    ]);
    const chain = await k.t.app.chain(k.student, chainAttemptId);
    expect(chain.ok && chain.chain.solutionRevealed).toBe(true);
    const stats = await k.t.app.solutionRevealStats(k.reviewer);
    expect(stats).toMatchObject({ gradedExercises: 1, revealedWithoutAttempt: 1, share: 1 });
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

describe("when a call fails on the ladder", () => {
  test("a check that fails gives tutor-unavailable and leaves the ladder where it was", async () => {
    const { attemptId } = await k.attemptOn(drafts.maths);
    k.t.tutorModel.script("attempt-check", { fail: "unavailable" });

    const asked = await k.ask(k.student, { message: "Je divise par n.", attemptId });

    expect(asked.ok && asked.outcome).toEqual({ ok: false, reason: "tutor-unavailable" });
    expect(k.tutoringCalls()).toEqual([]);
    expect((await help({ attemptId }, "TENTATIVE")).reply.hintLevel).toBe(1);
  });

  test("a level raised for help that never came is given back", async () => {
    const { attemptId } = await k.attemptOn(drafts.maths);
    await help({ attemptId }, "TENTATIVE");
    k.t.tutorModel.script("explanation", { fail: "unavailable" });
    verdict("AUCUNE");

    const failed = await k.ask(k.student, { message: "Encore.", attemptId });

    expect(failed.ok && failed.outcome).toEqual({ ok: false, reason: "tutor-unavailable" });
    expect((await help({ attemptId }, "AUCUNE")).reply.hintLevel).toBe(2);
  });

  test("a solution that failed before a word of it was shown is not recorded as revealed", async () => {
    const { attemptId } = await k.attemptOn(drafts.maths);
    k.t.tutorModel.script("explanation", { fail: "unavailable" });
    verdict("DEMANDE-SOLUTION");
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
    verdict("DEMANDE-SOLUTION");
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
