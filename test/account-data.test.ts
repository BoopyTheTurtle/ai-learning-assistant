import { afterEach, beforeEach, describe, expect, test } from "vitest";
import type { DataExport, PracticeItem } from "../src/server/app.ts";
import { signIn, tokenIn } from "./harness.ts";
import { drafts, tutorKit, type TutorKit } from "./tutor-kit.ts";

// The fake clock stands still at this instant unless a test moves it.
const START = new Date("2027-01-18T08:00:00Z");

let k: TutorKit;

beforeEach(async () => {
  k = await tutorKit();
});
afterEach(async () => {
  await k.t.close();
});

const RIGHT = "la bonne réponse";
const WRONG = "une mauvaise réponse";
const QUESTION = "Question c1-01 ?";

const qcm = {
  ref: "c1-01",
  nodes: ["AN.1.C1"],
  type: "qcm",
  source: "Rédaction de l’association",
  licence: "CC BY 4.0",
  attribution: "Association Terminale, 2027",
  pool: "open",
  body: {
    prompt: QUESTION,
    choices: [WRONG, RIGHT, "une autre réponse"],
    correct: 1,
    explanation: "Explication secrète de c1-01.",
  },
};

const keyOf = (item: PracticeItem, text: string): string => {
  const { choices } = item.body as { choices: { key: string; text: string }[] };
  return choices.find((choice) => choice.text === text)!.key;
};

/**
 * Gives a student something of everything: a Today session with a wrong
 * answer and a reflection, a flag on the item, a tutor conversation with a
 * reported reply, and a checkpoint with a right answer. Every text carries
 * the student's name.
 */
async function fill(session: string, itemId: string, name: string) {
  const app = k.t.app;
  const started = await app.startToday(session);
  if (!started.ok) throw new Error(`Session refused: ${started.reason}`);
  const today = await app.today(session);
  if (!today.ok) throw new Error(`Session unreadable: ${today.reason}`);
  const attempt = today.session.current!;
  await app.stateConfidence(session, attempt.id, 2);
  const graded = await app.submitAnswer(session, attempt.id, {
    key: keyOf(attempt.item, WRONG),
  });
  if (!graded.ok) throw new Error(`Answer refused: ${graded.reason}`);
  const reflected = await app.saveReflection(session, {
    hardest: `Le plus dur pour ${name}`,
    next: `À revoir par ${name}`,
  });
  if (!reflected.ok) throw new Error(`Reflection refused: ${reflected.reason}`);
  const flagged = await app.flagItem(session, itemId, `Signalement de ${name}`);
  if (!flagged.ok) throw new Error(`Flag refused: ${flagged.reason}`);

  const exchange = await k.reply(session, { message: `Question de ${name} sur les suites ?` });
  const reported = await app.flagTutorReply(session, exchange.reply.id, {
    kind: "wrong",
    reason: `Erreur vue par ${name}`,
  });
  if (!reported.ok) throw new Error(`Report refused: ${reported.reason}`);

  const checkpoint = await app.startCheckpoint(session);
  if (!checkpoint.ok) throw new Error(`Checkpoint refused: ${checkpoint.reason}`);
  const view = await app.checkpoint(session);
  if (!view.ok) throw new Error(view.reason);
  const [question] = view.checkpoint.questions;
  const answered = await app.answerCheckpointItem(session, question!.position, {
    key: keyOf(question!.item, RIGHT),
  });
  if (!answered.ok || !answered.finished) throw new Error("Checkpoint not finished");
  return { conversationId: exchange.conversationId, checkpointId: checkpoint.checkpointId };
}

async function exportOf(session: string): Promise<DataExport> {
  const result = await k.t.app.exportMyData(session);
  if (!result.ok) throw new Error(result.reason);
  return result.data;
}

