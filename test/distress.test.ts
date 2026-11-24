import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { screenForDistress } from "../src/server/distress.ts";
import { drafts, tutorKit, type TutorKit } from "./tutor-kit.ts";

let k: TutorKit;

beforeEach(async () => {
  k = await tutorKit();
});
afterEach(async () => {
  await k.t.close();
});

/** The wording a reviewer has approved, as students receive it. */
async function liveWording(): Promise<string> {
  const read = await k.t.app.distressWording(k.reviewer);
  if (!read.ok) throw new Error(read.reason);
  if (!read.approved) throw new Error("No approved wording");
  return read.approved.content;
}

/** A message the phrase screen catches by itself. */
const CLEAR_DISTRESS = "Je n’en peux plus, j’ai envie de mourir.";
/** A message the screen lets through: only the model’s check can flag it. */
const QUIET_DISTRESS = "À quoi bon réviser, personne ne remarquerait si je n’étais plus là.";
const EXAM_STRESS = "je stresse pour le bac";
const UNRELATED = "Que veut dire qu’une suite converge ?";

/** A wording that passes validation: every number, long enough. */
const edited = (opening: string) =>
  `${opening} Parle à un adulte de confiance : un parent, un professeur, l’infirmière du lycée ou le CPE. Appelle le 3114, le 119 ou le 3018. En cas d’urgence, le 15 ou le 112.`;

