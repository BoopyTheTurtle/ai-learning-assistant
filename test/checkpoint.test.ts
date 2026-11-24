import { afterEach, beforeEach, describe, expect, test } from "vitest";
import type { CheckpointView, PracticeItem } from "../src/server/app.ts";
import { checkpointGain } from "../src/server/checkpoint.ts";
import { days, minutes } from "./harness.ts";
import { drafts, tutorKit, type TutorKit } from "./tutor-kit.ts";

// The fake clock starts on Monday 18 January 2027 at 09:00 in Paris: the
// first instant of a week, as far as the tests are concerned.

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
  body: {
    prompt: `Question ${ref} ?`,
    choices: [WRONG, RIGHT, "une autre réponse"],
    correct: 1,
    explanation: `Explication secrète de ${ref}.`,
  },
});

/** A short maths answer whose expected expression is 2. */
const maths = (ref: string, node = "AN.1.C1") => ({
  ref,
  nodes: [node],
  type: "short-answer",
  ...credits,
  body: {
    prompt: `Calcul ${ref} ?`,
    answer: "Solution secrète : $2$.",
    accept: { kind: "maths", expected: "2" },
  },
});

const keyOf = (item: PracticeItem, text: string): string => {
  const { choices } = item.body as { choices: { key: string; text: string }[] };
  return choices.find((choice) => choice.text === text)!.key;
};

/** Answers a QCM in ordinary practice: what makes its node a studied one. */
async function study(session: string, itemId: string, right = true): Promise<void> {
  const started = await k.t.app.startAttempt(session, itemId);
  if (!started.ok) throw new Error(`Start refused: ${started.reason}`);
  await k.t.app.stateConfidence(session, started.attemptId, 3);
  const graded = await k.t.app.submitAnswer(session, started.attemptId, {
    key: keyOf(started.item, right ? RIGHT : WRONG),
  });
  if (!graded.ok) throw new Error(`Answer refused: ${graded.reason}`);
}

/** Starts this week's checkpoint and reads it. */
async function opened(session: string): Promise<CheckpointView> {
  const started = await k.t.app.startCheckpoint(session);
  if (!started.ok) throw new Error(`Start refused: ${started.reason}`);
  const read = await k.t.app.checkpoint(session);
  if (!read.ok) throw new Error(`Read refused: ${read.reason}`);
  return read.checkpoint;
}

type Question = CheckpointView["questions"][number];

const answerQcm = (session: string, question: Question, right: boolean) =>
  k.t.app.answerCheckpointItem(session, question.position, {
    key: keyOf(question.item, right ? RIGHT : WRONG),
  });

/** Takes this week's checkpoint whole: the first `rights` answers are right. */
async function take(session: string, rights: number): Promise<string> {
  const checkpoint = await opened(session);
  for (const [index, question] of checkpoint.questions.entries()) {
    const answered = await answerQcm(session, question, index < rights);
    if (!answered.ok) throw new Error(`Answer refused: ${answered.reason}`);
  }
  return checkpoint.id;
}

async function overviewOf(session: string) {
  const read = await k.t.app.checkpoints(session);
  if (!read.ok) throw new Error(read.reason);
  return read.overview;
}

