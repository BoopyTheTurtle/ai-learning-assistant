import { afterEach, beforeEach, expect, test } from "vitest";
import { createTestApp, signIn, type TestApp } from "./harness.ts";

const ADMIN = "admin@example.test";
const REVIEWER = "prof@example.test";

let t: TestApp;
let admin: string;
let reviewer: string;

const programme = (key: string, changes: Record<string, unknown> = {}) => ({
  key,
  subject: "maths-specialite",
  track: "generale",
  level: "terminale",
  title: `Programme ${key}`,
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
          children: [{ code: "AN.1.C1", type: "notion", wording: "Limite d’une suite." }],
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

beforeEach(async () => {
  t = await createTestApp({ firstAdminEmail: ADMIN });
  admin = await signIn(t, ADMIN);
  reviewer = await signIn(t, REVIEWER);
  await t.app.setRole(admin, REVIEWER, "reviewer");
});
afterEach(async () => {
  await t.close();
});

const credits = {
  source: "Rédaction de l’association",
  licence: "CC BY 4.0",
  attribution: "Association Terminale, 2027",
  pool: "open",
};

// Each draft asks something of its own: none is another's duplicate.
const recall = (ref: string, nodes = ["AN.1.C1"]) => ({
  ref,
  nodes,
  type: "recall",
  ...credits,
  body: { prompt: `Rappel ${ref} ?`, answer: "Une réponse." },
});
const qcm = (ref: string) => ({
  ref,
  nodes: ["AN.1.C1"],
  type: "qcm",
  ...credits,
  body: { prompt: `Choix ${ref} ?`, choices: ["oui", "non"], correct: 0 },
});
const short = (ref: string) => ({
  ref,
  nodes: ["AN.1.C1"],
  type: "short-answer",
  ...credits,
  body: { prompt: `Mot ${ref} ?`, answer: "Oui.", accept: { kind: "text", answers: ["oui"] } },
});
const chain = (ref: string) => ({
  ref,
  nodes: ["AN.1.C1"],
  type: "chain",
  ...credits,
  body: {
    title: `Chaîne ${ref}`,
    stages: [
      { kind: "worked", statement: `Exemple ${ref}`, steps: [{ text: "Étape.", expected: "1" }] },
      {
        kind: "half",
        statement: `Moitié ${ref}`,
        steps: [
          { text: "Étape.", expected: "2", given: true },
          { text: "Étape.", expected: "3" },
        ],
      },
      { kind: "solo", statement: `Seul ${ref}`, steps: [{ text: "Étape.", expected: "4" }] },
    ],
  },
});
const examTask = (ref: string) => ({
  ref,
  nodes: ["AN.1.C1"],
  type: "exam-task",
  ...credits,
  body: {
    statement: `Sujet ${ref}`,
    durationMinutes: 30,
    grid: [{ criterion: "Méthode", points: 2 }],
  },
});
const summary = (ref: string, nodes = ["AN.1.C1"]) => ({
  ref,
  nodes,
  type: "summary",
  ...credits,
  body: { text: `Fiche ${ref}` },
});

/** Imports the drafts and approves each one named in `approve`. */
async function load(
  key: string,
  programmeId: string,
  drafts: { ref: string }[],
  approve: string[] = drafts.map((draft) => draft.ref),
) {
  const result = await t.app.importItems(admin, { programme: key, items: drafts });
  if (!result.ok) throw new Error(`Import failed: ${JSON.stringify(result)}`);
  const list = await t.app.listItems(reviewer, { programmeId });
  if (!list.ok) throw new Error(`List failed: ${list.reason}`);
  for (const ref of approve) {
    const item = list.items.find((entry) => entry.ref === ref)!;
    const review = await t.app.reviewItem(reviewer, item.id, { action: "approve", version: 1 });
    if (!review.ok) throw new Error(`Approval of ${ref} failed: ${JSON.stringify(review)}`);
  }
  return new Map(list.items.map((entry) => [entry.ref, entry.id]));
}

async function report(programmeId: string) {
  const result = await t.app.coverageReport(reviewer, programmeId);
  if (!result.ok) throw new Error(`Report failed: ${result.reason}`);
  return result.report;
}

const TARGETS = { "review-questions": 30, chains: 4, "exam-tasks": 3, summaries: 1 };

test("the report counts approved items per chapter against the targets", async () => {
  const id = await publish(programme("maths-2019"));
  await load(
    "maths-2019",
    id,
    [
      recall("r1"),
      qcm("q1"),
      short("s1"),
      chain("c1"),
      examTask("e1"),
      summary("f1"),
      recall("r2", ["AN.2"]),
      // Pending: not counted.
      recall("r3"),
    ],
    ["r1", "q1", "s1", "c1", "e1", "f1", "r2"],
  );

  const found = await report(id);
  expect(found.programme).toEqual({
    id,
    key: "maths-2019",
    title: "Programme maths-2019",
    subject: "maths-specialite",
  });
  expect(found.depth).toBe("full");
  expect(found.targets).toEqual(TARGETS);
  expect(found.chapters).toEqual([
    {
      code: "AN.1",
      wording: "Suites",
      // Recall, QCM, and short answer are the review questions.
      counts: { "review-questions": 3, chains: 1, "exam-tasks": 1, summaries: 1 },
      missing: { "review-questions": 27, chains: 3, "exam-tasks": 2, summaries: 0 },
      complete: false,
      inScope: true,
    },
    {
      code: "AN.2",
      wording: "Limites des fonctions",
      counts: { "review-questions": 1, chains: 0, "exam-tasks": 0, summaries: 0 },
      missing: { "review-questions": 29, chains: 4, "exam-tasks": 3, summaries: 1 },
      complete: false,
      inScope: true,
    },
  ]);
  expect(found.outsideChapters).toBe(0);
  expect(found.gatePasses).toBe(false);
});

test("a withdrawn item, and one in a closed licence pool, are not in circulation", async () => {
  const id = await publish(programme("maths-2019"));
  const ids = await load("maths-2019", id, [
    recall("r1"),
    recall("r2"),
    { ...recall("r3"), pool: "non-commercial" },
  ]);
  await t.app.withdrawItem(reviewer, ids.get("r2")!, "Erreur signalée.");
  expect((await report(id)).chapters[0]!.counts["review-questions"]).toBe(1);

  await t.app.setNonCommercialPool(admin, { enabled: true, clearedByLawyer: true });
  expect((await report(id)).chapters[0]!.counts["review-questions"]).toBe(2);
});

test("an item tagged above the chapters is counted in none", async () => {
  const id = await publish(programme("maths-2019"));
  await load("maths-2019", id, [recall("r1", ["AN"]), recall("r2")]);
  const found = await report(id);
  expect(found.outsideChapters).toBe(1);
  expect(found.chapters.map((chapter) => chapter.counts["review-questions"])).toEqual([1, 0]);
});

test("an item tagged in two chapters counts in both", async () => {
  const id = await publish(programme("maths-2019"));
  await load("maths-2019", id, [recall("r1", ["AN.1.C1", "AN.2"])]);
  const found = await report(id);
  expect(found.chapters.map((chapter) => chapter.counts["review-questions"])).toEqual([1, 1]);
});

test("the gate passes once every chapter meets every target", async () => {
  // One chapter: 30 review questions, 4 chains, 3 exam-format tasks, 1 summary.
  const nodes = [
    {
      code: "AN",
      type: "theme",
      wording: "Analyse",
      children: [
        {
          code: "AN.1",
          type: "chapter",
          wording: "Suites",
          children: [{ code: "AN.1.C1", type: "notion", wording: "Limite d’une suite." }],
        },
      ],
    },
  ];
  const id = await publish(programme("maths-2019", { nodes }));
  const numbered = (count: number) => Array.from({ length: count }, (_, index) => index + 1);
  const drafts = [
    ...numbered(10).map((n) => recall(`r${n}`)),
    ...numbered(10).map((n) => qcm(`q${n}`)),
    ...numbered(9).map((n) => short(`s${n}`)),
    ...numbered(4).map((n) => chain(`c${n}`)),
    ...numbered(3).map((n) => examTask(`e${n}`)),
    summary("f1"),
  ];
  await load("maths-2019", id, drafts);

  const before = await report(id);
  expect(before.chapters[0]!.counts).toEqual({
    "review-questions": 29,
    chains: 4,
    "exam-tasks": 3,
    summaries: 1,
  });
  expect(before.chapters[0]!.complete).toBe(false);
  expect(before.gatePasses).toBe(false);

  await load("maths-2019", id, [short("s10")]);
  const after = await report(id);
  expect(after.chapters[0]!.missing).toEqual({
    "review-questions": 0,
    chains: 0,
    "exam-tasks": 0,
    summaries: 0,
  });
  expect(after.chapters[0]!.complete).toBe(true);
  expect(after.gatePasses).toBe(true);
});

test("a light subject needs 20 review questions and 1 summary per chapter", async () => {
  const id = await publish(programme("emc-2019", { subject: "emc" }));
  const found = await report(id);
  expect(found.depth).toBe("light");
  expect(found.targets).toEqual({
    "review-questions": 20,
    chains: 0,
    "exam-tasks": 0,
    summaries: 1,
  });
});

test("a top-level node with no chapter beneath it stands as a chapter", async () => {
  const id = await publish(
    programme("ses-2019", {
      subject: "ses-specialite",
      nodes: [
        {
          code: "EC",
          type: "theme",
          wording: "Science économique",
          children: [{ code: "EC.C1", type: "notion", wording: "La croissance." }],
        },
      ],
    }),
  );
  await load("ses-2019", id, [recall("r1", ["EC.C1"])]);
  const found = await report(id);
  expect(found.chapters).toMatchObject([
    { code: "EC", wording: "Science économique", counts: { "review-questions": 1 } },
  ]);
});

test("a programme with no chapter does not pass the gate", async () => {
  const loaded = await t.app.loadProgramme(admin, programme("maths-2019"));
  if (!loaded.ok) throw new Error("Load failed");
  // A draft programme carries no content: every count is 0.
  const found = await report(loaded.id);
  expect(found.chapters.every((chapter) => !chapter.complete)).toBe(true);
  expect(found.gatePasses).toBe(false);
});

test("beside real chapters, a top-level section without one is not a chapter", async () => {
  const nodes = [
    ...(programme("x").nodes as unknown[]),
    {
      code: "VL",
      type: "theme",
      wording: "Vocabulaire ensembliste et logique",
      children: [{ code: "VL.K1", type: "expected-skill", wording: "Raisonner par l’absurde." }],
    },
  ];
  const id = await publish(programme("maths-2019", { nodes }));
  await load("maths-2019", id, [recall("r1", ["VL.K1"])]);
  const found = await report(id);
  expect(found.chapters.map((chapter) => chapter.code)).toEqual(["AN.1", "AN.2"]);
  expect(found.outsideChapters).toBe(1);
});

/** Everything one chapter needs: 30 review questions, 4 chains, 3 tasks, 1 summary. */
const fullChapter = () => {
  const numbered = (count: number) => Array.from({ length: count }, (_, index) => index + 1);
  return [
    ...numbered(10).map((n) => recall(`r${n}`)),
    ...numbered(10).map((n) => qcm(`q${n}`)),
    ...numbered(10).map((n) => short(`s${n}`)),
    ...numbered(4).map((n) => chain(`c${n}`)),
    ...numbered(3).map((n) => examTask(`e${n}`)),
    summary("f1"),
  ];
};

const examSpec = (changes: Record<string, unknown> = {}) => ({
  sessionYear: 2027,
  subject: "maths-specialite",
  coefficient: 16,
  writtenExamDate: "2027-06-16",
  durationMinutes: 240,
  format: "Épreuve écrite",
  calculatorRule: "Selon le sujet",
  ...changes,
});

test("without an exam spec every chapter is in scope, and the report says the spec is missing", async () => {
  const id = await publish(programme("maths-2019"));
  await load("maths-2019", id, fullChapter());
  const found = await report(id);
  expect(found.examSpec).toBeNull();
  expect(found.chapters.map((chapter) => chapter.inScope)).toEqual([true, true]);
  // AN.1 is complete, AN.2 is empty and counts.
  expect(found.chapters.map((chapter) => chapter.complete)).toEqual([true, false]);
  expect(found.gatePasses).toBe(false);
});

test("the gate bears on the chapters the exam spec lists as examinable", async () => {
  const id = await publish(programme("maths-2019"));
  await load("maths-2019", id, fullChapter());
  const saved = await t.app.saveExamSpecs(admin, {
    specs: [examSpec({ examinable: { programme: "maths-2019", nodes: ["AN.1.C1"] } })],
  });
  expect(saved.ok).toBe(true);

  const found = await report(id);
  expect(found.examSpec).toEqual({ sessionYear: 2027 });
  // A descendant of AN.1 is examinable; nothing of AN.2 is.
  expect(found.chapters.map((chapter) => [chapter.code, chapter.inScope])).toEqual([
    ["AN.1", true],
    ["AN.2", false],
  ]);
  // The chapter out of scope stays listed, with its counts, and leaves the gate.
  expect(found.chapters[1]).toMatchObject({ complete: false, counts: { "review-questions": 0 } });
  expect(found.gatePasses).toBe(true);
});

test("a spec that lists an ancestor puts the chapters beneath it in scope", async () => {
  const id = await publish(programme("maths-2019"));
  await t.app.saveExamSpecs(admin, {
    specs: [examSpec({ examinable: { programme: "maths-2019", nodes: ["AN"] } })],
  });
  const found = await report(id);
  expect(found.chapters.map((chapter) => chapter.inScope)).toEqual([true, true]);
});

test("a spec that lists no node makes the whole programme examinable", async () => {
  const id = await publish(programme("maths-2019"));
  await t.app.saveExamSpecs(admin, { specs: [examSpec()] });
  const found = await report(id);
  expect(found.examSpec).toEqual({ sessionYear: 2027 });
  expect(found.chapters.map((chapter) => chapter.inScope)).toEqual([true, true]);
});

test("the spec of the next session is the one read", async () => {
  const id = await publish(programme("maths-2019"));
  await t.app.saveExamSpecs(admin, {
    specs: [
      // Past: ignored.
      examSpec({ sessionYear: 2026, writtenExamDate: "2026-06-16" }),
      examSpec({
        sessionYear: 2028,
        writtenExamDate: "2028-06-14",
        examinable: { programme: "maths-2019", nodes: ["AN.2"] },
      }),
    ],
  });
  const found = await report(id);
  expect(found.examSpec).toEqual({ sessionYear: 2028 });
  expect(found.chapters.map((chapter) => chapter.inScope)).toEqual([false, true]);
});

test("only a reviewer or an admin reads the report", async () => {
  const id = await publish(programme("maths-2019"));
  const student = await signIn(t, "lea@example.test");
  expect(await t.app.coverageReport(student, id)).toEqual({ ok: false, reason: "forbidden" });
  expect(await t.app.coverageReport(undefined, id)).toEqual({
    ok: false,
    reason: "not-signed-in",
  });
  expect(await t.app.coverageReport(admin, id)).toMatchObject({ ok: true });
  expect(await t.app.coverageReport(reviewer, "nope")).toEqual({
    ok: false,
    reason: "not-found",
  });
  expect(
    await t.app.coverageReport(reviewer, "00000000-0000-4000-8000-000000000000"),
  ).toEqual({ ok: false, reason: "not-found" });
});