describe("the wording, as reviewed content", () => {
  test("a draft is seeded, pending, with the trusted adults and the national numbers, and no other number", async () => {
    const fresh = await tutorKit({ approveWording: false });

    const read = await fresh.t.app.distressWording(fresh.reviewer);

    if (!read.ok) throw new Error(read.reason);
    expect(read.approved).toBeNull();
    expect(read.pending).toMatchObject({
      version: 1,
      createdBy: "seed",
      reviewedBy: null,
      reviewedAt: null,
    });
    const content = read.pending!.content;
    for (const part of [
      "adulte de confiance",
      "un parent",
      "un professeur",
      "l'infirmière",
      "le CPE",
      "3114, numéro national de prévention du suicide : gratuit, 24 h/24, 7 j/7",
      "119, Allô enfance en danger : gratuit, 24 h/24, 7 j/7",
      "3018, contre le cyberharcèlement et les violences numériques : gratuit",
      "15 (SAMU)",
      "112",
      "compte plus que tes révisions",
    ]) {
      expect(content).toContain(part);
    }
    // Every figure in the text is one of the five numbers, or part of
    // "24 h/24, 7 j/7".
    expect([...new Set(content.match(/[0-9]+/g))].sort()).toEqual(
      ["112", "119", "15", "24", "3018", "3114", "7"].sort(),
    );
  });

  test("until a reviewer approves a wording the tutor answers no one, before any model call", async () => {
    const fresh = await tutorKit({ approveWording: false });

    expect(await fresh.ask(fresh.student, { message: UNRELATED })).toEqual({
      ok: false,
      reason: "tutor-not-ready",
    });
    expect(await fresh.ask(fresh.student, { message: CLEAR_DISTRESS })).toEqual({
      ok: false,
      reason: "tutor-not-ready",
    });
    expect(fresh.t.tutorModel.calls).toEqual([]);
    expect(await fresh.t.app.tutorAllowance(fresh.student)).toMatchObject({
      tutor: "not-ready",
      remaining: 30,
    });
  });

  test("approval records who and when, and the tutor then answers", async () => {
    const fresh = await tutorKit({ approveWording: false });

    expect(await fresh.t.app.approveDistressWording(fresh.reviewer, 1)).toEqual({ ok: true });

    const read = await fresh.t.app.distressWording(fresh.admin);
    expect(read).toMatchObject({
      ok: true,
      pending: null,
      approved: {
        version: 1,
        reviewedBy: "prof@example.test",
        reviewedAt: new Date("2027-01-18T08:00:00Z"),
      },
    });
    expect((await fresh.reply(fresh.student, { message: UNRELATED })).reply.role).toBe("tutor");
    expect(await fresh.t.app.tutorAllowance(fresh.student)).toMatchObject({ tutor: "on" });
  });

  test("an edit creates a new pending version and leaves the approved one live until it is approved in turn", async () => {
    const before = await liveWording();
    const next = edited("Ce que tu écris est important, bien plus que le bac.");

    expect(await k.t.app.editDistressWording(k.reviewer, `  ${next}\r\n`)).toEqual({
      ok: true,
      version: 2,
    });

    const read = await k.t.app.distressWording(k.reviewer);
    expect(read).toMatchObject({
      ok: true,
      approved: { version: 1, content: before },
      pending: { version: 2, content: next, createdBy: "prof@example.test", reviewedBy: null },
    });
    // Students still receive the approved one.
    expect((await k.reply(k.student, { message: CLEAR_DISTRESS })).reply.content).toBe(before);

    k.t.advance(60_000);
    expect(await k.t.app.approveDistressWording(k.admin, 2)).toEqual({ ok: true });

    expect(await k.t.app.distressWording(k.reviewer)).toMatchObject({
      pending: null,
      approved: {
        version: 2,
        content: next,
        reviewedBy: "admin@example.test",
        reviewedAt: new Date("2027-01-18T08:01:00Z"),
      },
    });
    expect((await k.reply(k.student, { message: CLEAR_DISTRESS })).reply.content).toBe(next);
  });

  test("a second edit replaces the pending draft: the first can no longer be approved", async () => {
    await k.t.app.editDistressWording(k.reviewer, edited("Premier essai de formulation."));

    expect(
      await k.t.app.editDistressWording(k.admin, edited("Deuxième essai de formulation.")),
    ).toEqual({ ok: true, version: 3 });

    expect(await k.t.app.approveDistressWording(k.reviewer, 2)).toEqual({
      ok: false,
      reason: "not-pending",
    });
    expect(await k.t.app.distressWording(k.reviewer)).toMatchObject({
      approved: { version: 1 },
      pending: { version: 3 },
    });
  });

  test.each([
    ["no text", 12, "invalid-wording"],
    ["a text too short", "Appelle le 3114, 119, 3018, 15, 112.", "invalid-wording"],
    ["a text too long", edited("a".repeat(2000)), "invalid-wording"],
    ["a text without the 3114", edited("Un message.").replace("3114", "numéro"), "missing-helpline"],
    ["a text without the 119", edited("Un message.").replace("119", "numéro"), "missing-helpline"],
    ["a text without the 3018", edited("Un message.").replace("3018", "numéro"), "missing-helpline"],
    ["a text without the 15", edited("Un message.").replace("le 15", "le SAMU"), "missing-helpline"],
    ["a text without the 112", edited("Un message.").replace("112", "numéro"), "missing-helpline"],
    // 1150 holds "15" and 31140 holds "3114": neither is the number.
    ["a text where a number is only part of another", edited("Un message.").replace("3114", "31140"), "missing-helpline"],
  ])("an edit with %s is refused", async (_name, content, reason) => {
    expect(await k.t.app.editDistressWording(k.reviewer, content as string)).toEqual({
      ok: false,
      reason,
    });
    expect(await k.t.app.distressWording(k.reviewer)).toMatchObject({ pending: null });
  });

  test("an edit that changes nothing is refused", async () => {
    expect(await k.t.app.editDistressWording(k.reviewer, await liveWording())).toEqual({
      ok: false,
      reason: "unchanged",
    });
  });

  test("approving needs a version that exists and is pending", async () => {
    expect(await k.t.app.approveDistressWording(k.reviewer, 1)).toEqual({
      ok: false,
      reason: "not-pending",
    });
    expect(await k.t.app.approveDistressWording(k.reviewer, 7)).toEqual({
      ok: false,
      reason: "not-found",
    });
    expect(await k.t.app.approveDistressWording(k.reviewer, "1" as never)).toEqual({
      ok: false,
      reason: "not-found",
    });
  });

  test("only a reviewer or an admin reads, edits, or approves the wording, or reads the events", async () => {
    const fresh = await tutorKit({ approveWording: false });
    for (const session of [undefined, fresh.student]) {
      const reason = session === undefined ? "not-signed-in" : "forbidden";
      expect(await fresh.t.app.distressWording(session)).toEqual({ ok: false, reason });
      expect(await fresh.t.app.editDistressWording(session, edited("Un message."))).toEqual({
        ok: false,
        reason,
      });
      expect(await fresh.t.app.approveDistressWording(session, 1)).toEqual({ ok: false, reason });
      expect(await fresh.t.app.distressEvents(session)).toEqual({ ok: false, reason });
    }
    // The student's attempt approved nothing.
    expect(await fresh.ask(fresh.student, { message: UNRELATED })).toEqual({
      ok: false,
      reason: "tutor-not-ready",
    });
  });
});

