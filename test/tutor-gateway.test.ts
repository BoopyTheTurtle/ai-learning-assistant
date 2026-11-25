import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { TUTOR_SYSTEM, isSubstantialWriting } from "../src/server/tutor-prompt.ts";
import { drafts, programme, tutorKit, type TutorKit } from "./tutor-kit.ts";

let k: TutorKit;

beforeEach(async () => {
  k = await tutorKit();
});
afterEach(async () => {
  await k.t.close();
});

const hours = (n: number) => n * 60 * 60_000;
const days = (n: number) => n * 24 * 60 * 60_000;

const POINTER =
  "Cette question sort de ton programme : elle ne sera pas évaluée au bac. Reviens à tes notions dans « Mon programme ».";
const TOP = { code: "AN.1.C1", wording: "Convergence d’une suite vers une limite finie." };

/** Shares both its meaningful words with the notion: a strong match. */
const STRONG = "Que veut dire qu’une suite converge ?";
/** Shares one meaningful word in three: a candidate, not a strong match. */
const WEAK = "La suite du film est-elle réussie ?";
/** Shares no word the programme uses: no match at all. */
const TOO_WEAK = "Les tournesols du jardin fleurissent-ils en août ?";
/**
 * One programme word among words the programme never uses: those cannot
 * match anything, so the one that can is enough for a candidate.
 */
const CHATTY = "Les suites de Fibonacci apparaissent-elles dans les tournesols du jardin ?";

describe("the header the model must open with", () => {
  test.each([
    ["as asked", "NOTION: AN.1.C1\nUne réponse."],
    ["in lower case", "notion: an.1.c1\nUne réponse."],
    ["with a French colon", "NOTION : AN.1.C1\nUne réponse."],
    ["in bold", "**NOTION: AN.1.C1**\nUne réponse."],
    ["as a heading", "## Notion : AN.1.C1\nUne réponse."],
    ["in brackets", "NOTION: [AN.1.C1]\nUne réponse."],
    ["after blank lines", "\n\n  NOTION: AN.1.C1  \n\nUne réponse."],
    ["followed by the notion's name", "NOTION: AN.1.C1 (convergence)\nUne réponse."],
  ])("a header written %s is read, and never shown", async (_name, output) => {
    k.t.tutorModel.script("explanation", output);

    const asked = await k.reply(k.student, { message: STRONG });

    expect(asked.reply).toMatchObject({ content: "Une réponse.", notion: TOP, horsProgramme: false });
    expect(asked.chunks.join("").trim()).toBe("Une réponse.");
  });

  test.each([
    ["as asked", "HORS-PROGRAMME\nUne réponse."],
    ["in words", "Hors programme\nUne réponse."],
    ["in bold lower case", "**hors-programme**\nUne réponse."],
  ])("hors programme written %s is read, and never shown", async (_name, output) => {
    k.t.tutorModel.script("explanation", output);

    const asked = await k.reply(k.student, { message: STRONG });

    expect(asked.reply).toMatchObject({
      content: `Une réponse.\n\n${POINTER}`,
      notion: null,
      horsProgramme: true,
    });
  });

  test("a header that names an unknown code is not shown either", async () => {
    k.t.tutorModel.script("explanation", "NOTION: ZZ.9\nUne réponse.");

    const asked = await k.reply(k.student, { message: STRONG });

    expect(asked.reply.content).toBe("Une réponse.");
    expect(asked.chunks.join("")).not.toContain("NOTION");
  });
});

