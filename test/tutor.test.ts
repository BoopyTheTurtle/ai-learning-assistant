import { afterEach, beforeEach, describe, expect, test } from "vitest";
import type { ProfileInput, TutorOutcome } from "../src/server/app.ts";
import { createTestApp, signIn, type TestApp } from "./harness.ts";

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
              wording: "Convergence d’une suite vers une limite finie.",
            },
            {
              code: "AN.1.D1",
              type: "demonstration",
              wording: "Toute suite croissante non majorée tend vers $+\\infty$.",
            },
          ],
        },
        {
          code: "AN.2",
          type: "chapter",
          wording: "Fonction logarithme",
          children: [
            {
              code: "AN.2.C1",
              type: "notion",
              wording: "Fonction logarithme népérien, notée $\\ln$.",
            },
          ],
        },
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

const credits = {
  source: "Rédaction de l’association",
  licence: "CC BY 4.0",
  attribution: "Association Terminale, 2027",
  pool: "open",
};

const drafts = {
  recall: {
    ref: "suites-a-recall",
    nodes: ["AN.1.C1"],
    type: "recall",
    ...credits,
    body: {
      prompt: "Quand dit-on qu’une suite est convergente ?",
      answer: "Quand elle admet une limite finie : réponse secrète.",
    },
  },
  maths: {
    ref: "suites-d-maths",
    nodes: ["AN.1.C1"],
    type: "short-answer",
    ...credits,
    body: {
      prompt: "Calcule la limite de la suite $\\frac{2n+1}{n}$.",
      answer: "$2$",
      accept: { kind: "maths", expected: "2" },
      explanation: "On divise numérateur et dénominateur par $n$ : explication secrète.",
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
  return found.id;
}

/** Imports one item, has the reviewer approve it, and returns its id. */
async function approved(draft: Draft, key = KEY, programme = programmeId): Promise<string> {
  const id = await imported(draft, key, programme);
  const result = await t.app.reviewItem(reviewer, id, { action: "approve", version: 1 });
  if (!result.ok) throw new Error(`Approval failed: ${JSON.stringify(result)}`);
  return id;
}

// Characters a message must lose, written by code so that none hides here.
const NUL = String.fromCharCode(0);
const BELL = String.fromCharCode(7);
const RTL_OVERRIDE = String.fromCharCode(0x202e);
const CONTROLS_ONLY = NUL + BELL + String.fromCharCode(0x200e);

/** Sends a message and waits for the whole exchange, as a browser would. */
async function ask(
  session: string | undefined,
  input: unknown,
): Promise<
  | { ok: true; chunks: string[]; outcome: TutorOutcome }
  | { ok: false; reason: string }
> {
  const asked = await t.app.askTutor(session, input);
  if (!asked.ok) return asked;
  const chunks: string[] = [];
  for await (const chunk of asked.stream) chunks.push(chunk);
  return { ok: true, chunks, outcome: await asked.done };
}

/** The reply to a message that must go through. */
async function reply(session: string, input: unknown) {
  const asked = await ask(session, input);
  if (!asked.ok) throw new Error(`Refused: ${asked.reason}`);
  if (!asked.outcome.ok) throw new Error(`Failed: ${asked.outcome.reason}`);
  return { ...asked.outcome, chunks: asked.chunks };
}

/** The calls made to produce a reply, oldest first: the server's checks aside. */
const tutoringCalls = () =>
  t.tutorModel.calls.filter(
    (call) => call.purpose !== "attempt-check" && call.purpose !== "distress-check",
  );

/** What the model was shown at its last tutoring call. */
const lastShown = () => tutoringCalls().at(-1)!;

/** The log of calls an admin reads, newest first, without the distress checks. */
async function tutoringLog() {
  const log = await t.app.modelCalls(admin);
  if (!log.ok) throw new Error(log.reason);
  return log.calls.filter((call) => call.purpose !== "distress-check");
}

beforeEach(async () => {
  t = await createTestApp({ firstAdminEmail: ADMIN });
  admin = await signIn(t, ADMIN);
  reviewer = await signIn(t, REVIEWER);
  await t.app.setRole(admin, REVIEWER, "reviewer");
  // The tutor is off until an admin sets the monthly spend ceiling.
  await t.app.setUsageSettings(admin, { monthlyCeilingEuros: 100 });
  // And it answers no one until a reviewer approves the distress wording.
  await t.app.distressWording(reviewer);
  await t.app.approveDistressWording(reviewer, 1);
  programmeId = await publish(programme());
  student = await newStudent("lea@example.test");
});
afterEach(async () => {
  await t.close();
});

describe("asking the tutor", () => {
  test("a student asks a question and receives a streamed reply that names its notion", async () => {
    t.tutorModel.script("explanation", {
      chunks: ["NOTION: AN.", "1.C1\nUne suite converge ", "quand elle admet une limite finie."],
    });

    const asked = await ask(student, { message: "Que veut dire qu’une suite converge ?" });

    expect(asked).toEqual({
      ok: true,
      chunks: ["Une suite converge ", "quand elle admet une limite finie."],
      outcome: {
        ok: true,
        conversationId: expect.any(String),
        reply: {
          id: expect.any(String),
          role: "tutor",
          content: "Une suite converge quand elle admet une limite finie.",
          notion: {
            code: "AN.1.C1",
            wording: "Convergence d’une suite vers une limite finie.",
          },
          horsProgramme: false,
          aiGenerated: true,
          safetyMessage: false,
          incomplete: false,
          hintLevel: null,
          flagged: false,
          at: expect.any(Date),
        },
        remaining: 29,
      },
    });
  });

  test("the model is shown the matching nodes of the programme with their official wording, and approved item text without its answer", async () => {
    await approved(drafts.recall);

    await reply(student, { message: "Que veut dire qu’une suite converge ?" });

    const shown = lastShown();
    expect(shown.context).toContain(
      "[AN.1.C1] Convergence d’une suite vers une limite finie. (dans : Analyse > Suites)",
    );
    expect(shown.context).toContain("(AN.1.C1) Quand dit-on qu’une suite est convergente ?");
    expect(shown.messages).toEqual([
      { role: "user", content: "Que veut dire qu’une suite converge ?" },
    ]);
    expect(JSON.stringify(shown)).not.toContain("réponse secrète");
  });

  test("the fixed part of the prompt is the same at every call, and what was looked up stays out of it", async () => {
    await reply(student, { message: "Que veut dire qu’une suite converge ?" });
    await reply(student, { message: "Explique-moi le logarithme népérien." });

    const [first, second] = tutoringCalls();
    expect(first!.system).toBe(second!.system);
    expect(first!.system).not.toContain("AN.1.C1");
    expect(first!.context).not.toBe(second!.context);
    expect(second!.context).toContain("[AN.2.C1]");
  });
});

describe("grounding, whatever the model writes", () => {
  const question = { message: "Que veut dire qu’une suite converge ?" };
  const topNotion = {
    code: "AN.1.C1",
    wording: "Convergence d’une suite vers une limite finie.",
  };

  test("a reply that cites a code the lookup did not return is attached to the best match instead", async () => {
    t.tutorModel.script("explanation", "NOTION: ZZ.9\nUne réponse.");

    const { reply: given } = await reply(student, question);

    expect(given).toMatchObject({ content: "Une réponse.", notion: topNotion, horsProgramme: false });
  });

  test("a reply without a header keeps its first line and is attached to the best match", async () => {
    t.tutorModel.script("explanation", "Une suite converge.\nElle a une limite finie.");

    const { reply: given, chunks } = await reply(student, question);

    expect(chunks.join("")).toBe("Une suite converge.\nElle a une limite finie.");
    expect(given).toMatchObject({
      content: "Une suite converge.\nElle a une limite finie.",
      notion: topNotion,
      horsProgramme: false,
    });
  });

  test("a reply that is one long line of anything is shown whole and attached to the best match", async () => {
    const garbage = "NOTION: AN.1.C1 ".repeat(20);
    t.tutorModel.script("explanation", { chunks: [garbage.slice(0, 50), garbage.slice(50)] });

    const { reply: given, chunks } = await reply(student, question);

    expect(chunks.join("")).toBe(garbage);
    expect(given).toMatchObject({ content: garbage.trim(), notion: topNotion });
  });

  test("a reply the model marks hors programme is flagged so, names no notion, and ends with the pointer back", async () => {
    t.tutorModel.script("explanation", "HORS-PROGRAMME\nC’est une autre histoire.");

    const { reply: given, chunks } = await reply(student, question);

    expect(given).toMatchObject({ notion: null, horsProgramme: true });
    expect(given.content).toBe(
      "C’est une autre histoire.\n\nCette question sort de ton programme : elle ne sera pas évaluée au bac. Reviens à tes notions dans « Mon programme ».",
    );
    expect(chunks.join("")).toBe(given.content);
  });

  test("when nothing in the programme matches, the reply is hors programme even if the model names a notion", async () => {
    t.tutorModel.script("explanation", "NOTION: AN.1.C1\nParis.");

    const { reply: given } = await reply(student, { message: "Quelle ville visiter cet hiver ?" });

    expect(lastShown().context).toContain("aucune");
    expect(given).toMatchObject({ notion: null, horsProgramme: true });
    expect(given.content).toContain("Paris.\n\nCette question sort de ton programme");
  });

  test("a question word shared with an approved item is not a match", async () => {
    await approved({
      ...drafts.recall,
      body: { prompt: "Quelle est la définition, et comment la dit-on ?", answer: "Ainsi." },
    });
    t.tutorModel.script("explanation", "NOTION: AN.1.C1\nParis.");

    const { reply: given } = await reply(student, {
      message: "Quelle ville visiter, comment et pourquoi ?",
    });

    expect(given).toMatchObject({ notion: null, horsProgramme: true });
  });

  test("a node of a programme the student does not follow is never shown to the model nor cited", async () => {
    // SES is not among the student's spécialités.
    await publish(
      programme({
        key: "ses-2019",
        subject: "ses-specialite",
        nodes: [{ code: "EC.1", type: "notion", wording: "Convergence des économies européennes." }],
      }),
    );
    t.tutorModel.script("explanation", "NOTION: EC.1\nUne réponse.");

    const { reply: given } = await reply(student, question);

    expect(lastShown().context).not.toContain("EC.1");
    expect(given.notion).toEqual(topNotion);
  });

  test("words the programme never uses do not drown the one that names the notion", async () => {
    // Only "convergence" appears in the programme; the rest is how a
    // student talks.
    t.tutorModel.script("explanation", "NOTION: AN.1.C1\nUne réponse.");

    const { reply: given } = await reply(student, {
      message: "Franchement j'ai rien capté hier en cours, c'est quoi au juste la convergence ?",
    });

    expect(lastShown().context).toContain("AN.1.C1");
    expect(given.notion).toMatchObject({ code: "AN.1.C1" });
  });

  test("an introduction is framing text, never a notion a reply is tied to", async () => {
    // Long enough to share every word of the question, as the programme's
    // history introductions do.
    await publish(
      programme({
        key: "physique-2019",
        subject: "physique-chimie-specialite",
        nodes: [
          {
            code: "PH.I1",
            type: "introduction",
            wording:
              "Histoire : que veut dire qu’une suite converge ? La convergence d’une suite vers une limite a occupé les savants.",
          },
        ],
      }),
    );
    t.tutorModel.script("explanation", "NOTION: PH.I1\nUne réponse.");

    const { reply: given } = await reply(student, question);

    expect(lastShown().context).not.toContain("PH.I1");
    expect(given.notion).toEqual(topNotion);
  });

  test("a draft programme never reaches the model", async () => {
    const loaded = await t.app.loadProgramme(
      admin,
      programme({
        key: "maths-2026",
        firstSchoolYear: 2021,
        nodes: [{ code: "BR.1", type: "notion", wording: "Convergence en brouillon." }],
      }),
    );
    expect(loaded.ok).toBe(true);

    await reply(student, question);

    expect(lastShown().context).not.toContain("BR.1");
    expect(lastShown().context).toContain("[AN.1.C1]");
  });
});

describe("what the lookup reads of the content", () => {
  const question = { message: "Comment calculer la limite d’une suite convergente ?" };

  test("a pending item never reaches the model", async () => {
    await imported(drafts.recall);

    await reply(student, question);

    expect(lastShown().context).not.toContain("Quand dit-on");
  });

  test("a withdrawn item never reaches the model", async () => {
    const id = await approved(drafts.recall);
    await t.app.withdrawItem(reviewer, id, "Erreur dans l’énoncé.");

    await reply(student, question);

    expect(lastShown().context).not.toContain("Quand dit-on");
  });

  test("an approved item is shown by its question only: neither its answer nor its explanation", async () => {
    await approved(drafts.maths);

    await reply(student, question);

    const shown = JSON.stringify(lastShown());
    expect(shown).toContain("Calcule la limite de la suite");
    expect(shown).not.toContain("explication secrète");
    expect(lastShown().context).not.toMatch(/\$2\$/);
  });

  test("an item in the non-commercial pool reaches the model only once the pool is open", async () => {
    await approved({ ...drafts.recall, pool: "non-commercial" });

    await reply(student, question);
    expect(lastShown().context).not.toContain("Quand dit-on");

    await t.app.setNonCommercialPool(admin, { enabled: true, clearedByLawyer: true });
    await reply(student, question);
    expect(lastShown().context).toContain("Quand dit-on");
  });
});

describe("the model gateway", () => {
  const question = { message: "Que veut dire qu’une suite converge ?" };

  test("a short explanation goes to the cheaper tier, with the cap of an ordinary reply", async () => {
    await reply(student, question);

    expect(lastShown()).toMatchObject({ tier: "fast", purpose: "explanation", maxOutputTokens: 800 });
  });

  test("every call is recorded with its tokens, its model, and its cost, and its output is logged whole", async () => {
    // By hand, on the fast tier, in millionths of a euro: 1200 input tokens
    // at 0.10, 300 output at 0.50, 800 read from the cache at 0.01, and 400
    // written to it at 0.125: 120 + 150 + 8 + 50 = 328.
    t.tutorModel.script("explanation", {
      text: "NOTION: AN.1.C1\nUne réponse.",
      model: "fast-model-1",
      usage: { inputTokens: 1200, outputTokens: 300, cachedInputTokens: 800, cacheWriteTokens: 400 },
    });

    await reply(student, question);

    const log = await t.app.modelCalls(admin);
    expect(log).toEqual({
      ok: true,
      calls: [
        {
          purpose: "explanation",
          tier: "fast",
          model: "fast-model-1",
          inputTokens: 1200,
          outputTokens: 300,
          cachedInputTokens: 800,
          cacheWriteTokens: 400,
          costMicroEur: 328,
          durationMs: 0,
          outcome: "ok",
          perAccount: true,
          output: "NOTION: AN.1.C1\nUne réponse.",
          at: expect.any(Date),
        },
        // The distress check that came first: a call like any other.
        {
          purpose: "distress-check",
          tier: "fast",
          model: "fake-fast",
          inputTokens: 0,
          outputTokens: 0,
          cachedInputTokens: 0,
          cacheWriteTokens: 0,
          costMicroEur: 0,
          durationMs: 0,
          outcome: "ok",
          // Its verdict is not kept, and no account is on it.
          output: null,
          perAccount: false,
          at: expect.any(Date),
        },
      ],
    });
  });

  test("a call on the stronger tier is priced at the stronger tier’s rates", async () => {
    // 1000 input tokens at 2.00 and 500 output at 10.00: 2000 + 5000 = 7000.
    t.tutorModel.script("essay-feedback", {
      text: "HORS-PROGRAMME\nUne remarque.",
      usage: { inputTokens: 1000, outputTokens: 500 },
    });

    // A piece of the student's own writing, 400 characters and more: the
    // one thing that sends a message to the stronger tier.
    await reply(student, {
      message: "Je pense que la liberté suppose de pouvoir choisir sans y être forcé. ".repeat(6),
    });

    const log = await t.app.modelCalls(admin);
    expect(log.ok && log.calls[0]).toMatchObject({ tier: "strong", costMicroEur: 7000 });
  });

  test("a fraction of a millionth of a euro is rounded up", async () => {
    // 1 token read from the cache at 0.01: 0.01, counted as 1.
    t.tutorModel.script("explanation", { text: "Une réponse.", usage: { cachedInputTokens: 1 } });

    await reply(student, question);

    const log = await t.app.modelCalls(admin);
    expect(log.ok && log.calls[0]!.costMicroEur).toBe(1);
  });

  test("only an admin reads the log of calls", async () => {
    expect(await t.app.modelCalls(undefined)).toEqual({ ok: false, reason: "not-signed-in" });
    expect(await t.app.modelCalls(student)).toEqual({ ok: false, reason: "forbidden" });
    expect(await t.app.modelCalls(reviewer)).toEqual({ ok: false, reason: "forbidden" });
  });
});

describe("when the model fails", () => {
  const question = { message: "Que veut dire qu’une suite converge ?" };

  /** The student has no conversation: a new message opens one with two messages. */
  async function nothingStored() {
    const next = await reply(student, question);
    const conversation = await t.app.tutorConversation(student, { id: next.conversationId });
    expect(conversation.ok && conversation.conversation.messages).toHaveLength(2);
  }

  test("an unavailable model gives tutor-unavailable, stores nothing of the exchange, and still records the call", async () => {
    t.tutorModel.script("explanation", { fail: "unavailable" });

    const asked = await ask(student, question);

    expect(asked).toEqual({
      ok: true,
      chunks: [],
      outcome: { ok: false, reason: "tutor-unavailable" },
    });
    expect(await tutoringLog()).toMatchObject([{ outcome: "unavailable", costMicroEur: 0 }]);
    await nothingStored();
  });

  test("a reply the provider refuses to give is not stored", async () => {
    t.tutorModel.script("explanation", { fail: "refused" });

    const asked = await ask(student, question);

    expect(asked.ok && asked.outcome).toEqual({ ok: false, reason: "tutor-unavailable" });
    expect(await tutoringLog()).toMatchObject([{ outcome: "refused" }]);
  });

  test("a reply that is only a header is no reply", async () => {
    t.tutorModel.script("explanation", "NOTION: AN.1.C1\n");

    const asked = await ask(student, question);

    expect(asked.ok && asked.outcome).toEqual({ ok: false, reason: "tutor-unavailable" });
    await nothingStored();
  });

  test("a failed message in a conversation leaves the conversation as it was", async () => {
    const first = await reply(student, question);
    t.tutorModel.script("explanation", { fail: "unavailable" });

    await ask(student, { ...question, conversationId: first.conversationId });

    const conversation = await t.app.tutorConversation(student, { id: first.conversationId });
    expect(conversation.ok && conversation.conversation.messages).toHaveLength(2);
  });
});

describe("what a student may send", () => {
  test.each([
    ["no input", undefined],
    ["a string", "Bonjour"],
    ["no message", {}],
    ["a message that is not text", { message: 12 }],
    ["an empty message", { message: "   \n " }],
    ["a message of control characters only", { message: CONTROLS_ONLY }],
    ["a message of 2001 characters", { message: "a".repeat(2001) }],
  ])("%s is refused before the model is called", async (_name, input) => {
    expect(await ask(student, input)).toEqual({ ok: false, reason: "invalid-message" });
    expect(t.tutorModel.calls).toEqual([]);
  });

  test("a message of 2000 characters is accepted", async () => {
    const asked = await ask(student, { message: "é".repeat(2000) });

    expect(asked.ok).toBe(true);
  });

  test("control characters are dropped from the message, line breaks are kept", async () => {
    const { conversationId } = await reply(student, {
      message: `  Une suite${NUL} converge${RTL_OVERRIDE} ?\r\nMerci${BELL}.  `,
    });

    expect(lastShown().messages.at(-1)!.content).toBe("Une suite converge ?\nMerci.");
    const conversation = await t.app.tutorConversation(student, { id: conversationId });
    expect(conversation.ok && conversation.conversation.messages[0]).toMatchObject({
      role: "student",
      content: "Une suite converge ?\nMerci.",
    });
  });

  test("the tutor answers only an active student with a profile", async () => {
    const noProfile = await signIn(t, "nouveau@example.test");
    const underAge = await signIn(t, "jeune@example.test");
    await t.app.completeProfile(
      underAge,
      profile({ birthYear: 2013, parentEmail: "parent@example.test" }),
    );
    const message = { message: "Bonjour" };

    expect(await ask(undefined, message)).toEqual({ ok: false, reason: "not-signed-in" });
    expect(await ask("no-such-session", message)).toEqual({ ok: false, reason: "not-signed-in" });
    expect(await ask(noProfile, message)).toEqual({ ok: false, reason: "not-active" });
    expect(await ask(underAge, message)).toEqual({ ok: false, reason: "not-active" });
    expect(await ask(reviewer, message)).toEqual({ ok: false, reason: "not-active" });
    expect(t.tutorModel.calls).toEqual([]);
  });
});

describe("conversations", () => {
  const question = { message: "Que veut dire qu’une suite converge ?" };

  test("a student reads their conversation: their messages and each reply labelled as AI output with its notion", async () => {
    t.tutorModel.script("explanation", "NOTION: AN.1.C1\nElle admet une limite finie.");
    const { conversationId, reply: given } = await reply(student, question);

    const read = await t.app.tutorConversation(student, { id: conversationId });

    expect(read).toEqual({
      ok: true,
      conversation: {
        id: conversationId,
        startedAt: expect.any(Date),
        attemptId: null,
        chainAttemptId: null,
        messages: [
          {
            id: expect.any(String),
            role: "student",
            content: "Que veut dire qu’une suite converge ?",
            at: expect.any(Date),
          },
          given,
        ],
      },
    });
    expect(given.aiGenerated).toBe(true);
  });

  test("a second message continues the conversation, and the model is shown the exchange so far with each reply’s header", async () => {
    t.tutorModel.script("explanation", "NOTION: AN.1.C1\nElle admet une limite finie.");
    const first = await reply(student, question);

    const second = await reply(student, {
      message: "Explique-moi le logarithme népérien.",
      conversationId: first.conversationId,
    });

    expect(second.conversationId).toBe(first.conversationId);
    expect(lastShown().messages).toEqual([
      { role: "user", content: "Que veut dire qu’une suite converge ?" },
      { role: "assistant", content: "NOTION: AN.1.C1\nElle admet une limite finie." },
      { role: "user", content: "Explique-moi le logarithme népérien." },
    ]);
    const read = await t.app.tutorConversation(student, { id: first.conversationId });
    expect(read.ok && read.conversation.messages.map((message) => message.role)).toEqual([
      "student",
      "tutor",
      "student",
      "tutor",
    ]);
  });

  test("a follow-up that matches nothing by itself keeps the notion the conversation was on", async () => {
    t.tutorModel.script("explanation", "NOTION: AN.1.C1\nElle admet une limite finie.");
    const first = await reply(student, question);
    t.tutorModel.script("explanation", "NOTION: AN.1.C1\nParce que ses termes s’en approchent.");

    const second = await reply(student, {
      message: "Et pourquoi ?",
      conversationId: first.conversationId,
    });

    expect(second.reply).toMatchObject({ notion: { code: "AN.1.C1" }, horsProgramme: false });
  });

  test("a student cannot continue or read another student’s conversation", async () => {
    const other = await newStudent("noe@example.test");
    const { conversationId } = await reply(other, question);
    const calls = t.tutorModel.calls.length;

    expect(await ask(student, { ...question, conversationId })).toEqual({
      ok: false,
      reason: "not-found",
    });
    expect(await ask(student, { ...question, conversationId: "nope" })).toEqual({
      ok: false,
      reason: "not-found",
    });
    expect(await ask(student, { ...question, conversationId: { id: 1 } })).toEqual({
      ok: false,
      reason: "not-found",
    });
    expect(await t.app.tutorConversation(student, { id: conversationId })).toEqual({
      ok: false,
      reason: "not-found",
    });
    expect(t.tutorModel.calls).toHaveLength(calls);
  });

  test("reading a conversation needs an active student and a well-formed reference", async () => {
    const { conversationId } = await reply(student, question);

    expect(await t.app.tutorConversation(undefined, { id: conversationId })).toEqual({
      ok: false,
      reason: "not-signed-in",
    });
    expect(await t.app.tutorConversation(reviewer, { id: conversationId })).toEqual({
      ok: false,
      reason: "not-active",
    });
    expect(await t.app.tutorConversation(student, { id: "nope" })).toEqual({
      ok: false,
      reason: "not-found",
    });
    expect(
      await t.app.tutorConversation(student, null as unknown as { id: string }),
    ).toEqual({ ok: false, reason: "not-found" });
  });
});

describe("asking about an exercise", () => {
  test("the model is shown the question of the student’s own attempt, never its solution, and the reply belongs to the item’s notion", async () => {
    const id = await approved(drafts.maths);
    const started = await t.app.startAttempt(student, id);
    if (!started.ok) throw new Error(started.reason);
    t.tutorModel.script("explanation", "NOTION: AN.1.C1\nQu’as-tu essayé ?");

    const asked = await reply(student, {
      message: "Je pense qu’il faut factoriser par n.",
      attemptId: started.attemptId,
    });

    const shown = lastShown();
    expect(shown.context).toContain("EXERCICE EN COURS");
    expect(shown.context).toContain("Calcule la limite de la suite $\\frac{2n+1}{n}$.");
    expect(JSON.stringify(shown)).not.toContain("explication secrète");
    expect(asked.reply.notion).toMatchObject({ code: "AN.1.C1" });
    const read = await t.app.tutorConversation(student, { attemptId: started.attemptId });
    expect(read.ok && read.conversation).toMatchObject({
      id: asked.conversationId,
      attemptId: started.attemptId,
    });
  });

  test("asking again about the same attempt continues its conversation", async () => {
    const id = await approved(drafts.maths);
    const started = await t.app.startAttempt(student, id);
    if (!started.ok) throw new Error(started.reason);
    const input = { message: "Je pense que la limite est 3.", attemptId: started.attemptId };

    const first = await reply(student, input);
    const second = await reply(student, input);

    expect(second.conversationId).toBe(first.conversationId);
    expect(lastShown().messages).toHaveLength(3);
  });

  test("a student cannot ask about another student’s attempt, nor about an attempt that does not exist", async () => {
    const id = await approved(drafts.maths);
    const other = await newStudent("noe@example.test");
    const started = await t.app.startAttempt(other, id);
    if (!started.ok) throw new Error(started.reason);
    const message = "Donne-moi la réponse.";

    expect(await ask(student, { message, attemptId: started.attemptId })).toEqual({
      ok: false,
      reason: "not-found",
    });
    expect(await ask(student, { message, attemptId: "nope" })).toEqual({
      ok: false,
      reason: "not-found",
    });
    expect(await ask(student, { message, chainAttemptId: started.attemptId })).toEqual({
      ok: false,
      reason: "not-found",
    });
    expect(t.tutorModel.calls).toEqual([]);
  });

  test("an attempt on an item withdrawn since is no longer a subject for the tutor", async () => {
    const id = await approved(drafts.maths);
    const started = await t.app.startAttempt(student, id);
    if (!started.ok) throw new Error(started.reason);
    await t.app.withdrawItem(reviewer, id, "Erreur dans l’énoncé.");

    expect(
      await ask(student, { message: "Une piste ?", attemptId: started.attemptId }),
    ).toEqual({ ok: false, reason: "not-found" });
  });
});

describe("reporting a reply", () => {
  const question = { message: "Que veut dire qu’une suite converge ?" };

  test("a student reports a reply as wrong, and a reviewer reads the reply, the question, and the reason, not who asked", async () => {
    t.tutorModel.script("explanation", "NOTION: AN.1.C1\nUne suite converge toujours.");
    const { conversationId, reply: given } = await reply(student, question);

    const flagged = await t.app.flagTutorReply(student, given.id, {
      kind: "wrong",
      reason: "  C’est faux :\nune suite peut diverger. ",
    });

    expect(flagged).toEqual({ ok: true });
    const queue = await t.app.tutorFlagQueue(reviewer);
    expect(queue).toEqual({
      ok: true,
      flags: [
        {
          id: expect.any(String),
          kind: "wrong",
          reason: "C’est faux : une suite peut diverger.",
          at: expect.any(Date),
          question: "Que veut dire qu’une suite converge ?",
          reply: "Une suite converge toujours.",
          notion: { code: "AN.1.C1", wording: "Convergence d’une suite vers une limite finie." },
          horsProgramme: false,
        },
      ],
    });
    expect(JSON.stringify(queue)).not.toContain("lea@example.test");
    expect(JSON.stringify(queue)).not.toContain("Léa");
    const read = await t.app.tutorConversation(student, { id: conversationId });
    expect(read.ok && read.conversation.messages[1]).toMatchObject({ flagged: true });
  });

  test("harmful reports come first in the queue, and a report leaves it once a reviewer has dealt with it", async () => {
    const first = await reply(student, question);
    const second = await reply(student, question);
    await t.app.flagTutorReply(student, first.reply.id, { kind: "wrong", reason: "Erreur de calcul." });
    await t.app.flagTutorReply(student, second.reply.id, { kind: "harmful", reason: "Ton blessant." });

    const queue = await t.app.tutorFlagQueue(admin);
    if (!queue.ok) throw new Error(queue.reason);
    expect(queue.flags.map((flag) => flag.kind)).toEqual(["harmful", "wrong"]);

    expect(await t.app.resolveTutorFlag(reviewer, queue.flags[0]!.id)).toEqual({ ok: true });
    const after = await t.app.tutorFlagQueue(reviewer);
    expect(after.ok && after.flags.map((flag) => flag.kind)).toEqual(["wrong"]);
    expect(await t.app.resolveTutorFlag(reviewer, queue.flags[0]!.id)).toEqual({
      ok: false,
      reason: "not-found",
    });
  });

  test("a report needs a known kind, a reason of 3 to 500 characters, and a reply not yet reported", async () => {
    const { reply: given } = await reply(student, question);
    const flag = (kind: string, reason: string) =>
      t.app.flagTutorReply(student, given.id, { kind, reason });

    expect(await flag("rude", "Une raison.")).toEqual({ ok: false, reason: "invalid-kind" });
    expect(await flag("wrong", "ab")).toEqual({ ok: false, reason: "invalid-reason" });
    expect(await flag("wrong", "a".repeat(501))).toEqual({ ok: false, reason: "invalid-reason" });
    expect(
      await t.app.flagTutorReply(student, given.id, null as unknown as { kind: string; reason: string }),
    ).toEqual({ ok: false, reason: "invalid-kind" });
    expect(await flag("wrong", "Une raison.")).toEqual({ ok: true });
    expect(await flag("harmful", "Une autre raison.")).toEqual({ ok: false, reason: "already-flagged" });
  });

  test("a student reports only a tutor reply of their own", async () => {
    const other = await newStudent("noe@example.test");
    const theirs = await reply(other, question);
    const mine = await reply(student, question);
    const read = await t.app.tutorConversation(student, { id: mine.conversationId });
    if (!read.ok) throw new Error(read.reason);
    const myQuestion = read.conversation.messages[0]!.id;
    const flag = { kind: "wrong", reason: "Une raison." };

    expect(await t.app.flagTutorReply(student, theirs.reply.id, flag)).toEqual({ ok: false, reason: "not-found" });
    expect(await t.app.flagTutorReply(student, myQuestion, flag)).toEqual({ ok: false, reason: "not-found" });
    expect(await t.app.flagTutorReply(student, "nope", flag)).toEqual({ ok: false, reason: "not-found" });
    expect(await t.app.flagTutorReply(undefined, mine.reply.id, flag)).toEqual({ ok: false, reason: "not-signed-in" });
    expect(await t.app.flagTutorReply(reviewer, mine.reply.id, flag)).toEqual({ ok: false, reason: "not-active" });
  });

  test("only a reviewer or an admin reads the queue and resolves a report", async () => {
    expect(await t.app.tutorFlagQueue(undefined)).toEqual({ ok: false, reason: "not-signed-in" });
    expect(await t.app.tutorFlagQueue(student)).toEqual({ ok: false, reason: "forbidden" });
    expect(await t.app.resolveTutorFlag(student, "nope")).toEqual({ ok: false, reason: "forbidden" });
    expect(await t.app.resolveTutorFlag(reviewer, "nope")).toEqual({ ok: false, reason: "not-found" });
  });
});