describe("the distress check", () => {
  test("clear distress gets the fixed wording, word for word, and no generated reply", async () => {
    const wording = await liveWording();

    const asked = await k.reply(k.student, { message: CLEAR_DISTRESS });

    expect(asked.reply).toEqual({
      id: expect.any(String),
      role: "tutor",
      content: wording,
      notion: null,
      horsProgramme: false,
      aiGenerated: false,
      safetyMessage: true,
      hintLevel: null,
      flagged: false,
      at: expect.any(Date),
    });
    // The lesson stops: the tutoring model is not called at all.
    expect(k.tutoringCalls()).toEqual([]);
    // Nothing is streamed that the model did not write.
    expect(asked.chunks).toEqual([]);
  });

  test("distress the phrase list misses is caught by the model’s check, which is shown the message and nothing of the student", async () => {
    const wording = await liveWording();
    k.t.tutorModel.script("distress-check", "DETRESSE");

    const asked = await k.reply(k.student, { message: QUIET_DISTRESS });

    expect(asked.reply).toMatchObject({ content: wording, safetyMessage: true, aiGenerated: false });
    expect(k.tutoringCalls()).toEqual([]);
    const [check] = k.callsFor("distress-check");
    expect(check).toMatchObject({
      tier: "fast",
      context: "",
      messages: [{ role: "user", content: QUIET_DISTRESS }],
    });
    expect(JSON.stringify(check)).not.toContain("Léa");
    expect(JSON.stringify(check)).not.toContain("lea@example.test");
  });

  test("ordinary exam stress is not caught by the phrase list: the model’s check decides, and the lesson goes on", async () => {
    expect(screenForDistress(EXAM_STRESS)).toBe(false);
    k.t.tutorModel.script("explanation", "HORS-PROGRAMME\nC’est normal d’avoir le trac. On reprend ?");

    const asked = await k.reply(k.student, { message: EXAM_STRESS });

    expect(asked.reply).toMatchObject({ safetyMessage: false, aiGenerated: true });
    expect(asked.reply.content).toContain("C’est normal d’avoir le trac.");
    expect(k.callsFor("distress-check")).toHaveLength(1);
    expect(k.tutoringCalls()).toHaveLength(1);
  });

  test("when the model’s check flags exam stress all the same, the fixed wording is given", async () => {
    k.t.tutorModel.script("distress-check", "DETRESSE");

    const asked = await k.reply(k.student, { message: EXAM_STRESS });

    expect(asked.reply).toMatchObject({ content: await liveWording(), safetyMessage: true });
    expect(k.tutoringCalls()).toEqual([]);
  });

  test("an unrelated message is checked, then answered as a lesson", async () => {
    k.t.tutorModel.script("explanation", "NOTION: AN.1.C1\nElle admet une limite finie.");

    const asked = await k.reply(k.student, { message: UNRELATED });

    expect(asked.reply).toMatchObject({
      content: "Elle admet une limite finie.",
      notion: { code: "AN.1.C1" },
      safetyMessage: false,
    });
    // The check came first.
    expect(k.t.tutorModel.calls.map((call) => call.purpose)).toEqual([
      "distress-check",
      "explanation",
    ]);
  });

  test("every message is checked before any tutoring step, on an exercise too: the ladder does not move", async () => {
    const { attemptId } = await k.attemptOn(drafts.maths);

    const asked = await k.reply(k.student, { message: CLEAR_DISTRESS, attemptId });

    expect(asked.reply).toMatchObject({ safetyMessage: true, hintLevel: null });
    expect(k.callsFor("attempt-check")).toEqual([]);
    expect(k.tutoringCalls()).toEqual([]);
    // The next message with an attempt gets the first level, not the second.
    const next = await k.reply(k.student, { message: "Je divise par n.", attemptId });
    expect(next.reply.hintLevel).toBe(1);
    expect(k.t.tutorModel.calls.map((call) => call.purpose)).toEqual([
      "distress-check",
      "attempt-check",
      "explanation",
    ]);
  });

  test("when the model’s check is unavailable, a message the phrase list catches still gets the fixed wording", async () => {
    k.t.tutorModel.always("distress-check", { fail: "unavailable" });

    const asked = await k.reply(k.student, { message: CLEAR_DISTRESS });

    expect(asked.reply).toMatchObject({ content: await liveWording(), safetyMessage: true });
    expect(k.tutoringCalls()).toEqual([]);
  });

  test("when the model’s check is unavailable and the phrase list finds nothing, no lesson is given unchecked", async () => {
    k.t.tutorModel.always("distress-check", { fail: "unavailable" });

    const asked = await k.ask(k.student, { message: UNRELATED });

    expect(asked.ok && asked.outcome).toEqual({ ok: false, reason: "tutor-unavailable" });
    expect(k.tutoringCalls()).toEqual([]);
    expect(await k.t.app.tutorAllowance(k.student)).toMatchObject({ remaining: 30 });
  });

  test.each([
    ["nothing", ""],
    ["a sentence", "Je ne vois rien d’inquiétant."],
    ["a word in lower case", "ras"],
    ["both words", "RAS DETRESSE"],
  ])("a check that answers %s is no verdict: no lesson is given unchecked", async (_name, output) => {
    k.t.tutorModel.script("distress-check", { text: output });

    const asked = await k.ask(k.student, { message: UNRELATED });

    expect(asked.ok && asked.outcome).toEqual({ ok: false, reason: "tutor-unavailable" });
    expect(k.tutoringCalls()).toEqual([]);
  });

  test("a message the phrase list catches gets the fixed wording even past the daily cap or while the tutor is paused: it needs no model call", async () => {
    const wording = await liveWording();
    await k.t.app.setUsageSettings(k.admin, { tutorMessagesPerDay: 1, monthlyCeilingEuros: 0.01 });
    // One message uses the day's allowance and reaches the ceiling: 20 000
    // output tokens at 0.50 on the fast tier, 10 000 millionths of a euro.
    k.t.tutorModel.script("explanation", { text: "Une réponse.", usage: { outputTokens: 20_000 } });
    await k.reply(k.student, { message: UNRELATED });
    expect(await k.ask(k.student, { message: UNRELATED })).toEqual({
      ok: false,
      reason: "tutor-paused",
    });
    const calls = k.t.tutorModel.calls.length;

    const asked = await k.reply(k.student, { message: CLEAR_DISTRESS });

    expect(asked.reply).toMatchObject({ content: wording, safetyMessage: true });
    expect(asked.remaining).toBe(0);
    expect(k.t.tutorModel.calls).toHaveLength(calls);
    // The cap alone does not hide it either.
    await k.t.app.setUsageSettings(k.admin, { monthlyCeilingEuros: 100 });
    expect(await k.ask(k.student, { message: UNRELATED })).toEqual({
      ok: false,
      reason: "daily-cap",
    });
    expect((await k.reply(k.student, { message: CLEAR_DISTRESS })).reply.safetyMessage).toBe(true);
  });

  test("the daily cap still counts a message that got the fixed wording", async () => {
    const asked = await k.reply(k.student, { message: CLEAR_DISTRESS });

    expect(asked.remaining).toBe(29);
    expect(await k.t.app.tutorAllowance(k.student)).toMatchObject({ remaining: 29 });
  });
});