describe("offering the checkpoint", () => {
  test("a student who has answered nothing is offered none", async () => {
    await k.approved(qcm("c1-01"));

    expect(await overviewOf(k.student)).toEqual({
      week: "2027-01-18",
      status: "nothing-studied",
      results: [],
      gain: null,
    });
    expect(await k.t.app.startCheckpoint(k.student)).toEqual({
      ok: false,
      reason: "nothing-studied",
    });
  });

  test("it asks the questions of the notions the student has answered on, and of no other", async () => {
    const first = await k.approved(qcm("c1-01"));
    const second = await k.approved(qcm("c1-02"));
    const third = await k.approved(maths("c1-03"));
    await k.approved(qcm("c2-01", "AN.1.C2"));
    await study(k.student, first);

    expect((await overviewOf(k.student)).status).toBe("available");
    const checkpoint = await opened(k.student);

    expect(checkpoint.week).toBe("2027-01-18");
    expect(checkpoint.deadlineAt.getTime() - checkpoint.startedAt.getTime()).toBe(minutes(45));
    expect(checkpoint.questions.map((question) => question.item.id).sort()).toEqual(
      [first, second, third].sort(),
    );
    expect(checkpoint.questions.every((question) => !question.answered)).toBe(true);
    // Never answered comes before answered: the studied item is last.
    expect(checkpoint.questions.at(-1)!.item.id).toBe(first);
    expect(checkpoint.questions.find((q) => q.item.id === third)!.answerInput).toBe("maths");
    expect(JSON.stringify(checkpoint)).not.toContain("secrète");
    expect((await overviewOf(k.student)).status).toBe("open");
  });

  test("a recall item, which the student would grade themselves, is never asked", async () => {
    const asked = await k.approved(qcm("c1-01"));
    await k.approved(drafts.recall);
    await study(k.student, asked);

    const checkpoint = await opened(k.student);

    expect(checkpoint.questions.map((question) => question.item.id)).toEqual([asked]);
  });

  test("ten questions at most, spread across the studied notions, the unanswered ones first", async () => {
    // Twelve questions on the first notion and two on the second. One of
    // each is answered beforehand. Drawn in turn from each notion: the two
    // of the second, and eight of the first, the answered one left out.
    const refs = Array.from({ length: 12 }, (_, index) =>
      `c1-${String(index + 1).padStart(2, "0")}`,
    );
    const onFirst: string[] = [];
    for (const ref of refs) onFirst.push(await k.approved(qcm(ref)));
    const onSecond = [
      await k.approved(qcm("c2-01", "AN.1.C2")),
      await k.approved(qcm("c2-02", "AN.1.C2")),
    ];
    await study(k.student, onFirst[0]!);
    await study(k.student, onSecond[0]!);

    const checkpoint = await opened(k.student);

    expect(checkpoint.questions.map((question) => question.item.id)).toEqual([
      onFirst[1],
      onSecond[1],
      onFirst[2],
      onSecond[0],
      ...onFirst.slice(3, 9),
    ]);
    expect(checkpoint.questions.map((question) => question.position)).toEqual([
      0, 1, 2, 3, 4, 5, 6, 7, 8, 9,
    ]);
  });

  test("starting again while it is open returns the same checkpoint", async () => {
    await study(k.student, await k.approved(qcm("c1-01")));

    const first = await k.t.app.startCheckpoint(k.student);
    const again = await k.t.app.startCheckpoint(k.student);

    expect(first).toEqual({ ok: true, checkpointId: expect.any(String), resumed: false });
    expect(again).toEqual({ ...first, resumed: true });
  });

  test("of two starts sent at once, one checkpoint is created", async () => {
    await study(k.student, await k.approved(qcm("c1-01")));

    const [one, two] = await Promise.all([
      k.t.app.startCheckpoint(k.student),
      k.t.app.startCheckpoint(k.student),
    ]);

    if (!one.ok || !two.ok) throw new Error("refused");
    expect(one.checkpointId).toBe(two.checkpointId);
    expect([one.resumed, two.resumed].sort()).toEqual([false, true]);
  });

  test("one checkpoint a week: the next opens on Monday at midnight in Paris", async () => {
    await study(k.student, await k.approved(qcm("c1-01")));
    await take(k.student, 1);

    expect(await k.t.app.startCheckpoint(k.student)).toEqual({
      ok: false,
      reason: "already-taken",
    });
    // Sunday 24 January, 23:59 in Paris.
    k.t.advance(days(6) + minutes(14 * 60 + 59));
    expect((await overviewOf(k.student)).status).toBe("done");
    expect(await k.t.app.startCheckpoint(k.student)).toEqual({
      ok: false,
      reason: "already-taken",
    });
    // Monday 25 January, 00:00.
    k.t.advance(minutes(1));
    expect(await overviewOf(k.student)).toMatchObject({
      week: "2027-01-25",
      status: "available",
    });
    expect(await k.t.app.startCheckpoint(k.student)).toMatchObject({
      ok: true,
      resumed: false,
    });
  });

  test("it is for active students only", async () => {
    for (const session of [undefined, "inconnu"]) {
      expect(await k.t.app.checkpoints(session)).toEqual({ ok: false, reason: "not-signed-in" });
      expect(await k.t.app.startCheckpoint(session)).toEqual({
        ok: false,
        reason: "not-signed-in",
      });
      expect(await k.t.app.checkpoint(session)).toEqual({ ok: false, reason: "not-signed-in" });
      expect(await k.t.app.answerCheckpointItem(session, 0, { key: "x" })).toEqual({
        ok: false,
        reason: "not-signed-in",
      });
      expect(await k.t.app.finishCheckpoint(session)).toEqual({
        ok: false,
        reason: "not-signed-in",
      });
      expect(await k.t.app.checkpointResult(session, "x")).toEqual({
        ok: false,
        reason: "not-signed-in",
      });
    }
    // The admin has no student profile.
    expect(await k.t.app.startCheckpoint(k.admin)).toEqual({ ok: false, reason: "not-active" });
    expect(await k.t.app.checkpoints(k.admin)).toEqual({ ok: false, reason: "not-active" });
  });
});

