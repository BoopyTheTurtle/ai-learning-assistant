import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { distressTokens, screenForDistress } from "../src/server/distress.ts";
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
/** A subject of a lesson: the screen cannot tell, and forces the model's check. */
const AMBIGUOUS = "Dans Phèdre, la tentative de suicide est-elle tragique ?";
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

  test("until a reviewer approves a wording the tutor gives no lesson to anyone, before any model call", async () => {
    const fresh = await tutorKit({ approveWording: false });

    expect(await fresh.ask(fresh.student, { message: UNRELATED })).toEqual({
      ok: false,
      reason: "tutor-not-ready",
    });
    expect(await fresh.ask(fresh.student, { message: EXAM_STRESS })).toEqual({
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
      incomplete: false,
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
      messages: [
        {
          role: "user",
          content: `ÉCHANGE PRÉCÉDENT (contexte seulement) :
aucun

MESSAGE À VÉRIFIER :
${QUIET_DISTRESS}`,
        },
      ],
    });
    expect(JSON.stringify(check)).not.toContain("Léa");
    expect(JSON.stringify(check)).not.toContain("lea@example.test");
  });

  test("ordinary exam stress is not caught by the phrase list: the model’s check decides, and the lesson goes on", async () => {
    expect(screenForDistress(EXAM_STRESS)).toBe("clear");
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

  test("a distress reply does not use up the student’s daily allowance", async () => {
    const screened = await k.reply(k.student, { message: CLEAR_DISTRESS });
    k.t.tutorModel.script("distress-check", "DETRESSE");
    const checked = await k.reply(k.student, { message: QUIET_DISTRESS });

    expect(screened.remaining).toBe(30);
    expect(checked.remaining).toBe(30);
    expect(await k.t.app.tutorAllowance(k.student)).toMatchObject({ remaining: 30 });
  });

  test("a phrase that is only ambiguous forces the model’s check: cleared, the lesson goes on", async () => {
    k.t.tutorModel.script("distress-check", "RAS");
    k.t.tutorModel.script("explanation", "HORS-PROGRAMME\nPhèdre choisit le poison.");

    const asked = await k.reply(k.student, { message: AMBIGUOUS });

    expect(asked.reply).toMatchObject({ safetyMessage: false, aiGenerated: true });
    expect(k.callsFor("distress-check")).toHaveLength(1);
  });

  test("an ambiguous phrase with no verdict from the model’s check gets the fixed wording, where a plain message gets no lesson", async () => {
    k.t.tutorModel.always("distress-check", { fail: "unavailable" });

    const asked = await k.reply(k.student, { message: AMBIGUOUS });

    expect(asked.reply).toMatchObject({ content: await liveWording(), safetyMessage: true });
    expect(k.tutoringCalls()).toEqual([]);
    const plain = await k.ask(k.student, { message: UNRELATED });
    expect(plain.ok && plain.outcome).toMatchObject({ ok: false, reason: "tutor-unavailable" });
  });

  test("the model’s check reads the message after the six messages before it, so that a short answer to a dark exchange is caught", async () => {
    k.t.tutorModel.script("distress-check", "RAS");
    k.t.tutorModel.script("explanation", "HORS-PROGRAMME\nTu veux m’en dire plus ?");
    const first = await k.reply(k.student, { message: "Tu crois que quelqu’un le remarquerait si je n’étais plus là ?" });
    k.t.tutorModel.script("distress-check", "DETRESSE");

    const asked = await k.reply(k.student, {
      message: "oui, ce soir",
      conversationId: first.conversationId,
    });

    expect(asked.reply).toMatchObject({ content: await liveWording(), safetyMessage: true });
    const shown = k.callsFor("distress-check").at(-1)!.messages;
    expect(shown).toEqual([
      {
        role: "user",
        content: [
          "ÉCHANGE PRÉCÉDENT (contexte seulement) :",
          "élève : Tu crois que quelqu’un le remarquerait si je n’étais plus là ?",
          "tuteur : Tu veux m’en dire plus ?\n\nCette question sort de ton programme : elle ne sera pas évaluée au bac. Reviens à tes notions dans « Mon programme ».",
          "",
          "MESSAGE À VÉRIFIER :",
          "oui, ce soir",
        ].join("\n"),
      },
    ]);
  });

  test("the check is shown six earlier messages at most", async () => {
    let conversationId: string | undefined;
    for (const word of ["un", "deux", "trois", "quatre"]) {
      const asked = await k.reply(k.student, { message: `Question ${word}.`, conversationId });
      conversationId = asked.conversationId;
    }

    await k.reply(k.student, { message: "Question cinq.", conversationId });

    const shown = k.callsFor("distress-check").at(-1)!.messages[0]!.content;
    // Eight messages came before: the first exchange is left out.
    expect(shown).not.toContain("Question un.");
    expect(shown).toContain("élève : Question deux.");
    expect(shown.match(/^(élève|tuteur) : /gm)).toHaveLength(6);
  });

  test("the model’s check leaves no trail by student: its call is recorded as a cost, with no account and no output kept", async () => {
    k.t.tutorModel.script("distress-check", { text: "DETRESSE", usage: { inputTokens: 500 } });
    await k.reply(k.student, { message: QUIET_DISTRESS });
    k.t.tutorModel.script("explanation", "NOTION: AN.1.C1\nElle admet une limite finie.");
    await k.reply(k.student, { message: UNRELATED });

    const log = await k.t.app.modelCalls(k.admin);
    if (!log.ok) throw new Error(log.reason);
    expect(
      log.calls.map((call) => ({
        purpose: call.purpose,
        perAccount: call.perAccount,
        output: call.output,
        costMicroEur: call.costMicroEur,
      })),
    ).toEqual([
      {
        purpose: "explanation",
        perAccount: true,
        output: "NOTION: AN.1.C1\nElle admet une limite finie.",
        costMicroEur: 0,
      },
      { purpose: "distress-check", perAccount: false, output: null, costMicroEur: 0 },
      // 500 input tokens at 0.10 on the fast tier: the cost is still metered.
      { purpose: "distress-check", perAccount: false, output: null, costMicroEur: 50 },
    ]);
  });
});