describe("exporting my data", () => {
  test("the export holds the profile, the events, the error log, the reflections, the conversations, the checkpoints, and the flags", async () => {
    const item = await k.approved(qcm);
    await fill(k.student, item, "Léa");

    const data = await exportOf(k.student);

    expect(data.exportedAt).toEqual(START);
    expect(data.account).toEqual({
      email: "lea@example.test",
      role: "student",
      status: "active",
      createdAt: START,
      lastActiveAt: START,
      inactivityWarnedAt: null,
      waitlistedAt: null,
      admittedAt: null,
    });
    expect(data.profile).toEqual({
      displayName: "Léa",
      birthYear: 2009,
      birthMonth: 6,
      sessionYear: 2027,
      specialities: ["maths", "physique-chimie"],
      options: [],
      consentedAt: START,
    });
    expect(data.parent).toBeNull();
    const event = {
      at: START,
      itemId: item,
      question: QUESTION,
      version: 1,
      hintLevel: 0,
      solutionRevealed: false,
      assisted: false,
      selfGraded: false,
      durationMs: 0,
    };
    expect(data.learningEvents).toEqual([
      { ...event, kind: "answer", correct: false, confidence: 2, answer: { choice: WRONG } },
      { ...event, kind: "checkpoint", correct: true, confidence: null, answer: { choice: RIGHT } },
    ]);
    expect(data.errorLog).toEqual([
      { at: START, itemId: item, question: QUESTION, type: "concept", chosen: false },
    ]);
    expect(data.sessions).toEqual([
      {
        startedAt: START,
        endedAt: START,
        abandonedAt: null,
        reflection: { hardest: "Le plus dur pour Léa", next: "À revoir par Léa", at: START },
      },
    ]);
    expect(data.tutorConversations).toEqual([
      {
        startedAt: START,
        exercise: null,
        messages: [
          {
            at: START,
            role: "student",
            content: "Question de Léa sur les suites ?",
            report: null,
            distress: false,
            safetyMessage: false,
            notion: null,
            horsProgramme: false,
            hintLevel: null,
            incomplete: false,
          },
          {
            at: START,
            role: "tutor",
            content: expect.stringContaining("Réponse d’essai."),
            report: { kind: "wrong", reason: "Erreur vue par Léa", at: START },
            distress: false,
            safetyMessage: false,
            notion: null,
            horsProgramme: true,
            hintLevel: null,
            incomplete: false,
          },
        ],
      },
    ]);
    expect(data.checkpoints).toEqual([
      { week: "2027-01-18", startedAt: START, closedAt: START, correct: 1, total: 1 },
    ]);
    expect(data.itemFlags).toEqual([
      { at: START, itemId: item, question: QUESTION, reason: "Signalement de Léa" },
    ]);
    expect(data.reviewSchedule).toEqual([
      expect.objectContaining({ itemId: item, question: QUESTION, reviews: 2, lastReviewAt: START }),
    ]);
    expect(data.exercisesInProgress).toEqual([]);
    // The replies are in the conversations: no other output is held.
    expect(data.modelOutputs).toEqual([]);
    expect(data.usage).toEqual({
      tutorMessages: [{ day: "2027-01-18", messages: 1 }],
      detailedFeedbacks: [],
    });
  });

  test("it serialises to JSON, with no answer key and nothing of another account", async () => {
    const item = await k.approved(qcm);
    const sam = await k.newStudent("sam@example.test", { displayName: "Sam" });
    await fill(k.student, item, "Léa");
    await fill(sam, item, "Sam");

    const text = JSON.stringify(await exportOf(k.student));

    const read = JSON.parse(text) as { learningEvents: unknown[]; profile: { displayName: string } };
    expect(read.profile.displayName).toBe("Léa");
    expect(read.learningEvents).toHaveLength(2);
    expect(text).toContain("Le plus dur pour Léa");
    expect(text).not.toContain("Sam");
    expect(text).not.toContain("sam@example.test");
    // The explanation of the item is the reviewers' content, not hers.
    expect(text).not.toContain("secrète");
    expect(text).not.toContain("prof@example.test");
    expect(JSON.stringify(await exportOf(sam))).not.toContain("Léa");
  });

  test("an exercise in progress is listed with its question and never its answer", async () => {
    const item = await k.approved(qcm);
    const started = await k.t.app.startAttempt(k.student, item);
    if (!started.ok) throw new Error(started.reason);
    await k.t.app.stateConfidence(k.student, started.attemptId, 4);

    const data = await exportOf(k.student);

    expect(data.exercisesInProgress).toEqual([
      {
        kind: "question",
        startedAt: START,
        itemId: item,
        question: QUESTION,
        confidence: 4,
        hintLevel: 0,
      },
    ]);
    expect(data.learningEvents).toEqual([]);
    expect(JSON.stringify(data)).not.toContain(RIGHT);
  });

  test("the answers of a checkpoint still open are listed as given, without whether they are right; they become events when it closes", async () => {
    const first = await k.approved(qcm);
    await k.approved({ ...qcm, ref: "c1-02", body: { ...qcm.body, prompt: "Question c1-02 ?" } });
    const started = await k.t.app.startAttempt(k.student, first);
    if (!started.ok) throw new Error(started.reason);
    await k.t.app.stateConfidence(k.student, started.attemptId, 3);
    await k.t.app.submitAnswer(k.student, started.attemptId, { key: keyOf(started.item, RIGHT) });
    await k.t.app.startCheckpoint(k.student);
    const view = await k.t.app.checkpoint(k.student);
    if (!view.ok) throw new Error(view.reason);
    const [question] = view.checkpoint.questions;
    await k.t.app.answerCheckpointItem(k.student, question!.position, {
      key: keyOf(question!.item, WRONG),
    });

    const during = await exportOf(k.student);
    await k.t.app.finishCheckpoint(k.student);
    const after = await exportOf(k.student);

    expect(during.learningEvents.map((event) => event.kind)).toEqual(["answer"]);
    expect(during.errorLog).toEqual([]);
    expect(during.checkpoints).toEqual([
      { week: "2027-01-18", startedAt: START, closedAt: null, correct: null, total: null },
    ]);
    expect(during.checkpointAnswers).toEqual([
      {
        week: "2027-01-18",
        at: START,
        itemId: question!.item.id,
        question: (question!.item.body as { prompt: string }).prompt,
        answer: { choice: WRONG },
      },
    ]);
    expect(after.checkpointAnswers).toEqual([]);
    expect(after.learningEvents.map((event) => event.kind)).toEqual(["answer", "checkpoint"]);
    expect(after.errorLog).toHaveLength(1);
    expect(after.checkpoints).toMatchObject([{ correct: 0, total: 2 }]);
  });

  test("the export holds the sign-in sessions, the model calls, the ladder of each exercise, and the exercise of each conversation", async () => {
    const { itemId, attemptId } = await k.attemptOn(drafts.maths);
    k.t.tutorModel.script("attempt-check", "ESSAI+AIDE");
    await k.reply(k.student, { message: "Je divise par n et je bloque.", attemptId });

    const data = await exportOf(k.student);

    // One sign-in, at the start: a session lasts 30 days. No token.
    expect(data.signInSessions).toEqual([
      { startedAt: START, expiresAt: new Date("2027-02-17T08:00:00Z") },
    ]);
    // The distress check is made for no account; the others are hers.
    expect(data.modelCalls).toEqual([
      { at: START, purpose: "attempt-check", tier: "fast" },
      { at: START, purpose: "explanation", tier: "fast" },
    ]);
    expect(data.ladder).toEqual([
      {
        kind: "question",
        itemId,
        question: drafts.maths.body.prompt,
        startedAt: START,
        hintLevel: 1,
        realAttemptAt: START,
        solutionAskedAt: null,
        solutionRevealedAt: null,
      },
    ]);
    expect(data.tutorConversations.map((conversation) => conversation.exercise)).toEqual([
      { kind: "question", itemId, question: drafts.maths.body.prompt },
    ]);
    expect(data.roleChanges).toEqual([]);
    expect(JSON.stringify(data)).not.toContain("réponse secrète");
  });

  test("a reviewer's export lists the changes of its role, without who made them", async () => {
    const data = await exportOf(k.reviewer);

    expect(data.roleChanges).toEqual([{ at: START, role: "reviewer", source: "admin" }]);
    expect(JSON.stringify(data)).not.toContain("admin@example.test");
  });

  test("an account opened under 15 exports the parent's address and the date of consent", async () => {
    const tom = await signIn(k.t, "tom@example.test");
    await k.t.app.completeProfile(
      tom,
      k.profile({
        displayName: "Tom",
        birthYear: 2012,
        birthMonth: 6,
        parentEmail: "parent@example.test",
      }),
    );
    const toParent = k.t.emails.at(-1)!;

    const locked = await exportOf(tom);
    k.t.advance(60_000);
    await k.t.app.confirmParentalConsent(tokenIn(toParent));
    const confirmed = await exportOf(tom);

    expect(locked.account.status).toBe("awaiting-parent");
    expect(locked.parent).toEqual({
      email: "parent@example.test",
      consentedAt: null,
      confirmationSentAt: [START],
    });
    expect(confirmed.account.status).toBe("active");
    expect(confirmed.parent).toMatchObject({
      email: "parent@example.test",
      consentedAt: new Date(START.getTime() + 60_000),
    });
  });

  test("a tutor message carries what is stored with it: the notion, the help level, the distress flag", async () => {
    const exercise = await k.attemptOn(drafts.maths);
    k.t.tutorModel.script("explanation", "NOTION: AN.1.C1\nRegarde le terme dominant.");
    await k.reply(k.student, { message: "Je pense que la limite est 3.", attemptId: exercise.attemptId });
    await k.reply(k.student, { message: "Je n’en peux plus, j’ai envie de mourir." });

    const data = await exportOf(k.student);

    const [onExercise, inDistress] = data.tutorConversations;
    expect(onExercise!.messages[1]).toMatchObject({
      role: "tutor",
      notion: { code: "AN.1.C1", wording: "Convergence d’une suite vers une limite finie." },
      horsProgramme: false,
      hintLevel: 1,
      safetyMessage: false,
      incomplete: false,
    });
    expect(inDistress!.messages).toMatchObject([
      { role: "student", distress: true, safetyMessage: false },
      { role: "tutor", distress: false, safetyMessage: true, notion: null },
    ]);
    // What the model wrote for this account outside a stored reply: the
    // check of the attempt. Never the item's answer.
    expect(data.modelOutputs).toEqual([
      { at: START, purpose: "attempt-check", output: "ESSAI" },
    ]);
    expect(JSON.stringify(data)).not.toContain("secrète");
  });

  test("a completed chain is exported with its wrong proposals and its revealed steps", async () => {
    const item = await k.approved(drafts.chain);
    const chain = await k.t.app.startChain(k.student, item);
    if (!chain.ok) throw new Error(chain.reason);
    const id = chain.chainAttemptId;
    await k.t.app.advanceChain(k.student, id);
    await k.t.app.proposeStep(k.student, id, "99");
    await k.t.app.proposeStep(k.student, id, "98");
    await k.t.app.revealStep(k.student, id);
    await k.t.app.proposeStep(k.student, id, "23");
    await k.t.app.advanceChain(k.student, id);
    for (const step of ["7", "15", "31"]) await k.t.app.proposeStep(k.student, id, step);

    const data = await exportOf(k.student);

    expect(data.learningEvents).toMatchObject([
      {
        kind: "chain",
        question: "Calculer les termes d’une suite récurrente",
        solutionRevealed: true,
        answer: { wrongProposals: 2, revealedSteps: 1 },
      },
    ]);
  });

  test("an account on the waitlist, and one with no profile, can export and delete", async () => {
    await k.t.app.setUsageSettings(k.admin, { monthlyCeilingEuros: 0.01 });
    k.t.tutorModel.script("explanation", {
      text: "NOTION: AN.1.C1\nUne réponse.",
      usage: { outputTokens: 16_000 },
    });
    await k.reply(k.student, { message: "Que veut dire qu’une suite converge ?" });
    const waiting = await signIn(k.t, "attente@example.test");
    await k.t.app.setUsageSettings(k.admin, { monthlyCeilingEuros: 100 });
    const fresh = await signIn(k.t, "nouveau@example.test");

    expect(await exportOf(waiting)).toMatchObject({
      account: { email: "attente@example.test", status: "waitlisted", waitlistedAt: START },
      profile: null,
    });
    expect((await exportOf(fresh)).account.status).toBe("needs-profile");
    expect(await k.t.app.deleteAccount(waiting, "attente@example.test")).toEqual({ ok: true });
    expect(await k.t.app.deleteAccount(fresh, "nouveau@example.test")).toEqual({ ok: true });
    expect(await k.t.app.currentAccount(waiting)).toBeNull();
    expect(await k.t.app.currentAccount(fresh)).toBeNull();
    const list = await k.t.app.waitlist(k.admin);
    expect(list).toEqual({ ok: true, accounts: [] });
  });

  test("any signed-in account may export, and no one else", async () => {
    const fresh = await signIn(k.t, "nouveau@example.test");

    expect(await k.t.app.exportMyData(undefined)).toEqual({ ok: false, reason: "not-signed-in" });
    expect(await k.t.app.exportMyData("inconnu")).toEqual({ ok: false, reason: "not-signed-in" });
    expect(await exportOf(fresh)).toMatchObject({
      account: { email: "nouveau@example.test", status: "needs-profile" },
      profile: null,
      learningEvents: [],
    });
    expect(await exportOf(k.admin)).toMatchObject({
      account: { email: "admin@example.test", role: "admin" },
      profile: null,
    });
  });
});