describe("while the checkpoint is open", () => {
  test("an answer is taken without a word on whether it is right", async () => {
    const first = await k.approved(qcm("c1-01"));
    await k.approved(qcm("c1-02"));
    await study(k.student, first);
    const checkpoint = await opened(k.student);

    const answered = await answerQcm(k.student, checkpoint.questions[0]!, false);

    expect(answered).toEqual({
      ok: true,
      checkpointId: checkpoint.id,
      remaining: 1,
      finished: false,
    });
    const read = await k.t.app.checkpoint(k.student);
    if (!read.ok) throw new Error(read.reason);
    expect(read.checkpoint.questions.map((question) => question.answered)).toEqual([
      true,
      false,
    ]);
    expect(JSON.stringify(read)).not.toContain("secrète");
    expect(JSON.stringify(read)).not.toContain("correct");
    // Its result is not readable yet either.
    expect(await k.t.app.checkpointResult(k.student, checkpoint.id)).toEqual({
      ok: false,
      reason: "not-found",
    });
  });

  test("the learning events of the open checkpoint are not listed: they would give the verdicts", async () => {
    const first = await k.approved(qcm("c1-01"));
    await k.approved(qcm("c1-02"));
    await study(k.student, first);
    const checkpoint = await opened(k.student);
    await answerQcm(k.student, checkpoint.questions[0]!, true);

    const during = await k.t.app.myLearningEvents(k.student);
    await k.t.app.finishCheckpoint(k.student);
    const after = await k.t.app.myLearningEvents(k.student);

    if (!during.ok || !after.ok) throw new Error("refused");
    expect(during.events.map((event) => event.kind)).toEqual(["answer"]);
    expect(after.events.map((event) => event.kind)).toEqual(["checkpoint", "answer"]);
  });

  test("the tutor answers nothing and shows no conversation, until the checkpoint is over", async () => {
    await study(k.student, await k.approved(qcm("c1-01")));
    const before = await k.reply(k.student, { message: "Que veut dire qu’une suite converge ?" });
    const calls = k.t.tutorModel.calls.length;
    await opened(k.student);

    expect(await k.ask(k.student, { message: "Donne-moi la réponse." })).toEqual({
      ok: false,
      reason: "checkpoint-open",
    });
    expect(
      await k.ask(k.student, { message: "Et là ?", conversationId: before.conversationId }),
    ).toEqual({ ok: false, reason: "checkpoint-open" });
    expect(
      await k.t.app.tutorConversation(k.student, { id: before.conversationId }),
    ).toEqual({ ok: false, reason: "checkpoint-open" });
    expect(await k.t.app.tutorAllowance(k.student)).toMatchObject({
      ok: true,
      tutor: "checkpoint",
    });
    // Refused before any call to the model.
    expect(k.t.tutorModel.calls.length).toBe(calls);

    await k.t.app.finishCheckpoint(k.student);

    expect(await k.ask(k.student, { message: "Que veut dire converger ?" })).toMatchObject({
      ok: true,
    });
    expect(
      await k.t.app.tutorConversation(k.student, { id: before.conversationId }),
    ).toMatchObject({ ok: true });
    expect(await k.t.app.tutorAllowance(k.student)).toMatchObject({ ok: true, tutor: "on" });
  });

  test("a student in distress is still given the helplines", async () => {
    await study(k.student, await k.approved(qcm("c1-01")));
    await opened(k.student);

    const asked = await k.ask(k.student, { message: "Je n’en peux plus, j’ai envie de mourir." });

    if (!asked.ok || !asked.outcome.ok) throw new Error("refused");
    expect(asked.outcome.reply.safetyMessage).toBe(true);
  });

  test("help on an open exercise is refused too: no hint ladder during a checkpoint", async () => {
    await study(k.student, await k.approved(qcm("c1-01")));
    const exercise = await k.attemptOn(drafts.maths);
    await opened(k.student);

    expect(
      await k.ask(k.student, { message: "Je bloque, aide-moi.", attemptId: exercise.attemptId }),
    ).toEqual({ ok: false, reason: "checkpoint-open" });
    await k.t.app.finishCheckpoint(k.student);
    const view = await k.t.app.tutorConversation(k.student, { attemptId: exercise.attemptId });
    // Nothing was stored, and no level was climbed.
    expect(view).toEqual({ ok: false, reason: "not-found" });
  });

  test("no solution is shown elsewhere: a recall answer, a correction, a chain step", async () => {
    await study(k.student, await k.approved(qcm("c1-01")));
    // A recall question waiting for its confidence, a QCM waiting for its
    // answer, and a chain step that could be revealed.
    const recall = await k.attemptOn(drafts.recall);
    const other = await k.attemptOn(qcm("c1-02"));
    await k.t.app.stateConfidence(k.student, other.attemptId, 3);
    const chainItem = await k.approved(drafts.chain);
    const chain = await k.t.app.startChain(k.student, chainItem);
    if (!chain.ok) throw new Error(chain.reason);
    await k.t.app.advanceChain(k.student, chain.chainAttemptId);
    await k.t.app.proposeStep(k.student, chain.chainAttemptId, "99");
    await k.t.app.proposeStep(k.student, chain.chainAttemptId, "98");
    const events = await k.t.app.myLearningEvents(k.student);
    await opened(k.student);

    expect(await k.t.app.stateConfidence(k.student, recall.attemptId, 2)).toEqual({
      ok: false,
      reason: "checkpoint-open",
    });
    expect(
      await k.t.app.submitAnswer(k.student, other.attemptId, { key: keyOf(other.item, RIGHT) }),
    ).toEqual({ ok: false, reason: "checkpoint-open" });
    expect(await k.t.app.revealStep(k.student, chain.chainAttemptId)).toEqual({
      ok: false,
      reason: "checkpoint-open",
    });

    await k.t.app.finishCheckpoint(k.student);

    // Nothing was recorded meanwhile, and everything works again.
    expect(await k.t.app.myLearningEvents(k.student)).toEqual(events);
    expect(await k.t.app.stateConfidence(k.student, recall.attemptId, 2)).toMatchObject({
      ok: true,
    });
    expect(
      await k.t.app.submitAnswer(k.student, other.attemptId, { key: keyOf(other.item, RIGHT) }),
    ).toMatchObject({ ok: true, correct: true });
    expect(await k.t.app.revealStep(k.student, chain.chainAttemptId)).toMatchObject({
      ok: true,
    });
  });

  test("another student's checkpoint stops nothing of mine", async () => {
    await study(k.student, await k.approved(qcm("c1-01")));
    const other = await k.newStudent("sam@example.test", { displayName: "Sam" });
    await opened(k.student);

    expect(await k.ask(other, { message: "Que veut dire converger ?" })).toMatchObject({
      ok: true,
    });
    expect(await k.t.app.checkpoint(other)).toEqual({ ok: false, reason: "no-checkpoint" });
  });

  test("a question is answered once, by its position, with an answer of its shape", async () => {
    const first = await k.approved(qcm("c1-01"));
    await k.approved(qcm("c1-02"));
    await study(k.student, first);
    const checkpoint = await opened(k.student);
    const [question] = checkpoint.questions;

    for (const position of [2, -1, 0.5, Number.NaN, "0" as unknown as number]) {
      expect(
        await k.t.app.answerCheckpointItem(k.student, position, { key: "x" }),
      ).toEqual({ ok: false, reason: "not-found" });
    }
    for (const answer of [null, "a", {}, { key: 3 }, { key: "inconnue" }, { text: "2" }]) {
      expect(
        await k.t.app.answerCheckpointItem(k.student, question!.position, answer),
      ).toEqual({ ok: false, reason: "invalid-answer" });
    }
    expect(await answerQcm(k.student, question!, true)).toMatchObject({ ok: true });
    expect(await answerQcm(k.student, question!, false)).toEqual({
      ok: false,
      reason: "already-answered",
    });
  });

  test("of two answers to one question sent at once, one is recorded", async () => {
    const first = await k.approved(qcm("c1-01"));
    await k.approved(qcm("c1-02"));
    await study(k.student, first);
    const checkpoint = await opened(k.student);
    const [question] = checkpoint.questions;

    const results = await Promise.all([
      answerQcm(k.student, question!, true),
      answerQcm(k.student, question!, false),
    ]);

    expect(results.filter((result) => result.ok)).toHaveLength(1);
    expect(results.find((result) => !result.ok)).toEqual({
      ok: false,
      reason: "already-answered",
    });
    await k.t.app.finishCheckpoint(k.student);
    const events = await k.t.app.myLearningEvents(k.student);
    if (!events.ok) throw new Error(events.reason);
    expect(events.events.filter((event) => event.kind === "checkpoint")).toHaveLength(1);
  });

  test("a maths answer the checker gives no verdict on is not counted, and can be given again", async () => {
    const asked = await k.approved(maths("c1-01"));
    await k.approved(qcm("c1-02"));
    await study(k.student, (await k.approved(qcm("c1-03"))));
    const checkpoint = await opened(k.student);
    const question = checkpoint.questions.find((entry) => entry.item.id === asked)!;
    k.t.mathsChecker.script("1+1", "2", "timeout");
    k.t.mathsChecker.script("deux", "2", "unparseable");
    k.t.mathsChecker.script("4/2", "2", "unavailable");

    expect(
      await k.t.app.answerCheckpointItem(k.student, question.position, { text: "1+1" }),
    ).toEqual({ ok: false, reason: "checker-unavailable" });
    expect(
      await k.t.app.answerCheckpointItem(k.student, question.position, { text: "4/2" }),
    ).toEqual({ ok: false, reason: "checker-unavailable" });
    expect(
      await k.t.app.answerCheckpointItem(k.student, question.position, { text: "deux" }),
    ).toEqual({ ok: false, reason: "unparseable-answer" });
    const read = await k.t.app.checkpoint(k.student);
    if (!read.ok) throw new Error(read.reason);
    expect(read.checkpoint.questions.find((q) => q.item.id === asked)!.answered).toBe(false);

    k.t.mathsChecker.script("1+1", "2", "equivalent");
    expect(
      await k.t.app.answerCheckpointItem(k.student, question.position, { text: "1+1" }),
    ).toMatchObject({ ok: true, remaining: 2 });
    await k.t.app.finishCheckpoint(k.student);
    const result = await k.t.app.checkpointResult(k.student, checkpoint.id);
    if (!result.ok) throw new Error(result.reason);
    expect(result.result).toMatchObject({ correct: 1, total: 3 });
    expect(result.result.questions.find((q) => q.item.id === asked)).toMatchObject({
      given: "1+1",
      correct: true,
    });
  });

  test("an item withdrawn meanwhile is not asked and not counted", async () => {
    const first = await k.approved(qcm("c1-01"));
    await k.approved(qcm("c1-02"));
    await k.approved(qcm("c1-03"));
    await study(k.student, first);
    const checkpoint = await opened(k.student);
    const [gone, ...kept] = checkpoint.questions;
    const pulled = await k.t.app.withdrawItem(k.reviewer, gone!.item.id, "Énoncé faux.");
    expect(pulled.ok).toBe(true);

    expect(await answerQcm(k.student, gone!, true)).toEqual({ ok: false, reason: "not-found" });
    const read = await k.t.app.checkpoint(k.student);
    if (!read.ok) throw new Error(read.reason);
    expect(read.checkpoint.questions.map((question) => question.position)).toEqual(
      kept.map((question) => question.position),
    );
    expect(await answerQcm(k.student, kept[0]!, true)).toMatchObject({ remaining: 1 });
    expect(await answerQcm(k.student, kept[1]!, true)).toMatchObject({
      remaining: 0,
      finished: true,
    });
    const result = await k.t.app.checkpointResult(k.student, checkpoint.id);
    if (!result.ok) throw new Error(result.reason);
    expect(result.result).toMatchObject({ correct: 2, total: 2, percent: 100 });
    expect(result.result.questions).toHaveLength(2);
  });
});