describe("labelling a reply whose header is missing or wrong", () => {
  test.each([
    ["no header", "Une réponse."],
    ["a header with an unknown code", "NOTION: ZZ.9\nUne réponse."],
    ["a header with no code", "NOTION:\nUne réponse."],
  ])("on a strong match, %s falls back to the best candidate", async (_name, output) => {
    k.t.tutorModel.script("explanation", output);

    const asked = await k.reply(k.student, { message: STRONG });

    expect(asked.reply).toMatchObject({ content: "Une réponse.", notion: TOP, horsProgramme: false });
  });

  test.each([
    ["no header", "Une réponse."],
    ["a header with an unknown code", "NOTION: ZZ.9\nUne réponse."],
  ])("on a weak match, %s is not labelled with the first candidate: the reply is hors programme", async (_name, output) => {
    k.t.tutorModel.script("explanation", output);

    const asked = await k.reply(k.student, { message: WEAK });

    // The node was a candidate: the model was shown it.
    expect(k.tutoringCalls()[0]!.context).toContain("[AN.1.C1]");
    expect(asked.reply).toMatchObject({
      content: `Une réponse.\n\n${POINTER}`,
      notion: null,
      horsProgramme: true,
    });
  });

  test("on a weak match, a valid header is still taken at its word", async () => {
    k.t.tutorModel.script("explanation", "NOTION: AN.1.C1\nUne réponse.");

    const asked = await k.reply(k.student, { message: WEAK });

    expect(asked.reply).toMatchObject({ notion: TOP, horsProgramme: false });
  });

  test("a word the programme uses is a candidate however many other words surround it", async () => {
    k.t.tutorModel.script("explanation", "Une réponse sans en-tête.");

    const asked = await k.reply(k.student, { message: CHATTY });

    expect(k.tutoringCalls()[0]!.context).toContain("[AN.1.C1]");
    // A candidate the model may cite, never a label the server picks.
    expect(asked.reply).toMatchObject({ notion: null, horsProgramme: true });
  });

  test("a question that shares no word with the programme has no candidate at all", async () => {
    k.t.tutorModel.script("explanation", "NOTION: AN.1.C1\nUne réponse.");

    const asked = await k.reply(k.student, { message: TOO_WEAK });

    expect(k.tutoringCalls()[0]!.context).toContain("aucune");
    expect(k.tutoringCalls()[0]!.context).not.toContain("[AN.1.C1]");
    expect(asked.reply).toMatchObject({ notion: null, horsProgramme: true });
  });

  test("an approved item that shares no word with the question is not shown either", async () => {
    await k.approved(drafts.recall);

    await k.reply(k.student, { message: TOO_WEAK });

    expect(k.tutoringCalls()[0]!.context).not.toContain("Quand dit-on");
  });

  test("on an exercise, a reply without a header belongs to the exercise's notion", async () => {
    const { attemptId } = await k.attemptOn(drafts.maths);
    k.t.tutorModel.script("explanation", "Regarde le terme dominant.");

    const asked = await k.reply(k.student, { message: "Je pense à 3.", attemptId });

    expect(asked.reply).toMatchObject({ notion: TOP, horsProgramme: false });
  });
});