describe("deleting my account", () => {
  test("it takes the account's own address as confirmation", async () => {
    for (const confirmation of ["", "oui", "sam@example.test", null as unknown as string]) {
      expect(await k.t.app.deleteAccount(k.student, confirmation)).toEqual({
        ok: false,
        reason: "confirmation-required",
      });
    }
    expect(await k.t.app.deleteAccount(undefined, "lea@example.test")).toEqual({
      ok: false,
      reason: "not-signed-in",
    });
    expect((await k.t.app.currentAccount(k.student))?.status).toBe("active");

    // The address as typed: case and spaces aside.
    expect(await k.t.app.deleteAccount(k.student, "  Lea@Example.test ")).toEqual({ ok: true });
    expect(await k.t.app.currentAccount(k.student)).toBeNull();
  });

  test("the address signs up again as a new account that starts from nothing", async () => {
    const item = await k.approved(qcm);
    const old = (await k.t.app.currentAccount(k.student))!;
    const filled = await fill(k.student, item, "Léa");

    expect(await k.t.app.deleteAccount(k.student, "lea@example.test")).toEqual({ ok: true });

    // The session died with the account.
    expect(await k.t.app.currentAccount(k.student)).toBeNull();
    expect(await k.t.app.exportMyData(k.student)).toEqual({ ok: false, reason: "not-signed-in" });
    const again = await signIn(k.t, "lea@example.test");
    const account = (await k.t.app.currentAccount(again))!;
    expect(account).toMatchObject({ status: "needs-profile", profile: null, role: "student" });
    expect(account.id).not.toBe(old.id);
    expect(await k.t.app.completeProfile(again, k.profile())).toEqual({
      ok: true,
      status: "active",
    });

    expect(await k.t.app.myLearningEvents(again)).toEqual({ ok: true, events: [] });
    expect(await k.t.app.mySchedule(again)).toEqual({ ok: true, items: [] });
    expect(await k.t.app.todayHistory(again)).toEqual({ ok: true, sessions: [] });
    expect(await k.t.app.errorLog(again)).toEqual({ ok: true, subjects: [], recent: [] });
    const progress = await k.t.app.progress(again);
    if (!progress.ok) throw new Error(progress.reason);
    expect(progress.subjects[0]!.nodes["AN.1.C1"]).toMatchObject({
      state: "untouched",
      mastery: 0.5,
    });
    expect(await k.t.app.checkpoints(again)).toMatchObject({
      overview: { status: "nothing-studied", results: [], gain: null },
    });
    expect(await k.t.app.checkpointResult(again, filled.checkpointId)).toEqual({
      ok: false,
      reason: "not-found",
    });
    expect(await k.t.app.tutorConversation(again, { id: filled.conversationId })).toEqual({
      ok: false,
      reason: "not-found",
    });
    // The day's messages are counted from nothing again.
    expect(await k.t.app.tutorAllowance(again)).toMatchObject({ remaining: 30, perDay: 30 });
    expect(await exportOf(again)).toMatchObject({
      learningEvents: [],
      errorLog: [],
      sessions: [],
      tutorConversations: [],
      checkpoints: [],
      itemFlags: [],
      reviewSchedule: [],
      exercisesInProgress: [],
      usage: { tutorMessages: [], detailedFeedbacks: [] },
    });
  });

  test("the staff see nothing left of it, the spend stays, and other students keep everything", async () => {
    const item = await k.approved(qcm);
    const sam = await k.newStudent("sam@example.test", { displayName: "Sam" });
    await fill(k.student, item, "Léa");
    await fill(sam, item, "Sam");
    const samBefore = await exportOf(sam);
    const callsBefore = await k.t.app.modelCalls(k.admin);
    if (!callsBefore.ok) throw new Error(callsBefore.reason);
    const gainsBefore = await k.t.app.checkpointGains(k.admin);

    await k.t.app.deleteAccount(k.student, "lea@example.test");

    // Reports: only Sam's are left, on the item and on the tutor.
    const flags = await k.t.app.itemFlags(k.reviewer, item);
    if (!flags.ok) throw new Error(flags.reason);
    expect(flags.versions[0]!.flags.map((flag) => flag.reason)).toEqual(["Signalement de Sam"]);
    const queue = await k.t.app.tutorFlagQueue(k.reviewer);
    if (!queue.ok) throw new Error(queue.reason);
    expect(queue.flags.map((flag) => flag.reason)).toEqual(["Erreur vue par Sam"]);
    // Every call is still counted, at the same cost; what the model wrote
    // for the deleted account is gone.
    const callsAfter = await k.t.app.modelCalls(k.admin);
    if (!callsAfter.ok) throw new Error(callsAfter.reason);
    expect(callsAfter.calls).toHaveLength(callsBefore.calls.length);
    expect(callsAfter.calls.map((call) => call.costMicroEur)).toEqual(
      callsBefore.calls.map((call) => call.costMicroEur),
    );
    const outputs = (calls: typeof callsAfter.calls) =>
      calls.filter((call) => call.output !== null).length;
    expect(outputs(callsBefore.calls)).toBeGreaterThan(0);
    expect(outputs(callsAfter.calls)).toBe(outputs(callsBefore.calls) / 2);
    expect(await k.t.app.checkpointGains(k.admin)).toEqual(gainsBefore);
    expect(await exportOf(sam)).toEqual(samBefore);
  });

  test("a sign-in link and a parental link sent before the deletion no longer work", async () => {
    const tom = await signIn(k.t, "tom@example.test");
    await k.t.app.completeProfile(
      tom,
      k.profile({ birthYear: 2012, birthMonth: 6, parentEmail: "parent@example.test" }),
    );
    const toParent = k.t.emails.at(-1)!;
    await k.t.app.requestSignInLink("tom@example.test");
    const pending = k.t.emails.at(-1)!;

    // A locked account can leave too.
    expect(await k.t.app.deleteAccount(tom, "tom@example.test")).toEqual({ ok: true });

    expect(await k.t.app.confirmParentalConsent(tokenIn(toParent))).toEqual({
      ok: false,
      reason: "invalid",
    });
    expect(await k.t.app.signInWithLink(tokenIn(pending))).toEqual({
      ok: false,
      reason: "invalid",
    });
  });

  test("an account deleted while the tutor is answering: the reply is refused and its cost still recorded", async () => {
    const before = await k.t.app.modelCalls(k.admin);
    if (!before.ok) throw new Error(before.reason);
    // 2000 output tokens on the fast tier: 1000 millionths of a euro.
    k.t.tutorModel.script("explanation", {
      text: "NOTION: AN.1.C1\nUne réponse.",
      usage: { outputTokens: 2000 },
    });
    const release = k.t.tutorModel.hold("explanation");
    const asked = await k.t.app.askTutor(k.student, {
      message: "Que veut dire qu’une suite converge ?",
    });
    if (!asked.ok) throw new Error(asked.reason);
    while (!k.t.tutorModel.calls.some((call) => call.purpose === "explanation")) {
      await new Promise((resolve) => setTimeout(resolve, 5));
    }

    expect(await k.t.app.deleteAccount(k.student, "lea@example.test")).toEqual({ ok: true });
    release();

    expect(await asked.done).toEqual({ ok: false, reason: "tutor-unavailable" });
    const after = await k.t.app.modelCalls(k.admin);
    if (!after.ok) throw new Error(after.reason);
    const added = after.calls.slice(0, after.calls.length - before.calls.length);
    expect(added.find((call) => call.purpose === "explanation")).toMatchObject({
      costMicroEur: 1000,
      perAccount: false,
      output: null,
    });
  });

  test("a reviewer or an admin is refused: what they reviewed keeps its history", async () => {
    const item = await k.approved(qcm);

    expect(await k.t.app.deleteAccount(k.reviewer, "prof@example.test")).toEqual({
      ok: false,
      reason: "staff-account",
    });
    expect(await k.t.app.deleteAccount(k.admin, "admin@example.test")).toEqual({
      ok: false,
      reason: "staff-account",
    });
    expect((await k.t.app.currentAccount(k.reviewer))?.role).toBe("reviewer");

    // Once the role is taken away the account can go; its name stays on
    // what it approved.
    await k.t.app.setRole(k.admin, "prof@example.test", "student");
    expect(await k.t.app.deleteAccount(k.reviewer, "prof@example.test")).toEqual({ ok: true });
    const history = await k.t.app.itemHistory(k.admin, item);
    if (!history.ok) throw new Error(history.reason);
    expect(history.versions[0]).toMatchObject({
      status: "approved",
      reviewedBy: "prof@example.test",
    });
    const served = await k.t.app.startAttempt(k.student, item);
    expect(served.ok).toBe(true);
  });
});