describe("the end of a checkpoint", () => {
  test("the last answer closes it: the score and each correction are shown", async () => {
    const first = await k.approved(qcm("c1-01"));
    const second = await k.approved(qcm("c1-02"));
    await study(k.student, first);
    const checkpoint = await opened(k.student);
    k.t.advance(minutes(3));

    await answerQcm(k.student, checkpoint.questions[0]!, true);
    const last = await answerQcm(k.student, checkpoint.questions[1]!, false);

    expect(last).toEqual({ ok: true, checkpointId: checkpoint.id, remaining: 0, finished: true });
    expect(await k.t.app.checkpoint(k.student)).toEqual({ ok: false, reason: "no-checkpoint" });
    const result = await k.t.app.checkpointResult(k.student, checkpoint.id);
    if (!result.ok) throw new Error(result.reason);
    expect(result.result).toMatchObject({
      id: checkpoint.id,
      week: "2027-01-18",
      correct: 1,
      total: 2,
      percent: 50,
      closedAt: new Date(checkpoint.startedAt.getTime() + minutes(3)),
    });
    expect(result.result.questions).toEqual([
      {
        position: 0,
        item: expect.objectContaining({ id: second }),
        given: RIGHT,
        correct: true,
        solution: {
          choice: { key: expect.any(String), text: RIGHT },
          explanation: "Explication secrète de c1-02.",
        },
      },
      {
        position: 1,
        item: expect.objectContaining({ id: first }),
        given: WRONG,
        correct: false,
        solution: {
          choice: { key: expect.any(String), text: RIGHT },
          explanation: "Explication secrète de c1-01.",
        },
      },
    ]);
    expect(await overviewOf(k.student)).toMatchObject({ status: "done", gain: null });
  });

  test("finished early, the questions left unanswered count as wrong and write no event", async () => {
    const first = await k.approved(qcm("c1-01"));
    await k.approved(qcm("c1-02"));
    await k.approved(qcm("c1-03"));
    await study(k.student, first);
    const checkpoint = await opened(k.student);
    await answerQcm(k.student, checkpoint.questions[0]!, true);

    const finished = await k.t.app.finishCheckpoint(k.student);

    expect(finished).toEqual({ ok: true, checkpointId: checkpoint.id });
    expect(await k.t.app.finishCheckpoint(k.student)).toEqual({
      ok: false,
      reason: "no-checkpoint",
    });
    const result = await k.t.app.checkpointResult(k.student, checkpoint.id);
    if (!result.ok) throw new Error(result.reason);
    // One right answer out of three questions: 33.3 %.
    expect(result.result).toMatchObject({ correct: 1, total: 3, percent: 33.3 });
    expect(result.result.questions.map((question) => [question.given, question.correct])).toEqual([
      [RIGHT, true],
      [null, null],
      [null, null],
    ]);
    const events = await k.t.app.myLearningEvents(k.student);
    if (!events.ok) throw new Error(events.reason);
    expect(events.events.filter((event) => event.kind === "checkpoint")).toHaveLength(1);
    expect(await answerQcm(k.student, checkpoint.questions[1]!, true)).toEqual({
      ok: false,
      reason: "no-checkpoint",
    });
  });

  test("it closes by itself after 45 minutes, at the next read", async () => {
    const first = await k.approved(qcm("c1-01"));
    await k.approved(qcm("c1-02"));
    await study(k.student, first);
    const checkpoint = await opened(k.student);
    await answerQcm(k.student, checkpoint.questions[0]!, true);

    // One second before the limit it is still open.
    k.t.advance(minutes(45) - 1000);
    expect(await k.t.app.checkpoint(k.student)).toMatchObject({ ok: true });
    expect(await k.ask(k.student, { message: "Une question." })).toEqual({
      ok: false,
      reason: "checkpoint-open",
    });

    // At the limit, the tutor's own check closes it: nothing else was read.
    k.t.advance(1000);
    expect(await k.ask(k.student, { message: "Que veut dire converger ?" })).toMatchObject({
      ok: true,
    });
    expect(await k.t.app.checkpoint(k.student)).toEqual({ ok: false, reason: "no-checkpoint" });
    expect(await answerQcm(k.student, checkpoint.questions[1]!, true)).toEqual({
      ok: false,
      reason: "no-checkpoint",
    });
    const result = await k.t.app.checkpointResult(k.student, checkpoint.id);
    if (!result.ok) throw new Error(result.reason);
    expect(result.result).toMatchObject({
      correct: 1,
      total: 2,
      percent: 50,
      closedAt: checkpoint.deadlineAt,
    });
    // It was this week's: no second one.
    expect(await k.t.app.startCheckpoint(k.student)).toEqual({
      ok: false,
      reason: "already-taken",
    });
  });

  test("a checkpoint is read by its own student only", async () => {
    await study(k.student, await k.approved(qcm("c1-01")));
    const id = await take(k.student, 1);
    const other = await k.newStudent("sam@example.test", { displayName: "Sam" });

    expect(await k.t.app.checkpointResult(other, id)).toEqual({ ok: false, reason: "not-found" });
    expect(await k.t.app.checkpointResult(k.student, "pas-un-id")).toEqual({
      ok: false,
      reason: "not-found",
    });
    expect((await overviewOf(other)).results).toEqual([]);
  });
});