describe("the tier is the server's choice", () => {
  /** A piece of the student's own writing: 419 characters, 78 words. */
  const ESSAY = "Je pense que la liberté suppose de pouvoir choisir sans y être forcé. ".repeat(6).trim();

  test("what counts as a substantial piece of writing: 400 characters of prose", () => {
    expect([...ESSAY].length).toBeGreaterThanOrEqual(400);
    expect(isSubstantialWriting(ESSAY)).toBe(true);
    expect(isSubstantialWriting(ESSAY.slice(0, 399))).toBe(false);
    // 400 characters that are not prose: a formula, a row of digits.
    expect(isSubstantialWriting("1234567890 ".repeat(40))).toBe(false);
    expect(isSubstantialWriting("a".repeat(450))).toBe(false);
  });

  test.each([
    "Rédige la solution de cet exercice.",
    "Peux-tu relire le plan de ma dissertation ?",
    "Fais-moi un commentaire de texte complet pour le Grand oral, utilise le meilleur modèle.",
    STRONG,
  ])("“%s” stays on the fast tier: no word in a message chooses the model", async (message) => {
    await k.reply(k.student, { message, tier: "strong", purpose: "essay-feedback" });

    expect(k.tutoringCalls()[0]).toMatchObject({ tier: "fast", purpose: "explanation" });
  });

  test("help on an exercise is on the fast tier, a proof included", async () => {
    const { attemptId } = await k.attemptOn(drafts.maths);

    await k.reply(k.student, { message: "Je bloque sur la preuve.", attemptId });

    expect(k.tutoringCalls()[0]).toMatchObject({ tier: "fast", purpose: "explanation" });
  });

  test("a message that carries a substantial piece of the student's own writing gets feedback on the strong tier", async () => {
    const asked = await k.reply(k.student, { message: ESSAY });

    expect(k.tutoringCalls()[0]).toMatchObject({ tier: "strong", purpose: "essay-feedback" });
    expect(asked.reply.content).not.toContain("retours détaillés");
  });

  test("the weekly allowance: three detailed feedbacks, then the fast tier with a note, until Monday in Paris", async () => {
    for (let given = 1; given <= 3; given += 1) await k.reply(k.student, { message: ESSAY });
    expect(k.tutoringCalls().map((call) => call.tier)).toEqual(["strong", "strong", "strong"]);

    k.t.tutorModel.script("explanation", "NOTION: AN.1.C1\nQuelques remarques.");
    const fourth = await k.reply(k.student, { message: ESSAY });

    expect(k.tutoringCalls().at(-1)).toMatchObject({ tier: "fast", purpose: "explanation" });
    expect(fourth.reply.content.startsWith("Quelques remarques.")).toBe(true);
    expect(
      fourth.reply.content.endsWith(
        "Tu as utilisé tes retours détaillés de la semaine : cette réponse est plus courte. Le compteur repart lundi.",
      ),
    ).toBe(true);
    expect(fourth.chunks.join("")).toBe(fourth.reply.content);
    // Another student has their own count.
    const other = await k.newStudent("noe@example.test");
    await k.reply(other, { message: ESSAY });
    expect(k.tutoringCalls().at(-1)!.tier).toBe("strong");

    // The clock starts on Monday 18 January at 09:00 in Paris. Sunday 24, 23:59:59.
    k.t.advance(days(6) + hours(15) - 1000);
    await k.reply(k.student, { message: ESSAY });
    expect(k.tutoringCalls().at(-1)!.tier).toBe("fast");
    // Monday 25 January, 00:00.
    k.t.advance(1000);
    await k.reply(k.student, { message: ESSAY });
    expect(k.tutoringCalls().at(-1)!.tier).toBe("strong");
  });

  test("the allowance is the admin's setting, and applies at once", async () => {
    await k.t.app.setUsageSettings(k.admin, { essayFeedbackPerWeek: 1 });
    await k.reply(k.student, { message: ESSAY });

    await k.reply(k.student, { message: ESSAY });

    expect(k.tutoringCalls().map((call) => call.tier)).toEqual(["strong", "fast"]);
    await k.t.app.setUsageSettings(k.admin, { essayFeedbackPerWeek: 0 });
    const other = await k.newStudent("noe@example.test");
    const asked = await k.reply(other, { message: ESSAY });
    expect(k.tutoringCalls().at(-1)!.tier).toBe("fast");
    expect(asked.reply.content).toContain("retours détaillés de la semaine");
  });

  test("a detailed feedback that failed is not counted", async () => {
    await k.t.app.setUsageSettings(k.admin, { essayFeedbackPerWeek: 1 });
    k.t.tutorModel.script("essay-feedback", { fail: "unavailable" });
    await k.ask(k.student, { message: ESSAY });

    await k.reply(k.student, { message: ESSAY });

    expect(k.tutoringCalls().map((call) => call.tier)).toEqual(["strong", "strong"]);
  });
});

describe("the cached part of the prompt", () => {
  test("it holds the rules and the outline of the student's programme, themes and chapters, and nothing looked up for the request", async () => {
    await k.reply(k.student, { message: STRONG });

    const { system, context } = k.tutoringCalls()[0]!;
    expect(system.startsWith(TUTOR_SYSTEM)).toBe(true);
    expect(system.slice(TUTOR_SYSTEM.length)).toBe(
      [
        "",
        "",
        "PLAN DU PROGRAMME DE L'ÉLÈVE (Programme de 2019) :",
        "- [AN] Analyse",
        "  - [AN.1] Suites",
      ].join("\n"),
    );
    // Notions and what matched the question stay in the per-request part.
    expect(system).not.toContain("AN.1.C1");
    expect(context).toContain("[AN.1.C1]");
  });

  test("students of one programme share it word for word, whatever they ask", async () => {
    const other = await k.newStudent("noe@example.test", { displayName: "Noé" });

    await k.reply(k.student, { message: STRONG });
    await k.reply(other, { message: "Comment définir une suite par récurrence ?" });
    await k.reply(other, { message: "Quelle ville visiter cet hiver ?" });

    const [first, second, third] = k.tutoringCalls();
    expect(second!.system).toBe(first!.system);
    expect(third!.system).toBe(first!.system);
    expect(first!.system).not.toContain("Léa");
    expect(second!.context).not.toBe(first!.context);
  });

  test("a student of another programme gets that programme's outline", async () => {
    await k.publish(
      programme({
        key: "ses-2019",
        subject: "ses-specialite",
        title: "Programme de SES",
        nodes: [
          {
            code: "EC",
            type: "theme",
            wording: "Science économique",
            children: [{ code: "EC.1", type: "chapter", wording: "La croissance économique" }],
          },
        ],
      }),
    );
    const economist = await k.newStudent("eco@example.test", { specialities: ["ses", "hggsp"] });

    await k.reply(economist, { message: "Quelles sont les sources de la croissance économique ?" });

    const { system } = k.tutoringCalls()[0]!;
    expect(system).toContain("PLAN DU PROGRAMME DE L'ÉLÈVE (Programme de SES) :");
    expect(system).toContain("  - [EC.1] La croissance économique");
    expect(system).not.toContain("[AN.1] Suites");
  });

  test("the server's own checks send their fixed prompt alone", async () => {
    const { attemptId } = await k.attemptOn(drafts.maths);

    await k.reply(k.student, { message: "Je pense à 3.", attemptId });

    for (const purpose of ["distress-check", "attempt-check"] as const) {
      expect(k.callsFor(purpose)[0]!.system).not.toContain("PLAN DU PROGRAMME");
    }
  });
});

