import type { ProfileInput, TutorOutcome } from "../src/server/app.ts";
import type { ModelRequest } from "../src/server/ports.ts";
import { createTestApp, signIn, type TestApp } from "./harness.ts";

// What the tutor's test files share: a small programme, a student who
// follows it, drafted items, and the gestures of a conversation.

export const ADMIN = "admin@example.test";
export const REVIEWER = "prof@example.test";
export const KEY = "maths-2019";

/** A small made-up programme the student follows through the maths spécialité. */
export const programme = (changes: Record<string, unknown> = {}) => ({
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
            { code: "AN.1.C2", type: "notion", wording: "Suites définies par récurrence." },
          ],
        },
      ],
    },
  ],
  ...changes,
});

export const profile = (changes: Partial<ProfileInput> = {}): ProfileInput => ({
  displayName: "Léa",
  birthYear: 2009,
  birthMonth: 6,
  sessionYear: 2027,
  specialities: ["maths", "physique-chimie"],
  options: [],
  consent: true,
  ...changes,
});

const credits = {
  source: "Rédaction de l’association",
  licence: "CC BY 4.0",
  attribution: "Association Terminale, 2027",
  pool: "open",
};

export const drafts = {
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
      answer: "La limite vaut $2$ : réponse secrète.",
      accept: { kind: "maths", expected: "2" },
      explanation: "On divise numérateur et dénominateur par $n$ : explication secrète.",
    },
  },
  qcm: {
    ref: "suites-b-qcm",
    nodes: ["AN.1.C1"],
    type: "qcm",
    ...credits,
    body: {
      prompt: "La suite $u_n = \\frac{1}{n}$ est :",
      choices: ["convergente vers 0", "divergente", "non définie"],
      correct: 0,
      explanation: "Ses termes s’approchent de 0 : explication secrète.",
    },
  },
  // The suite u(n+1) = 2 u(n) + 1, from three starting values. Worked by
  // hand: from 1: 3, 7. From 2: 5, 11, 23. From 3: 7, 15, 31.
  chain: {
    ref: "suites-chaine-1",
    nodes: ["AN.1.C2"],
    type: "chain",
    ...credits,
    body: {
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
    },
  },
} as const;

type Draft = Record<string, unknown> & { ref: string };

export type Asked =
  | { ok: true; chunks: string[]; outcome: TutorOutcome }
  | { ok: false; reason: string };

export type TutorKit = Awaited<ReturnType<typeof tutorKit>>;

/**
 * A fresh application with an admin, a reviewer, the programme signed off,
 * the monthly spend ceiling set (100 euros unless told otherwise), the
 * distress wording approved (unless told otherwise), and one student,
 * "lea@example.test", who follows the programme.
 */
export async function tutorKit(
  options: { ceilingEuros?: number | null; approveWording?: boolean } = {},
) {
  const t: TestApp = await createTestApp({ firstAdminEmail: ADMIN });
  const admin = await signIn(t, ADMIN);
  const reviewer = await signIn(t, REVIEWER);
  await t.app.setRole(admin, REVIEWER, "reviewer");
  // The tutor is off until an admin sets the monthly spend ceiling.
  const ceilingEuros = options.ceilingEuros === undefined ? 100 : options.ceilingEuros;
  if (ceilingEuros !== null) {
    const set = await t.app.setUsageSettings(admin, { monthlyCeilingEuros: ceilingEuros });
    if (!set.ok) throw new Error(`Ceiling refused: ${set.reason}`);
  }

  // And it answers no one until a reviewer approves the distress wording.
  if (options.approveWording !== false) {
    await t.app.distressWording(reviewer);
    const approved = await t.app.approveDistressWording(reviewer, 1);
    if (!approved.ok) throw new Error(`Approval refused: ${approved.reason}`);
  }

  async function publish(document: Record<string, unknown>): Promise<string> {
    const loaded = await t.app.loadProgramme(admin, document);
    if (!loaded.ok) throw new Error(`Load failed: ${JSON.stringify(loaded)}`);
    const signed = await t.app.signOffProgramme(reviewer, loaded.id);
    if (!signed.ok) throw new Error(`Sign-off failed: ${signed.reason}`);
    return loaded.id;
  }
  const programmeId = await publish(programme());

  async function newStudent(
    email: string,
    changes: Partial<ProfileInput> = {},
  ): Promise<string> {
    const session = await signIn(t, email);
    const result = await t.app.completeProfile(session, profile(changes));
    if (!result.ok) throw new Error(`Profile refused: ${result.reason}`);
    return session;
  }
  const student = await newStudent("lea@example.test");

  /** Imports one item, has the reviewer approve it, and returns its id. */
  async function approved(draft: Draft): Promise<string> {
    const result = await t.app.importItems(admin, { programme: KEY, items: [draft] });
    if (!result.ok) throw new Error(`Import failed: ${JSON.stringify(result)}`);
    const list = await t.app.listItems(reviewer, { programmeId });
    if (!list.ok) throw new Error(`List failed: ${list.reason}`);
    const found = list.items.find((entry) => entry.ref === draft.ref);
    if (!found) throw new Error(`Item ${draft.ref} was not imported`);
    // A test may approve one draft under two refs: kept knowingly.
    const review = await t.app.reviewItem(reviewer, found.id, {
      action: "approve",
      version: 1,
      confirmDuplicate: true,
    });
    if (!review.ok) throw new Error(`Approval failed: ${JSON.stringify(review)}`);
    return found.id;
  }

  /** Approves the item and opens the student's attempt on it. */
  async function attemptOn(draft: Draft, session = student) {
    const itemId = await approved(draft);
    const started = await t.app.startAttempt(session, itemId);
    if (!started.ok) throw new Error(`Start refused: ${started.reason}`);
    return { itemId, attemptId: started.attemptId, item: started.item };
  }

  /** Sends a message and waits for the whole exchange, as a browser would. */
  async function ask(session: string | undefined, input: unknown): Promise<Asked> {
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

  const isCheck = (call: ModelRequest) =>
    call.purpose === "attempt-check" ||
    call.purpose === "distress-check" ||
    call.purpose === "exercise-match";
  /** The calls made to produce a reply, oldest first: the checks aside. */
  const tutoringCalls = () => t.tutorModel.calls.filter((call) => !isCheck(call));
  const callsFor = (purpose: ModelRequest["purpose"]) =>
    t.tutorModel.calls.filter((call) => call.purpose === purpose);

  return {
    t,
    admin,
    reviewer,
    student,
    programmeId,
    profile,
    publish,
    newStudent,
    approved,
    attemptOn,
    ask,
    reply,
    tutoringCalls,
    callsFor,
  };
}