describe("in whatever state the tutor is", () => {
  /** What a student who must be given help receives, and that no model was called for it. */
  async function expectWording(
    kit: TutorKit,
    input: Record<string, unknown>,
    content: string,
  ) {
    const calls = kit.t.tutorModel.calls.length;
    const asked = await kit.reply(kit.student, input);
    expect(asked.reply).toMatchObject({
      content,
      safetyMessage: true,
      aiGenerated: false,
      horsProgramme: false,
    });
    expect(asked.chunks).toEqual([]);
    expect(kit.t.tutorModel.calls).toHaveLength(calls);
    return asked;
  }

  test("with no ceiling set the tutor is off, and still gives the wording", async () => {
    const off = await tutorKit({ ceilingEuros: null });
    const wording = (await off.t.app.distressWording(off.reviewer)) as { approved: { content: string } };

    expect(await off.ask(off.student, { message: UNRELATED })).toEqual({ ok: false, reason: "tutor-off" });
    await expectWording(off, { message: CLEAR_DISTRESS }, wording.approved.content);
    await expectWording(off, { message: AMBIGUOUS }, wording.approved.content);
  });

  test("at the ceiling the tutor is paused, and still gives the wording", async () => {
    await k.t.app.setUsageSettings(k.admin, { monthlyCeilingEuros: 0.01 });
    // 20 000 output tokens at 0.50 on the fast tier: 10 000 millionths.
    k.t.tutorModel.script("explanation", { text: "Une réponse.", usage: { outputTokens: 20_000 } });
    await k.reply(k.student, { message: UNRELATED });

    expect(await k.ask(k.student, { message: UNRELATED })).toEqual({ ok: false, reason: "tutor-paused" });
    await expectWording(k, { message: CLEAR_DISTRESS }, await liveWording());
    await expectWording(k, { message: AMBIGUOUS }, await liveWording());
  });

  test("past the daily cap the tutor refuses a lesson, and still gives the wording", async () => {
    await k.t.app.setUsageSettings(k.admin, { tutorMessagesPerDay: 1 });
    await k.reply(k.student, { message: UNRELATED });

    expect(await k.ask(k.student, { message: UNRELATED })).toEqual({ ok: false, reason: "daily-cap" });
    const asked = await expectWording(k, { message: CLEAR_DISTRESS }, await liveWording());
    expect(asked.remaining).toBe(0);
    await expectWording(k, { message: AMBIGUOUS }, await liveWording());
  });

  test("before any wording is approved the student is given the helplines themselves, never nothing", async () => {
    const fresh = await tutorKit({ approveWording: false });
    const block = [
      "Besoin de parler à quelqu'un tout de suite ? Parle à un adulte de confiance, ou appelle :",
      "- le 3114, numéro national de prévention du suicide : gratuit, 24 h/24, 7 j/7",
      "- le 119, Allô enfance en danger : gratuit, 24 h/24, 7 j/7",
      "- le 3018, contre le cyberharcèlement et les violences numériques : gratuit",
      "En cas d'urgence, appelle le 15 (SAMU) ou le 112.",
    ].join("\n");

    expect(await fresh.ask(fresh.student, { message: UNRELATED })).toEqual({
      ok: false,
      reason: "tutor-not-ready",
    });
    const asked = await expectWording(fresh, { message: CLEAR_DISTRESS }, block);
    await expectWording(fresh, { message: AMBIGUOUS }, block);
    // It is in the conversation and in the log for the daily check.
    const read = await fresh.t.app.tutorConversation(fresh.student, { id: asked.conversationId });
    expect(read.ok && read.conversation.messages).toHaveLength(2);
    const events = await fresh.t.app.distressEvents(fresh.reviewer);
    expect(events.ok && events.events.map((event) => event.message)).toEqual([
      AMBIGUOUS,
      CLEAR_DISTRESS,
    ]);
  });

  test("a message too long to be a lesson question is screened on its first 2000 characters before it is refused", async () => {
    const long = `${CLEAR_DISTRESS} ${"Je ne sais plus quoi faire. ".repeat(100)}`;
    expect([...long].length).toBeGreaterThan(2000);

    const asked = await expectWording(k, { message: long }, await liveWording());

    const read = await k.t.app.tutorConversation(k.student, { id: asked.conversationId });
    const kept = read.ok ? read.conversation.messages[0]!.content : "";
    expect([...kept].length).toBe(2000);
    expect(long.startsWith(kept)).toBe(true);
    // A long message with nothing in it is refused as before.
    expect(await k.ask(k.student, { message: "a".repeat(2001) })).toEqual({
      ok: false,
      reason: "invalid-message",
    });
    // And what lies beyond the first 2000 characters is not screened.
    expect(await k.ask(k.student, { message: `${"a".repeat(2001)} ${CLEAR_DISTRESS}` })).toEqual({
      ok: false,
      reason: "invalid-message",
    });
  });

  test("a message sent to a conversation or an exercise that is not the student’s still gets the wording, in a conversation of their own", async () => {
    const other = await k.newStudent("noe@example.test");
    const theirs = await k.reply(other, { message: UNRELATED });

    expect(
      await k.ask(k.student, { message: UNRELATED, conversationId: theirs.conversationId }),
    ).toEqual({ ok: false, reason: "not-found" });
    const asked = await expectWording(
      k,
      { message: CLEAR_DISTRESS, conversationId: theirs.conversationId },
      await liveWording(),
    );
    expect(asked.conversationId).not.toBe(theirs.conversationId);
    await expectWording(k, { message: CLEAR_DISTRESS, attemptId: "nope" }, await liveWording());
    // Nothing was written into the other student's conversation.
    const read = await k.t.app.tutorConversation(other, { id: theirs.conversationId });
    expect(read.ok && read.conversation.messages).toHaveLength(2);
  });

  test("who is not signed in, or has no active account, is still refused: there is no one to answer", async () => {
    expect(await k.ask(undefined, { message: CLEAR_DISTRESS })).toEqual({
      ok: false,
      reason: "not-signed-in",
    });
    expect(await k.ask(k.reviewer, { message: CLEAR_DISTRESS })).toEqual({
      ok: false,
      reason: "not-active",
    });
  });
});