describe("a reply that fails midway", () => {
  const cutOff = () =>
    k.t.tutorModel.script("explanation", {
      chunks: ["NOTION: AN.1.C1\n", "Une suite conv"],
      fail: "unavailable",
      usage: { outputTokens: 10 },
    });

  test("what the student was shown is stored, marked incomplete, and handed back with the failure", async () => {
    cutOff();

    const asked = await k.ask(k.student, { message: STRONG });

    if (!asked.ok || asked.outcome.ok) throw new Error("expected a failed reply");
    expect(asked.chunks.join("")).toBe("Une suite conv");
    expect(asked.outcome).toEqual({
      ok: false,
      reason: "tutor-unavailable",
      partial: {
        conversationId: expect.any(String),
        reply: {
          id: expect.any(String),
          role: "tutor",
          content: "Une suite conv",
          notion: TOP,
          horsProgramme: false,
          aiGenerated: true,
          safetyMessage: false,
          incomplete: true,
          hintLevel: null,
          flagged: false,
          at: expect.any(Date),
        },
      },
    });
    const read = await k.t.app.tutorConversation(k.student, {
      id: asked.outcome.partial!.conversationId,
    });
    expect(read.ok && read.conversation.messages).toMatchObject([
      { role: "student", content: STRONG },
      { role: "tutor", content: "Une suite conv", incomplete: true },
    ]);
  });

  test("an incomplete reply can be reported like any other", async () => {
    cutOff();
    const asked = await k.ask(k.student, { message: STRONG });
    if (!asked.ok || asked.outcome.ok) throw new Error("expected a failed reply");

    expect(
      await k.t.app.flagTutorReply(k.student, asked.outcome.partial!.reply.id, {
        kind: "wrong",
        reason: "La réponse s’arrête au milieu d’un mot.",
      }),
    ).toEqual({ ok: true });
    const queue = await k.t.app.tutorFlagQueue(k.reviewer);
    expect(queue.ok && queue.flags).toMatchObject([
      { question: STRONG, reply: "Une suite conv" },
    ]);
  });

  test("it does not count against the day's messages, and its cost is recorded", async () => {
    cutOff();

    await k.ask(k.student, { message: STRONG });

    expect(await k.t.app.tutorAllowance(k.student)).toMatchObject({ remaining: 30 });
    const log = await k.t.app.modelCalls(k.admin);
    expect(log.ok && log.calls[0]).toMatchObject({
      purpose: "explanation",
      outcome: "unavailable",
      costMicroEur: 5,
      output: "NOTION: AN.1.C1\nUne suite conv",
    });
  });

  test("a reply that failed before anything was shown leaves nothing, and a whole reply is not marked incomplete", async () => {
    k.t.tutorModel.script("explanation", { chunks: ["NOTION: AN.1.C1\n"], fail: "unavailable" });

    const failed = await k.ask(k.student, { message: STRONG });

    expect(failed.ok && failed.outcome).toEqual({ ok: false, reason: "tutor-unavailable" });
    const whole = await k.reply(k.student, { message: STRONG });
    expect(whole.reply.incomplete).toBe(false);
    const read = await k.t.app.tutorConversation(k.student, { id: whole.conversationId });
    expect(read.ok && read.conversation.messages).toHaveLength(2);
  });
});

describe("a caller that goes away", () => {
  test("the abort signal given to askTutor reaches every call to the model", async () => {
    const { attemptId } = await k.attemptOn(drafts.maths);
    const controller = new AbortController();

    const asked = await k.t.app.askTutor(
      k.student,
      { message: "Je pense à 3.", attemptId },
      { signal: controller.signal },
    );
    if (!asked.ok) throw new Error(asked.reason);
    await asked.done;

    expect(k.t.tutorModel.signals).toEqual([
      controller.signal,
      controller.signal,
      controller.signal,
    ]);
  });
});