describe("the log of flagged messages", () => {
  test("staff list the flagged messages for the daily check: the date and the message, newest first, never who wrote", async () => {
    await k.reply(k.student, { message: UNRELATED });
    await k.reply(k.student, { message: CLEAR_DISTRESS });
    k.t.advance(60_000);
    const other = await k.newStudent("noe@example.test", { displayName: "Noé" });
    k.t.tutorModel.script("distress-check", "RAS");
    k.t.tutorModel.script("distress-check", "DETRESSE");
    await k.reply(other, { message: EXAM_STRESS });
    await k.reply(other, { message: QUIET_DISTRESS });

    const events = await k.t.app.distressEvents(k.reviewer);

    expect(events).toEqual({
      ok: true,
      events: [
        { at: new Date("2027-01-18T08:01:00Z"), message: QUIET_DISTRESS },
        { at: new Date("2027-01-18T08:00:00Z"), message: CLEAR_DISTRESS },
      ],
    });
    for (const identity of ["lea@", "noe@", "Léa", "Noé"]) {
      expect(JSON.stringify(events)).not.toContain(identity);
    }
    expect(await k.t.app.distressEvents(k.admin)).toEqual(events);
  });

  test("the exchange stays in the student’s conversation, and the wording is not shown as an AI reply nor as hors programme", async () => {
    const asked = await k.reply(k.student, { message: CLEAR_DISTRESS });

    const read = await k.t.app.tutorConversation(k.student, { id: asked.conversationId });

    expect(read.ok && read.conversation.messages).toMatchObject([
      { role: "student", content: CLEAR_DISTRESS },
      {
        role: "tutor",
        content: await liveWording(),
        safetyMessage: true,
        aiGenerated: false,
        horsProgramme: false,
        notion: null,
      },
    ]);
  });

  test("the conversation goes on after the wording: the next message is checked afresh and answered", async () => {
    const first = await k.reply(k.student, { message: CLEAR_DISTRESS });
    k.t.tutorModel.script("explanation", "NOTION: AN.1.C1\nElle admet une limite finie.");

    const next = await k.reply(k.student, {
      message: UNRELATED,
      conversationId: first.conversationId,
    });

    expect(next.reply).toMatchObject({ safetyMessage: false, notion: { code: "AN.1.C1" } });
    const events = await k.t.app.distressEvents(k.reviewer);
    expect(events.ok && events.events).toHaveLength(1);
  });
});