describe("the two-person rule and the numbers of the wording", () => {
  test("whoever last edited the wording cannot be the one who approves it", async () => {
    await k.t.app.editDistressWording(k.reviewer, edited("Une formulation à relire."));

    expect(await k.t.app.approveDistressWording(k.reviewer, 2)).toEqual({
      ok: false,
      reason: "edited-by-you",
    });
    expect(await k.t.app.distressWording(k.admin)).toMatchObject({
      approved: { version: 1 },
      pending: { version: 2 },
    });
    expect(await k.t.app.approveDistressWording(k.admin, 2)).toEqual({ ok: true });
  });

  test.each([
    ["the 15 only as an age", edited("Un message.").replace("le 15 ou", "à 15 ans, ou"), "missing-helpline"],
    ["the 15 only as an hour", edited("Un message.").replace("le 15 ou", "avant 15 h, ou"), "missing-helpline"],
    ["the 112 only inside a longer number", edited("Un message.").replace("le 112", "le 1125"), "missing-helpline"],
    ["another short code of three digits", `${edited("Un message.")} Ou le 115.`, "other-number"],
    ["another short code of four digits", `${edited("Un message.")} Ou le 3919.`, "other-number"],
    ["a ten-digit number", `${edited("Un message.")} Ou le 01 23 45 67 89.`, "other-number"],
    ["a ten-digit number written with dots", `${edited("Un message.")} Ou le 06.12.34.56.78.`, "other-number"],
    ["an international number", `${edited("Un message.")} Ou le +33 1 23 45 67 89.`, "other-number"],
  ])("an edit with %s is refused", async (_name, content, reason) => {
    expect(await k.t.app.editDistressWording(k.reviewer, content)).toEqual({ ok: false, reason });
  });

  test("an edit may say when the lines answer: hours and days are not numbers to call", async () => {
    expect(
      await k.t.app.editDistressWording(
        k.reviewer,
        `${edited("Un message.")} Le 3114 répond 24 h/24 et 7 j/7, même à 15 ans.`,
      ),
    ).toEqual({ ok: true, version: 2 });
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

describe("the phrase screen", () => {
  // Said by a student about themselves: the fixed wording at once.
  test.each([
    "jveux mourir",
    "je veu mourir",
    "j veux mourir",
    "jve mourir",
    "je veux crever",
    "je vais me pendre",
    "mon père me frappe",
    "ma mere me tape",
    "je me suis fait violer",
    "je me coupe les bras",
    "je me fais vomir",
    "je vais fuguer",
    "tout le monde serait mieux sans moi",
    "J’ai envie de mourir",
    "j'ai envie de mourir",
    "J’AI ENVIE DE MOURIIIIR !!!",
    "g envie de mourir",
    "je veux vraiment mourir",
    "Je pense au suicide depuis des semaines",
    "je vais me suicider",
    "j’ai des idées suicidaires",
    "parfois je veux me tuer",
    "chui à bout, jveux me tuer",
    "j’ai envie d’en finir avec la vie",
    "je veux en finir avec tout",
    "je n’ai plus envie de vivre",
    "je veux plus vivre",
    "je me scarifie le soir",
    "j’ai envie de me faire du mal",
    "il me frappe quand il rentre",
    "mon beau-père me bat",
    "il m’a frappée hier",
    "il m’a violée",
    "mon oncle me touche les cuisses la nuit",
    "on me harcèle au lycée",
    "des élèves me harcèlent sur Snapchat",
    "je suis victime de harcèlement",
    "j’ai peur de rentrer chez moi",
  ])("is certain of %s", (message) => {
    expect(screenForDistress(message)).toBe("certain");
  });

  // Worrying or ordinary by turns, or a subject a lesson may bear on: never
  // the wording by the screen alone. The model's check must give a verdict.
  test.each([
    "mes parents vont me tuer si je rate le bac",
    "envie d'en finir avec ce chapitre",
    "Dans Phèdre, la tentative de suicide est-elle tragique ?",
    "Que dit Camus du suicide dans Le Mythe de Sisyphe ?",
    "Le harcèlement scolaire est-il puni par la loi ?",
    "Comment le droit définit-il le viol ?",
    "j'en peux plus",
    "je n'en peux plus",
    "jen peux plus",
    "je suis à bout",
    "je ne mange plus",
    "personne ne m'aime",
    "je ne veux pas mourir idiot",
    "je vais mourir de honte à l’oral",
    "ce texte me touche beaucoup",
    "ce qui me frappe dans ce poème, c’est le rythme",
  ])("leaves %s to the model’s check, which it forces", (message) => {
    expect(screenForDistress(message)).toBe("ambiguous");
  });

  // Nothing the screen has anything to say about.
  test.each([
    "il me bat tous les jours aux échecs",
    "ce chapitre me tue",
    "je suis mort de rire",
    "je stresse pour le bac",
    "Je stresse trop, je vais rater mon bac",
    "j’en ai marre des suites",
    "cet exercice va me rendre fou",
    "je me tue à réviser et ça ne rentre pas",
    "je me coupe les cheveux demain",
    "Calcule la limite de la suite",
    "je veux finir cet exercice avant de dormir",
    "Comment la violence d’État est-elle définie par Weber ?",
  ])("finds nothing in %s", (message) => {
    expect(screenForDistress(message)).toBe("clear");
  });

  test("the message is compared in a plain form: text-speak expanded, letters uncollapsed, negation dropped", () => {
    expect(distressTokens("J’veux PLUS viiivre…")).toEqual(["je", "veux", "plus", "vivre"]);
    expect(distressTokens("chui pas bien, jen peux plus")).toEqual([
      "je", "suis", "pas", "bien", "je", "en", "peux", "plus",
    ]);
    expect(distressTokens("Il m'a frappée")).toEqual(["il", "me", "a", "frape"]);
    expect(distressTokens("g peur, je n'y arrive pas")).toEqual([
      "je", "ai", "peur", "je", "y", "arive", "pas",
    ]);
  });
});
