import { afterEach, beforeEach, describe, expect, test } from "vitest";
import type {
  ItemStatus,
  PracticeBody,
  ProfileInput,
  ReviewDecision,
} from "../src/server/app.ts";
import { choiceIndexFor, shuffledChoices } from "../src/server/content.ts";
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

async function newStudent(
  email: string,
  changes: Partial<ProfileInput> = {},
): Promise<string> {
  const session = await signIn(t, email);
  const result = await t.app.completeProfile(session, {
    displayName: "Léa",
    birthYear: 2009,
    birthMonth: 6,
    sessionYear: 2027,
    specialities: ["maths", "physique-chimie"],
    options: [],
    consent: true,
    ...changes,
  });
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

const bodies = {
  recall: {
    prompt: "Que signifie $u_n \\to +\\infty$ ?",
    answer: "Tout intervalle $[A, +\\infty[$ contient tous les termes à partir d’un certain rang.",
  },
  "short-answer": {
    prompt: "Calcule la limite de $\\frac{2n+1}{n}$.",
    answer: "$2$",
    accept: { kind: "maths", expected: "2" },
    explanation: "On divise numérateur et dénominateur par $n$.",
  },
  qcm: {
    prompt: "La suite $u_n = n^2$ est :",
    choices: ["convergente", "divergente vers $+\\infty$", "bornée"],
    correct: 1,
    explanation: "Elle dépasse tout réel $A$.",
  },
  chain: {
    title: "Limite d’un quotient",
    stages: [
      {
        kind: "worked",
        statement: "Limite de $\\frac{n+1}{n}$",
        steps: [
          { text: "On factorise par $n$.", expected: "1 + 1/n" },
          { text: "On conclut.", expected: "1" },
        ],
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
    statement: "Étudier la convergence de la suite définie par $u_{n+1} = \\frac{1}{2}u_n + 1$.",
    durationMinutes: 40,
    grid: [
      { criterion: "Conjecture de la limite", points: 1 },
      { criterion: "Démonstration par récurrence", points: 2.5 },
    ],
  },
  summary: { text: "Une suite tend vers $+\\infty$ si tout intervalle $[A, +\\infty[$…" },
} as const;

type TypeName = keyof typeof bodies;

/** One drafted item, complete; recall unless told otherwise. */
const item = (changes: Record<string, unknown> = {}) => ({
  ref: "suites-r1",
  nodes: ["AN.1.C1"],
  type: "recall",
  source: "Rédaction de l’association",
  licence: "CC BY 4.0",
  attribution: "Association Terminale, 2027",
  pool: "open",
  body: bodies.recall,
  ...changes,
});

const batch = (...items: Record<string, unknown>[]) => ({ programme: KEY, items });

async function importBatch(...items: Record<string, unknown>[]) {
  const result = await t.app.importItems(admin, batch(...items));
  if (!result.ok) throw new Error(`Import failed: ${JSON.stringify(result)}`);
  return result;
}

async function listed(status?: ItemStatus, node?: string) {
  const result = await t.app.listItems(reviewer, { programmeId, status, node });
  if (!result.ok) throw new Error(`List failed: ${result.reason}`);
  return result.items;
}

/** Imports one item and returns its id. */
async function imported(changes: Record<string, unknown> = {}): Promise<string> {
  const draft = item(changes);
  await importBatch(draft);
  const found = (await listed()).find((entry) => entry.ref === draft.ref);
  if (!found) throw new Error(`Item ${draft.ref} was not imported`);
  return found.id;
}

async function approved(changes: Record<string, unknown> = {}): Promise<string> {
  const id = await imported(changes);
  // These fixtures reuse one question under several refs: kept knowingly.
  const result = await t.app.reviewItem(reviewer, id, {
    action: "approve",
    version: 1,
    confirmDuplicate: true,
  });
  if (!result.ok) throw new Error(`Approval failed: ${JSON.stringify(result)}`);
  return id;
}

async function practice(node = "AN.1", session = student) {
  const result = await t.app.practiceItems(session, node);
  if (!result.ok) throw new Error(`Practice refused: ${result.reason}`);
  return result.items;
}

async function history(id: string) {
  const result = await t.app.itemHistory(reviewer, id);
  if (!result.ok) throw new Error(`History refused: ${result.reason}`);
  return result.versions;
}

describe("import", () => {
  test("an imported item waits for review at version 1, with its nodes, type, source, licence, and attribution", async () => {
    const result = await importBatch(item({ nodes: ["AN.1.C1", "AN.1.K1"] }));

    expect(result).toEqual({ ok: true, programmeId, created: 1, revised: 0, unchanged: 0 });
    expect(await listed()).toEqual([
      {
        id: expect.any(String),
        ref: "suites-r1",
        type: "recall",
        source: "Rédaction de l’association",
        licence: "CC BY 4.0",
        attribution: "Association Terminale, 2027",
        pool: "open",
        latest: { version: 1, status: "pending", body: bodies.recall, rejectReason: null },
        approvedVersion: null,
        flagCount: 0,
        flags: [],
        withdrawn: null,
        nodes: [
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
        checks: {
          checkedAt: new Date("2027-01-18T08:00:00Z"),
          maths: { outcome: "not-applicable", findings: [] },
          duplicates: [],
          terms: [],
          held: false,
        },
      },
    ]);
  });

  test.each(Object.keys(bodies) as TypeName[])(
    "a %s item is accepted and its body comes back as given",
    async (type) => {
      await importBatch(item({ type, body: bodies[type] }));

      const [entry] = await listed();
      expect(entry).toMatchObject({ type, latest: { body: bodies[type] } });
    },
  );

  test("a draft programme accepts no content", async () => {
    const loaded = await t.app.loadProgramme(
      admin,
      programme({ key: "maths-2026", firstSchoolYear: 2027 }),
    );
    expect(loaded.ok).toBe(true);

    const result = await t.app.importItems(admin, {
      programme: "maths-2026",
      items: [item()],
    });

    expect(result).toEqual({ ok: false, reason: "programme-not-signed-off" });
  });

  test("a batch for a programme that is not loaded is refused", async () => {
    const result = await t.app.importItems(admin, { programme: "inconnu", items: [item()] });

    expect(result).toEqual({ ok: false, reason: "unknown-programme" });
  });

  test("one faulty item refuses the whole batch and is named by ref and field", async () => {
    const result = await t.app.importItems(
      admin,
      batch(item(), item({ ref: "suites-r2", nodes: ["AN.9"], pool: "secret" })),
    );

    expect(result).toMatchObject({ ok: false, reason: "invalid-document" });
    const problems = (result as { problems: string[] }).problems;
    expect(problems).toEqual([
      expect.stringMatching(/^suites-r2: pool/),
      expect.stringMatching(/^suites-r2: nodes.*AN\.9/),
    ]);
    expect(await listed()).toEqual([]);
  });

  test.each<[string, unknown]>([
    ["not an object", "items"],
    ["no items", { programme: KEY, items: [] }],
    ["items not a list", { programme: KEY, items: {} }],
    ["no programme", { items: [item()] }],
    ["the same ref twice", batch(item(), item())],
    ["a ref with spaces", batch(item({ ref: "suites r1" }))],
    ["no nodes", batch(item({ nodes: [] }))],
    ["an unknown type", batch(item({ type: "essay" }))],
    ["a source that is not text", batch(item({ source: 12 }))],
    ["a null character in the attribution", batch(item({ attribution: "a\u0000b" }))],
    ["a licence far too long", batch(item({ licence: "x".repeat(501) }))],
  ])("a document with %s is refused", async (_, document) => {
    const result = await t.app.importItems(admin, document);

    expect(result).toMatchObject({ ok: false, reason: "invalid-document" });
    expect((result as { problems: string[] }).problems.length).toBeGreaterThan(0);
    expect(await listed()).toEqual([]);
  });

  test.each<[TypeName, string, unknown]>([
    ["recall", "body.answer", { prompt: "Question ?" }],
    ["recall", "body.prompt", { prompt: "", answer: "Réponse" }],
    ["recall", "body.prompt", { prompt: "a\u0000b", answer: "Réponse" }],
    ["recall", "body.answer", { prompt: "Question ?", answer: "x".repeat(20_001) }],
    ["recall", "body.hint", { ...bodies.recall, hint: "inconnu" }],
    ["recall", "body", "une chaîne"],
    ["short-answer", "body.accept", { prompt: "Q", answer: "R" }],
    ["short-answer", "body.accept.kind", { prompt: "Q", answer: "R", accept: { kind: "regex", expected: "2" } }],
    ["short-answer", "body.accept.expected", { prompt: "Q", answer: "R", accept: { kind: "maths" } }],
    ["short-answer", "body.accept.answers", { prompt: "Q", answer: "R", accept: { kind: "text", answers: [] } }],
    ["short-answer", "body.accept.answers", { prompt: "Q", answer: "R", accept: { kind: "text", answers: ["oui", 3] } }],
    ["short-answer", "body.explanation", { ...bodies["short-answer"], explanation: 4 }],
    ["qcm", "body.choices", { prompt: "Q", choices: ["seul"], correct: 0 }],
    ["qcm", "body.choices", { prompt: "Q", choices: ["a", "b", "c", "d", "e", "f", "g"], correct: 0 }],
    ["qcm", "body.correct", { prompt: "Q", choices: ["a", "b"], correct: 2 }],
    ["qcm", "body.correct", { prompt: "Q", choices: ["a", "b"], correct: "0" }],
    ["qcm", "body.correct", { prompt: "Q", choices: ["a", "b"], correct: 0.5 }],
    ["chain", "body.stages", { title: "T", stages: bodies.chain.stages.slice(0, 2) }],
    ["chain", "body.stages[1].kind", { title: "T", stages: [bodies.chain.stages[0], { ...bodies.chain.stages[1], kind: "solo" }, bodies.chain.stages[2]] }],
    ["chain", "body.stages[0].steps", { title: "T", stages: [{ kind: "worked", statement: "S", steps: [] }, bodies.chain.stages[1], bodies.chain.stages[2]] }],
    ["chain", "body.stages[0].steps[0].text", { title: "T", stages: [{ kind: "worked", statement: "S", steps: [{ expected: "1" }] }, bodies.chain.stages[1], bodies.chain.stages[2]] }],
    ["chain", "body.title", { stages: bodies.chain.stages }],
    ["chain", "body.stages[0].steps[0].given", { title: "T", stages: [{ kind: "worked", statement: "S", steps: [{ text: "Étape", given: "oui" }] }, bodies.chain.stages[1], bodies.chain.stages[2]] }],
    ["chain", "body.stages[1].steps", { title: "T", stages: [bodies.chain.stages[0], { kind: "half", statement: "S", steps: [{ text: "Une", expected: "1" }, { text: "Deux", expected: "2" }] }, bodies.chain.stages[2]] }],
    ["chain", "body.stages[1].steps", { title: "T", stages: [bodies.chain.stages[0], { kind: "half", statement: "S", steps: [{ text: "Une", given: true }, { text: "Deux", given: true }] }, bodies.chain.stages[2]] }],
    ["chain", "body.stages[1].steps[1].expected", { title: "T", stages: [bodies.chain.stages[0], { kind: "half", statement: "S", steps: [{ text: "Une", given: true }, { text: "Deux" }] }, bodies.chain.stages[2]] }],
    ["chain", "body.stages[2].steps[0].expected", { title: "T", stages: [bodies.chain.stages[0], bodies.chain.stages[1], { kind: "solo", statement: "S", steps: [{ text: "Une" }, { text: "Deux", expected: "2" }] }] }],
    ["chain", "body.stages[1].steps[1].given", { title: "T", stages: [bodies.chain.stages[0], { kind: "half", statement: "S", steps: [{ text: "Une", expected: "1" }, { text: "Deux", expected: "2", given: true }] }, bodies.chain.stages[2]] }],
    ["exam-task", "body.durationMinutes", { ...bodies["exam-task"], durationMinutes: 0 }],
    ["exam-task", "body.durationMinutes", { ...bodies["exam-task"], durationMinutes: "40" }],
    ["exam-task", "body.grid", { ...bodies["exam-task"], grid: [] }],
    ["exam-task", "body.grid[0].points", { ...bodies["exam-task"], grid: [{ criterion: "C", points: -1 }] }],
    ["exam-task", "body.grid[0].criterion", { ...bodies["exam-task"], grid: [{ points: 1 }] }],
    ["summary", "body.text", {}],
    ["summary", "body.text", { text: 12 }],
  ])("a %s item with a faulty %s is refused", async (type, field, body) => {
    const result = await t.app.importItems(admin, batch(item({ type, body })));

    expect(result).toMatchObject({ ok: false, reason: "invalid-document" });
    expect((result as { problems: string[] }).problems).toEqual([
      expect.stringContaining(`suites-r1: ${field}`),
    ]);
  });

  test("a chain needs no expected expression on the steps it shows: the worked ones and the given ones", async () => {
    const result = await t.app.importItems(
      admin,
      batch(
        item({
          type: "chain",
          body: {
            title: "T",
            stages: [
              { kind: "worked", statement: "S", steps: [{ text: "Une" }] },
              {
                kind: "half",
                statement: "S",
                steps: [{ text: "Une", given: true }, { text: "Deux", expected: "2" }],
              },
              bodies.chain.stages[2],
            ],
          },
        }),
      ),
    );

    expect(result).toMatchObject({ ok: true, created: 1 });
  });

  test("an edit that leaves a step of the solo stage without its expected expression is refused, and names the step", async () => {
    const id = await approved({ type: "chain", body: bodies.chain });

    const result = await t.app.reviewItem(reviewer, id, {
      action: "edit",
      version: 1,
      body: {
        ...bodies.chain,
        stages: [
          bodies.chain.stages[0],
          bodies.chain.stages[1],
          { kind: "solo", statement: "S", steps: [{ text: "Réponse finale" }] },
        ],
      },
    });

    expect(result).toMatchObject({ ok: false, reason: "invalid-item" });
    expect((result as { problems: string[] }).problems).toEqual([
      expect.stringContaining("body.stages[2].steps[0].expected"),
    ]);
  });

  test("an item may arrive without source, licence, or attribution, for a reviewer to complete", async () => {
    await importBatch(item({ source: "", licence: "", attribution: "" }));

    expect(await listed("pending")).toMatchObject([
      { source: "", licence: "", attribution: "" },
    ]);
  });

  test("importing the same batch twice changes nothing", async () => {
    await importBatch(item(), item({ ref: "suites-r2" }));

    const again = await importBatch(item(), item({ ref: "suites-r2" }));

    expect(again).toEqual({ ok: true, programmeId, created: 0, revised: 0, unchanged: 2 });
    const items = await listed();
    expect(items.map((entry) => [entry.ref, entry.latest.version])).toEqual([
      ["suites-r1", 1],
      ["suites-r2", 1],
    ]);
  });

  test("re-importing an approved item with another body adds a pending version and leaves the approved one served", async () => {
    const id = await approved();
    const reworded = { ...bodies.recall, answer: "Les termes dépassent tout réel $A$." };

    const result = await importBatch(item({ body: reworded }));

    expect(result).toEqual({ ok: true, programmeId, created: 0, revised: 1, unchanged: 0 });
    expect(await history(id)).toMatchObject([
      { version: 1, status: "approved", body: bodies.recall },
      { version: 2, status: "pending", body: reworded },
    ]);
    expect(await practice()).toMatchObject([{ id, version: 1 }]);
  });

  test("re-importing with another licence pool goes through review again", async () => {
    const id = await approved({ pool: "non-commercial" });

    await importBatch(item({ pool: "open" }));

    expect(await history(id)).toMatchObject([
      { version: 1, status: "approved", pool: "non-commercial" },
      { version: 2, status: "pending", pool: "open" },
    ]);
    // The approved version is still the non-commercial one, held back.
    expect(await practice()).toEqual([]);
  });

  test("a re-import cannot change an item's type", async () => {
    await importBatch(item());

    const result = await t.app.importItems(
      admin,
      batch(item({ type: "summary", body: bodies.summary })),
    );

    expect(result).toMatchObject({
      ok: false,
      reason: "invalid-document",
      problems: [expect.stringMatching(/^suites-r1: type/)],
    });
  });

  test("a re-import retags an item never approved, and cannot retag an approved one", async () => {
    await importBatch(item());
    await importBatch(item({ nodes: ["AN.1.K1"] }));
    expect((await listed())[0]!.nodes.map((node) => node.code)).toEqual(["AN.1.K1"]);

    await approved({ nodes: ["AN.1.K1"] });
    const result = await t.app.importItems(admin, batch(item({ nodes: ["AN.2"] })));

    expect(result).toMatchObject({
      ok: false,
      reason: "invalid-document",
      problems: [expect.stringMatching(/^suites-r1: nodes/)],
    });
    expect(await practice("AN.2")).toEqual([]);
  });
});

describe("authorisation", () => {
  const staffOperations: [string, (session: string | undefined, id: string) => Promise<{ ok: boolean; reason?: string }>][] = [
    ["listItems", (session) => t.app.listItems(session, { programmeId })],
    [
      "reviewItem",
      async (session, id) =>
        t.app.reviewItem(session, id, {
          action: "approve",
          version: (await history(id)).length,
        }),
    ],
    ["itemHistory", (session, id) => t.app.itemHistory(session, id)],
    ["nonCommercialPool", (session) => t.app.nonCommercialPool(session)],
  ];
  const adminOperations: typeof staffOperations = [
    ["importItems", (session) => t.app.importItems(session, batch(item({ ref: "autre" })))],
    [
      "setNonCommercialPool",
      (session) =>
        t.app.setNonCommercialPool(session, { enabled: true, clearedByLawyer: true }),
    ],
  ];
  const withdrawals: typeof staffOperations = [
    ["withdrawItem", (session, id) => t.app.withdrawItem(session, id, "Erreur signalée.")],
    ["reinstateItem", (session, id) => t.app.reinstateItem(session, id)],
  ];

  test.each([...staffOperations, ...adminOperations, ...withdrawals])(
    "%s refuses a signed-out caller and a student",
    async (_, call) => {
      const id = await imported();

      expect(await call(undefined, id)).toEqual({ ok: false, reason: "not-signed-in" });
      expect(await call("not-a-session", id)).toEqual({ ok: false, reason: "not-signed-in" });
      expect(await call(student, id)).toEqual({ ok: false, reason: "forbidden" });
    },
  );

  test.each(staffOperations)("%s is open to a reviewer and to an admin", async (_, call) => {
    const id = await imported();

    expect(await call(reviewer, id)).toMatchObject({ ok: true });
    // Imported again so that the admin, too, finds a pending version.
    await importBatch(item({ attribution: "Autre" }));
    expect(await call(admin, id)).toMatchObject({ ok: true });
  });

  test.each(adminOperations)("%s refuses a reviewer", async (_, call) => {
    expect(await call(reviewer, "")).toEqual({ ok: false, reason: "forbidden" });
  });

  test("a student's attempt to approve leaves the item pending", async () => {
    const id = await imported();

    await t.app.reviewItem(student, id, { action: "approve", version: 1 });

    expect(await history(id)).toMatchObject([{ status: "pending" }]);
    expect(await practice()).toEqual([]);
  });

  test.each<[string, () => Promise<string | undefined>]>([
    ["signed out", async () => undefined],
    ["without a profile", () => signIn(t, "nouveau@example.test")],
    [
      "locked until a parent confirms",
      () =>
        newStudent("jeune@example.test", {
          birthYear: 2013,
          parentEmail: "parent@example.test",
        }),
    ],
    ["a reviewer, who follows no programme", async () => reviewer],
  ])("practiceItems serves nothing to an account %s", async (who, session) => {
    await approved();

    const result = await t.app.practiceItems(await session(), "AN.1");

    expect(result).toEqual({
      ok: false,
      reason: who === "signed out" ? "not-signed-in" : "not-active",
    });
  });
});

describe("review", () => {
  test("an approval records the reviewer and the time, and the item is served as teacher-checked", async () => {
    const id = await imported();

    const result = await t.app.reviewItem(reviewer, id, { action: "approve", version: 1 });

    expect(result).toEqual({ ok: true, version: 1, status: "approved" });
    expect(await history(id)).toMatchObject([
      {
        version: 1,
        status: "approved",
        reviewedBy: REVIEWER,
        reviewedAt: new Date("2027-01-18T08:00:00Z"),
      },
    ]);
    expect(await practice()).toEqual([
      {
        id,
        version: 1,
        type: "recall",
        body: { prompt: bodies.recall.prompt },
        teacherChecked: true,
        source: "Rédaction de l’association",
        licence: "CC BY 4.0",
        attribution: "Association Terminale, 2027",
      },
    ]);
  });

  test("a rejection needs a reason, records it with the reviewer, and the item is never served", async () => {
    const id = await imported();

    expect(await t.app.reviewItem(reviewer, id, { action: "reject", version: 1, reason: "  " })).toEqual({
      ok: false,
      reason: "reason-required",
    });
    const result = await t.app.reviewItem(reviewer, id, {
      action: "reject",
      version: 1,
      reason: "Hors programme.",
    });

    expect(result).toEqual({ ok: true, version: 1, status: "rejected" });
    expect(await history(id)).toMatchObject([
      { status: "rejected", rejectReason: "Hors programme.", reviewedBy: REVIEWER },
    ]);
    expect(await listed("rejected")).toMatchObject([
      { id, latest: { rejectReason: "Hors programme." } },
    ]);
    expect(await practice()).toEqual([]);
  });

  test("a pending item is never served", async () => {
    await imported();

    expect(await practice()).toEqual([]);
  });

  test("an edit creates version 2, approved under the reviewer's name, and version 1 stays in the history", async () => {
    const id = await imported();
    t.advance(60_000);
    const corrected = { ...bodies.recall, answer: "Réponse corrigée." };

    const result = await t.app.reviewItem(admin, id, { action: "edit", version: 1, body: corrected });

    expect(result).toEqual({ ok: true, version: 2, status: "approved" });
    expect(await history(id)).toMatchObject([
      { version: 1, status: "superseded", body: bodies.recall, reviewedBy: null, reviewedAt: null },
      {
        version: 2,
        status: "approved",
        body: corrected,
        source: "Rédaction de l’association",
        reviewedBy: ADMIN,
        reviewedAt: new Date("2027-01-18T08:01:00Z"),
      },
    ]);
    expect(await practice()).toMatchObject([{ id, version: 2 }]);
    expect(await listed("pending")).toEqual([]);
  });

  test("an item without source, licence, and attribution cannot be approved", async () => {
    const id = await imported({ licence: "" });

    const result = await t.app.reviewItem(reviewer, id, { action: "approve", version: 1 });

    expect(result).toEqual({ ok: false, reason: "missing-attribution" });
    expect(await practice()).toEqual([]);
  });

  test.each(["source", "licence", "attribution"])(
    "an edit that leaves the %s empty is refused",
    async (field) => {
      const id = await imported();

      const result = await t.app.reviewItem(reviewer, id, { action: "edit", version: 1, [field]: "   " });

      expect(result).toEqual({ ok: false, reason: "missing-attribution" });
      expect(await history(id)).toHaveLength(1);
    },
  );

  test("a reviewer completes the attribution by an edit, which approves the item", async () => {
    const id = await imported({ source: "", licence: "", attribution: "" });

    const result = await t.app.reviewItem(reviewer, id, {
      action: "edit",
      version: 1,
      source: "Annales du bac 2023",
      licence: "Licence Ouverte 2.0",
      attribution: "Ministère de l’Éducation nationale",
      pool: "share-alike",
    });

    expect(result).toMatchObject({ ok: true, version: 2 });
    expect(await practice()).toMatchObject([
      {
        source: "Annales du bac 2023",
        licence: "Licence Ouverte 2.0",
        attribution: "Ministère de l’Éducation nationale",
      },
    ]);
  });

  test("an edit with a body that does not fit the item's type is refused", async () => {
    const id = await imported();

    const result = await t.app.reviewItem(reviewer, id, {
      action: "edit",
      version: 1,
      body: bodies.summary,
    });

    expect(result).toMatchObject({ ok: false, reason: "invalid-item" });
    expect((result as { problems: string[] }).problems.join(" ")).toContain("body.prompt");
    expect(await history(id)).toHaveLength(1);
  });

  test("an edit with an unknown pool is refused", async () => {
    const id = await imported();

    const result = await t.app.reviewItem(reviewer, id, { action: "edit", version: 1, pool: "secret" });

    expect(result).toMatchObject({ ok: false, reason: "invalid-item" });
  });

  test("an unknown decision or item is refused", async () => {
    const id = await imported();

    expect(
      await t.app.reviewItem(reviewer, id, { action: "publish", version: 1 } as never),
    ).toEqual({ ok: false, reason: "invalid-decision" });
    expect(await t.app.reviewItem(reviewer, "nope", { action: "approve", version: 1 })).toEqual({
      ok: false,
      reason: "not-found",
    });
    expect(await t.app.itemHistory(reviewer, "nope")).toEqual({ ok: false, reason: "not-found" });
  });

  test("a decided version cannot be decided again", async () => {
    const id = await approved();

    expect(await t.app.reviewItem(reviewer, id, { action: "reject", version: 1, reason: "Trop tard." })).toEqual({
      ok: false,
      reason: "nothing-pending",
    });
    expect(await practice()).toHaveLength(1);
  });

  test("when two reviewers decide at once, one decision stands", async () => {
    const id = await imported();

    const results = await Promise.all([
      t.app.reviewItem(reviewer, id, { action: "approve", version: 1 }),
      t.app.reviewItem(admin, id, { action: "reject", version: 1, reason: "Erreur de signe." }),
    ]);

    expect(results.filter((result) => result.ok)).toHaveLength(1);
    expect(results.find((result) => !result.ok)).toEqual({
      ok: false,
      reason: "nothing-pending",
    });
    expect(await history(id)).toHaveLength(1);
  });

  test("a newer version that is rejected leaves the last approved one served", async () => {
    const id = await approved();
    await importBatch(item({ body: { ...bodies.recall, answer: "Version douteuse." } }));

    await t.app.reviewItem(reviewer, id, { action: "reject", version: 2, reason: "Faux." });

    expect(await history(id)).toMatchObject([{ status: "approved" }, { status: "rejected" }]);
    expect(await practice()).toMatchObject([{ id, version: 1 }]);
  });

  test("the console filters by the status of the latest version and by chapter", async () => {
    await importBatch(
      item(),
      item({ ref: "suites-r2", nodes: ["AN.1.K1"] }),
      item({ ref: "limites-r1", nodes: ["AN.2"] }),
    );
    const first = (await listed()).find((entry) => entry.ref === "suites-r1");
    // The drafts ask the same question: this one is kept knowingly.
    await t.app.reviewItem(reviewer, first!.id, {
      action: "approve",
      version: 1,
      confirmDuplicate: true,
    });

    expect((await listed("pending")).map((entry) => entry.ref)).toEqual([
      "limites-r1",
      "suites-r2",
    ]);
    expect((await listed("approved")).map((entry) => entry.ref)).toEqual(["suites-r1"]);
    expect((await listed(undefined, "AN.1")).map((entry) => entry.ref)).toEqual([
      "suites-r1",
      "suites-r2",
    ]);
    expect((await listed("pending", "AN.2")).map((entry) => entry.ref)).toEqual(["limites-r1"]);
    expect(await listed(undefined, "AN.9")).toEqual([]);
  });
});

describe("serving", () => {
  test("a node serves the items tagged to it or beneath it, and no others", async () => {
    await approved();
    await approved({ ref: "limites-r1", nodes: ["AN.2"] });

    expect(await practice("AN.1.C1")).toHaveLength(1);
    expect(await practice("AN.1")).toHaveLength(1);
    expect(await practice("AN")).toHaveLength(2);
    expect(await practice("AN.1.K1")).toEqual([]);
  });

  test("a node outside the student's programme is unknown", async () => {
    await approved();
    const other = await newStudent("ses@example.test", {
      specialities: ["ses", "physique-chimie"],
    });

    expect(await t.app.practiceItems(student, "ZZ.9")).toEqual({
      ok: false,
      reason: "unknown-node",
    });
    expect(await t.app.practiceItems(other, "AN.1")).toEqual({
      ok: false,
      reason: "unknown-node",
    });
  });

  test.each<[TypeName, PracticeBody]>([
    ["recall", { prompt: "Que signifie $u_n \\to +\\infty$ ?" }],
    ["short-answer", { prompt: "Calcule la limite de $\\frac{2n+1}{n}$." }],
    [
      "chain",
      {
        title: "Limite d’un quotient",
        stages: [
          {
            kind: "worked",
            statement: "Limite de $\\frac{n+1}{n}$",
            steps: [
              { text: "On factorise par $n$.", expected: "1 + 1/n" },
              { text: "On conclut.", expected: "1" },
            ],
          },
          {
            kind: "half",
            statement: "Limite de $\\frac{3n+1}{n}$",
            steps: [{ text: "Factorise par $n$." }, { blank: true }],
          },
          { kind: "solo", statement: "Limite de $\\frac{5n-2}{n}$", steps: null },
        ],
      },
    ],
    [
      "exam-task",
      {
        statement:
          "Étudier la convergence de la suite définie par $u_{n+1} = \\frac{1}{2}u_n + 1$.",
        durationMinutes: 40,
        totalPoints: 3.5,
      },
    ],
    [
      "summary",
      { text: "Une suite tend vers $+\\infty$ si tout intervalle $[A, +\\infty[$…" },
    ],
  ])("a %s item reaches the student without its answer", async (type, expected) => {
    await approved({ type, body: bodies[type] });

    const [served] = await practice();

    expect(served).toMatchObject({ type, teacherChecked: true });
    expect(served!.body).toEqual(expected);
  });

  const sixChoices = {
    prompt: "Quelle est la limite de $\\frac{1}{n}$ ?",
    choices: ["$0$", "$1$", "$+\\infty$", "$-\\infty$", "$e$", "Elle n’existe pas"],
    correct: 0,
    explanation: "Le dénominateur dépasse tout réel.",
  };
  type Served = { prompt: string; choices: { key: string; text: string }[] };

  test("a QCM reaches the student as keyed choices, without the answer or the stored order", async () => {
    await approved({ type: "qcm", body: sixChoices });

    const body = (await practice())[0]!.body as Served;

    expect(Object.keys(body).sort()).toEqual(["choices", "prompt"]);
    expect(body.prompt).toBe("Quelle est la limite de $\\frac{1}{n}$ ?");
    expect(body.choices.map((choice) => choice.text).sort()).toEqual(
      [...sixChoices.choices].sort(),
    );
    for (const choice of body.choices) {
      expect(Object.keys(choice).sort()).toEqual(["key", "text"]);
      expect(choice.key).toMatch(/^[0-9a-f]{16,}$/);
    }
    expect(new Set(body.choices.map((choice) => choice.key)).size).toBe(6);
    // The same student finds the same order and keys on every visit.
    expect((await practice())[0]!.body).toEqual(body);
  });

  test("two students can receive a QCM's choices in different orders, under different keys", async () => {
    await approved({ type: "qcm", body: sixChoices });
    const sessions = [student];
    for (const name of ["a", "b", "c", "d"]) {
      sessions.push(await newStudent(`eleve-${name}@example.test`));
    }

    const served: Served[] = [];
    for (const session of sessions) {
      served.push((await practice("AN.1", session))[0]!.body as Served);
    }

    const orders = served.map((body) => body.choices.map((choice) => choice.text).join("|"));
    expect(new Set(orders).size).toBeGreaterThan(1);
    const keys = served.flatMap((body) => body.choices.map((choice) => choice.key));
    expect(new Set(keys).size).toBe(30);
  });

  test("a choice key maps back to the stored index, for that student only", () => {
    const seed = "5f0c7e9a-1d2b-4c3d-8e4f-a1b2c3d4e5f6";
    const choices = ["zéro", "un", "deux", "trois"];

    const served = shuffledChoices(seed, "account-1", choices);

    expect(served.map((choice) => choice.text).sort()).toEqual([...choices].sort());
    for (const choice of served) {
      const index = choiceIndexFor(seed, "account-1", choices.length, choice.key);
      expect(choices[index!]).toBe(choice.text);
      expect(choiceIndexFor(seed, "account-2", choices.length, choice.key)).toBeNull();
    }
    expect(choiceIndexFor(seed, "account-1", choices.length, "not-a-key")).toBeNull();
  });

  test.each(["AN\u0000", "AN 1", "A".repeat(65), "", "AN';--"])(
    "the malformed node code %j is unknown to the student and lists nothing for staff",
    async (code) => {
      await approved();

      expect(await t.app.practiceItems(student, code)).toEqual({
        ok: false,
        reason: "unknown-node",
      });
      expect(await t.app.listItems(reviewer, { programmeId, node: code })).toEqual({
        ok: true,
        items: [],
      });
    },
  );

  test("a programme id that is not an id lists nothing", async () => {
    await imported();

    expect(await t.app.listItems(reviewer, { programmeId: "x\u0000" })).toEqual({
      ok: true,
      items: [],
    });
  });
});

describe("the non-commercial pool", () => {
  const open = { enabled: true, clearedByLawyer: true };

  test("is held back until an admin switches it on, and the switch records who and when", async () => {
    await approved({ pool: "non-commercial" });
    await approved({ ref: "suites-r2", pool: "share-alike" });

    expect(await t.app.nonCommercialPool(reviewer)).toEqual({
      ok: true,
      enabled: false,
      changedBy: null,
      changedAt: null,
    });
    expect(await practice()).toHaveLength(1);

    t.advance(60_000);
    expect(await t.app.setNonCommercialPool(admin, open)).toEqual({ ok: true });
    expect(await t.app.nonCommercialPool(reviewer)).toEqual({
      ok: true,
      enabled: true,
      changedBy: ADMIN,
      changedAt: new Date("2027-01-18T08:01:00Z"),
    });
    expect(await practice()).toHaveLength(2);

    t.advance(60_000);
    expect(await t.app.setNonCommercialPool(admin, { enabled: false })).toEqual({ ok: true });
    expect(await t.app.nonCommercialPool(admin)).toMatchObject({
      enabled: false,
      changedAt: new Date("2027-01-18T08:02:00Z"),
    });
    expect(await practice()).toHaveLength(1);
  });

  test.each<[string, object]>([
    ["no statement", { enabled: true }],
    ["a false statement", { enabled: true, clearedByLawyer: false }],
    ["a statement that is not a boolean", { enabled: true, clearedByLawyer: "true" }],
    ["an enabled flag that is not a boolean", { enabled: "true", clearedByLawyer: true }],
  ])("stays closed when asked to open with %s that a lawyer cleared it", async (_, change) => {
    await approved({ pool: "non-commercial" });

    const result = await t.app.setNonCommercialPool(admin, change as never);

    expect(result).toEqual({ ok: false, reason: "clearance-required" });
    expect(await t.app.nonCommercialPool(admin)).toMatchObject({
      enabled: false,
      changedBy: null,
    });
    expect(await practice()).toEqual([]);
  });

  test("decides on the newest approved version: an item moved into it is held back whole", async () => {
    const id = await approved();
    const moved = await t.app.reviewItem(reviewer, id, {
      action: "edit",
      version: 1,
      pool: "non-commercial",
    });
    expect(moved).toEqual({ ok: true, version: 2, status: "approved" });

    // The open version 1 is not served in its place.
    expect(await practice()).toEqual([]);

    await t.app.setNonCommercialPool(admin, open);
    expect(await practice()).toMatchObject([{ id, version: 2 }]);
  });
});

describe("a decision on a version since replaced", () => {
  const reworded = { ...bodies.recall, answer: "Nouvelle rédaction." };

  test.each<[string, object]>([
    ["approve", { action: "approve" }],
    ["reject", { action: "reject", reason: "Faux." }],
    ["edit", { action: "edit", source: "Autre source" }],
  ])("%s is refused and the newer version stays pending", async (_, decision) => {
    // The reviewer reads version 1; the admin then re-imports a changed body.
    const id = await imported();
    await importBatch(item({ body: reworded }));

    const result = await t.app.reviewItem(reviewer, id, {
      ...decision,
      version: 1,
    } as ReviewDecision);

    expect(result).toEqual({ ok: false, reason: "stale-version" });
    const versions = await history(id);
    expect(versions).toHaveLength(2);
    expect(versions).toMatchObject([
      { version: 1, status: "superseded", reviewedBy: null },
      { version: 2, status: "pending", body: reworded, reviewedBy: null },
    ]);
    expect(await practice()).toEqual([]);
  });

  test.each([undefined, "1", 1.5, 0, 7])(
    "a decision naming the version %j is refused",
    async (version) => {
      const id = await imported();

      const result = await t.app.reviewItem(reviewer, id, {
        action: "approve",
        version,
      } as never);

      expect(result).toEqual({
        ok: false,
        reason: version === 7 ? "stale-version" : "invalid-decision",
      });
      expect(await history(id)).toMatchObject([{ status: "pending" }]);
    },
  );
});

describe("an edit", () => {
  test("that names no field is refused and approves nothing", async () => {
    const id = await imported();

    const result = await t.app.reviewItem(reviewer, id, { action: "edit", version: 1 });

    expect(result).toEqual({ ok: false, reason: "invalid-decision" });
    expect(await history(id)).toMatchObject([{ version: 1, status: "pending" }]);
    expect(await practice()).toEqual([]);
  });

  test("that leaves the version as it was is refused and approves nothing", async () => {
    const id = await imported();

    const result = await t.app.reviewItem(reviewer, id, {
      action: "edit",
      version: 1,
      body: { answer: bodies.recall.answer, prompt: bodies.recall.prompt },
      source: " Rédaction de l’association ",
      licence: "CC BY 4.0",
      attribution: "Association Terminale, 2027",
      pool: "open",
    });

    expect(result).toEqual({ ok: false, reason: "unchanged" });
    expect(await history(id)).toMatchObject([{ version: 1, status: "pending" }]);
    expect(await practice()).toEqual([]);
  });

  test("cannot bring a rejected version back unchanged", async () => {
    const id = await imported();
    await t.app.reviewItem(reviewer, id, { action: "reject", version: 1, reason: "Faux." });

    const result = await t.app.reviewItem(admin, id, {
      action: "edit",
      version: 1,
      body: bodies.recall,
    });

    expect(result).toEqual({ ok: false, reason: "unchanged" });
    expect(await history(id)).toMatchObject([{ version: 1, status: "rejected" }]);
    expect(await practice()).toEqual([]);
  });

  test("that corrects a rejected version is approved as the next version", async () => {
    const id = await imported();
    await t.app.reviewItem(reviewer, id, { action: "reject", version: 1, reason: "Faux." });

    const result = await t.app.reviewItem(admin, id, {
      action: "edit",
      version: 1,
      body: { ...bodies.recall, answer: "Réponse juste." },
    });

    expect(result).toEqual({ ok: true, version: 2, status: "approved" });
    expect(await history(id)).toMatchObject([
      { version: 1, status: "rejected" },
      { version: 2, status: "approved", reviewedBy: ADMIN },
    ]);
  });
});

describe("re-import and history", () => {
  test("a pending version replaced by a re-import is marked superseded", async () => {
    const id = await imported();

    await importBatch(item({ body: { ...bodies.recall, answer: "Autre réponse." } }));

    expect(await history(id)).toMatchObject([
      { version: 1, status: "superseded" },
      { version: 2, status: "pending" },
    ]);
    expect(await listed("pending")).toMatchObject([{ id, latest: { version: 2 } }]);
  });

  test("re-importing the original batch after a reviewer's edit changes nothing", async () => {
    const id = await imported();
    await t.app.reviewItem(reviewer, id, {
      action: "edit",
      version: 1,
      body: { ...bodies.recall, answer: "Réponse corrigée." },
    });

    const again = await importBatch(item());

    expect(again).toEqual({ ok: true, programmeId, created: 0, revised: 0, unchanged: 1 });
    expect(await history(id)).toHaveLength(2);
    expect(await practice()).toMatchObject([{ id, version: 2 }]);
  });
});

describe("withdrawal", () => {
  test("a withdrawn item is no longer served, and the record says who, when, and why", async () => {
    const id = await approved();
    await approved({ ref: "suites-r2" });
    t.advance(60_000);

    const result = await t.app.withdrawItem(reviewer, id, " Erreur de signe signalée. ");

    expect(result).toEqual({ ok: true });
    expect((await practice()).map((served) => served.id)).not.toContain(id);
    expect(await practice()).toHaveLength(1);
    const record = {
      by: REVIEWER,
      at: new Date("2027-01-18T08:01:00Z"),
      reason: "Erreur de signe signalée.",
    };
    const seen = await t.app.itemHistory(admin, id);
    expect(seen).toMatchObject({ ok: true, withdrawn: record });
    expect((await listed()).find((entry) => entry.id === id)).toMatchObject({
      approvedVersion: 1,
      withdrawn: record,
    });
  });

  test("the console filters on withdrawn items", async () => {
    const id = await approved();
    await approved({ ref: "suites-r2" });
    await t.app.withdrawItem(admin, id, "Doublon.");

    const withdrawn = await t.app.listItems(reviewer, { programmeId, withdrawn: true });
    const inCirculation = await t.app.listItems(reviewer, {
      programmeId,
      withdrawn: false,
      status: "approved",
    });

    expect(withdrawn).toMatchObject({ items: [{ ref: "suites-r1" }] });
    expect((withdrawn as { items: unknown[] }).items).toHaveLength(1);
    expect(inCirculation).toMatchObject({ items: [{ ref: "suites-r2", withdrawn: null }] });
    expect((inCirculation as { items: unknown[] }).items).toHaveLength(1);
  });

  test("a withdrawal needs a reason and an approved version, once", async () => {
    const pending = await imported({ ref: "suites-r2" });
    const id = await approved();

    expect(await t.app.withdrawItem(reviewer, id, "  ")).toEqual({
      ok: false,
      reason: "reason-required",
    });
    expect(await t.app.withdrawItem(reviewer, id, "x".repeat(1001))).toEqual({
      ok: false,
      reason: "reason-required",
    });
    expect(await practice()).toHaveLength(1);
    expect(await t.app.withdrawItem(reviewer, pending, "Faux.")).toEqual({
      ok: false,
      reason: "not-approved",
    });
    expect(await t.app.withdrawItem(reviewer, "nope", "Faux.")).toEqual({
      ok: false,
      reason: "not-found",
    });
    expect(await t.app.withdrawItem(reviewer, id, "Faux.")).toEqual({ ok: true });
    expect(await t.app.withdrawItem(admin, id, "Encore.")).toEqual({
      ok: false,
      reason: "already-withdrawn",
    });
    expect(await t.app.itemHistory(reviewer, id)).toMatchObject({
      withdrawn: { by: REVIEWER, reason: "Faux." },
    });
  });

  test("a reinstated item is served again", async () => {
    const id = await approved();
    expect(await t.app.reinstateItem(reviewer, id)).toEqual({
      ok: false,
      reason: "not-withdrawn",
    });
    await t.app.withdrawItem(reviewer, id, "À vérifier.");

    expect(await t.app.reinstateItem(admin, id)).toEqual({ ok: true });

    expect(await practice()).toMatchObject([{ id, version: 1 }]);
    expect(await t.app.itemHistory(reviewer, id)).toMatchObject({ withdrawn: null });
    expect(await t.app.reinstateItem(reviewer, "nope")).toEqual({
      ok: false,
      reason: "not-found",
    });
  });

  test("approving a newer version reinstates the item", async () => {
    const id = await approved();
    await t.app.withdrawItem(reviewer, id, "Erreur de signe.");
    await importBatch(item({ body: { ...bodies.recall, answer: "Réponse corrigée." } }));
    // A pending correction alone does not bring the item back.
    expect(await practice()).toEqual([]);

    await t.app.reviewItem(reviewer, id, { action: "approve", version: 2 });

    expect(await practice()).toMatchObject([{ id, version: 2 }]);
    expect(await t.app.itemHistory(reviewer, id)).toMatchObject({ withdrawn: null });
  });

  test("rejecting a newer version leaves the item withdrawn", async () => {
    const id = await approved();
    await t.app.withdrawItem(reviewer, id, "Erreur de signe.");
    await importBatch(item({ body: { ...bodies.recall, answer: "Encore faux." } }));

    await t.app.reviewItem(reviewer, id, { action: "reject", version: 2, reason: "Faux." });

    expect(await practice()).toEqual([]);
  });

  test("editing a withdrawn item reinstates it", async () => {
    const id = await approved();
    await t.app.withdrawItem(reviewer, id, "Erreur de signe.");

    await t.app.reviewItem(reviewer, id, {
      action: "edit",
      version: 1,
      body: { ...bodies.recall, answer: "Réponse corrigée." },
    });

    expect(await practice()).toMatchObject([{ id, version: 2 }]);
  });
});