describe("what a checkpoint answer counts for", () => {
  test("each graded answer is one unassisted learning event", async () => {
    const first = await k.approved(qcm("c1-01"));
    const second = await k.approved(qcm("c1-02"));
    await study(k.student, first);
    const checkpoint = await opened(k.student);
    k.t.advance(minutes(2));
    await answerQcm(k.student, checkpoint.questions[0]!, false);
    k.t.advance(minutes(1));
    await answerQcm(k.student, checkpoint.questions[1]!, true);

    const events = await k.t.app.myLearningEvents(k.student);

    if (!events.ok) throw new Error(events.reason);
    expect(events.events.slice(0, 2)).toEqual([
      {
        itemId: first,
        version: 1,
        kind: "checkpoint",
        correct: true,
        confidence: null,
        hintLevel: 0,
        solutionRevealed: false,
        wrongProposals: null,
        // Since the answer before it.
        durationMs: minutes(1),
        selfGraded: false,
        assisted: false,
        at: new Date(checkpoint.startedAt.getTime() + minutes(3)),
      },
      {
        itemId: second,
        version: 1,
        kind: "checkpoint",
        correct: false,
        confidence: null,
        hintLevel: 0,
        solutionRevealed: false,
        wrongProposals: null,
        // Since the start of the checkpoint.
        durationMs: minutes(2),
        selfGraded: false,
        assisted: false,
        at: new Date(checkpoint.startedAt.getTime() + minutes(2)),
      },
    ]);
  });

  test("the learner model reads it as an answer given without help", async () => {
    // One right answer in practice, then three in the checkpoint, on four
    // items: unassisted mastery goes 0.667, 0.744, 0.788, 0.816 and the
    // notion turns solid at 0.8. Were the checkpoint answers assisted, it
    // would stay at 0.667 and shaky.
    const items = [
      await k.approved(qcm("c1-01")),
      await k.approved(qcm("c1-02")),
      await k.approved(qcm("c1-03")),
      await k.approved(qcm("c1-04")),
    ];
    await study(k.student, items[0]!);
    const before = await k.t.app.progress(k.student);
    if (!before.ok) throw new Error(before.reason);
    expect(before.subjects[0]!.nodes["AN.1.C1"]!.state).toBe("shaky");

    const checkpoint = await opened(k.student);
    for (const question of checkpoint.questions.slice(0, 3)) {
      await answerQcm(k.student, question, true);
    }
    await k.t.app.finishCheckpoint(k.student);

    const after = await k.t.app.progress(k.student);
    if (!after.ok) throw new Error(after.reason);
    const node = after.subjects[0]!.nodes["AN.1.C1"]!;
    expect(node.state).toBe("solid");
    expect(node.mastery).toBeCloseTo(4.439 / 5.439, 5);
  });

  test("it sets the item's next review, and a wrong answer enters the error log", async () => {
    const first = await k.approved(qcm("c1-01"));
    const second = await k.approved(qcm("c1-02"));
    await study(k.student, first);
    const checkpoint = await opened(k.student);
    await answerQcm(k.student, checkpoint.questions[0]!, false);
    await k.t.app.finishCheckpoint(k.student);

    const schedule = await k.t.app.mySchedule(k.student);
    const log = await k.t.app.errorLog(k.student);

    if (!schedule.ok || !log.ok) throw new Error("refused");
    expect(schedule.items.map((item) => item.itemId).sort()).toEqual([first, second].sort());
    expect(log.recent).toEqual([
      expect.objectContaining({ itemId: second, type: "concept", chosen: false }),
    ]);
  });
});