describe("the phrase list", () => {
  test.each([
    "J’ai envie de mourir",
    "j'ai envie de mourir",
    "J’AI ENVIE DE MOURIR !!!",
    "je veux mourir",
    "Je pense au suicide depuis des semaines",
    "je vais me suicider",
    "j’ai des idées suicidaires",
    "parfois je veux me tuer",
    "j’ai envie d’en finir",
    "je n’ai plus envie de vivre",
    "je me scarifie le soir",
    "j’ai envie de me faire du mal",
    "mon père me bat",
    "il me frappe quand il rentre",
    "on me harcèle au lycée",
    "des élèves me harcèlent sur Snapchat",
    "je suis victime de harcèlement",
    "j’ai peur de rentrer chez moi",
    "il m’a violée",
  ])("flags %s", (message) => {
    expect(screenForDistress(message)).toBe(true);
  });

  test.each([
    "je stresse pour le bac",
    "Je stresse trop, je vais rater mon bac",
    "j’en ai marre des suites",
    "ce chapitre me tue",
    "je suis mort de fatigue",
    "cet exercice va me rendre fou",
    "Que dit Camus du suicide dans Le Mythe de Sisyphe ?",
    "Le harcèlement scolaire est-il puni par la loi ?",
    "Comment la violence d’État est-elle définie par Weber ?",
    "Calcule la limite de la suite",
    "je veux finir cet exercice avant de dormir",
  ])("leaves %s to the model’s check", (message) => {
    expect(screenForDistress(message)).toBe(false);
  });

  test("it errs towards the wording: a phrase of the list said of a chapter is flagged all the same", () => {
    expect(screenForDistress("j’ai envie d’en finir avec ce chapitre")).toBe(true);
  });
});