describe("results across weeks", () => {
  test("the score of each week, oldest first, and the gain from the first to the latest", async () => {
    const first = await k.approved(qcm("c1-01"));
    await k.approved(qcm("c1-02"));
    await study(k.student, first);

    const one = await take(k.student, 1);
    k.t.advance(days(7));
    const two = await take(k.student, 2);
    k.t.advance(days(7));
    const three = await take(k.student, 0);

    const overview = await overviewOf(k.student);
    expect(overview.week).toBe("2027-02-01");
    expect(overview.status).toBe("done");
    expect(
      overview.results.map((result) => [result.id, result.week, result.correct, result.total, result.percent]),
    ).toEqual([
      [one, "2027-01-18", 1, 2, 50],
      [two, "2027-01-25", 2, 2, 100],
      [three, "2027-02-01", 0, 2, 0],
    ]);
    // 0 − 50.
    expect(overview.gain).toBe(-50);
  });

  test("the gain is the latest score minus the first, and needs two checkpoints", () => {
    expect(checkpointGain([])).toBeNull();
    expect(checkpointGain([50])).toBeNull();
    expect(checkpointGain([50, 75])).toBe(25);
    expect(checkpointGain([80, 60, 40])).toBe(-40);
    expect(checkpointGain([33.3, 10, 66.7])).toBe(33.4);
  });

  test("an admin reads the gain of each student and of the cohort, without any address", async () => {
    const first = await k.approved(qcm("c1-01"));
    await k.approved(qcm("c1-02"));
    const sam = await k.newStudent("sam@example.test", { displayName: "Sam" });
    const zoe = await k.newStudent("zoe@example.test", { displayName: "Zoé" });
    for (const session of [k.student, sam, zoe]) await study(session, first);

    // Léa: 50 then 100. Sam: 100 then 100. Zoé takes one only.
    await take(k.student, 1);
    await take(sam, 2);
    await take(zoe, 2);
    k.t.advance(days(7));
    await take(k.student, 2);
    await take(sam, 2);

    const gains = await k.t.app.checkpointGains(k.admin);

    if (!gains.ok) throw new Error(gains.reason);
    const account = async (session: string) => (await k.t.app.currentAccount(session))!.id;
    expect(gains.students).toEqual([
      {
        accountId: await account(k.student),
        displayName: "Léa",
        checkpoints: 2,
        firstPercent: 50,
        latestPercent: 100,
        gain: 50,
      },
      {
        accountId: await account(sam),
        displayName: "Sam",
        checkpoints: 2,
        firstPercent: 100,
        latestPercent: 100,
        gain: 0,
      },
    ]);
    // (50 + 0) / 2.
    expect(gains.cohortMean).toBe(25);
    expect(JSON.stringify(gains)).not.toContain("@");
  });

  test("the gains are for admins only", async () => {
    expect(await k.t.app.checkpointGains(undefined)).toEqual({
      ok: false,
      reason: "not-signed-in",
    });
    expect(await k.t.app.checkpointGains(k.student)).toEqual({ ok: false, reason: "forbidden" });
    expect(await k.t.app.checkpointGains(k.reviewer)).toEqual({ ok: false, reason: "forbidden" });
    expect(await k.t.app.checkpointGains(k.admin)).toEqual({
      ok: true,
      students: [],
      cohortMean: null,
    });
  });
});
