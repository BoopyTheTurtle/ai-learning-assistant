import { readFile } from "node:fs/promises";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { createTestApp, signIn, type TestApp } from "./harness.ts";

const ADMIN = "admin@example.test";
const REVIEWER = "prof@example.test";

let t: TestApp;
let admin: string;
let reviewer: string;

beforeEach(async () => {
  t = await createTestApp({ firstAdminEmail: ADMIN });
  admin = await signIn(t, ADMIN);
  reviewer = await signIn(t, REVIEWER);
  await t.app.setRole(admin, REVIEWER, "reviewer");
});
afterEach(async () => {
  await t.close();
});

/** A made-up spec: the figures are not official. */
const spec = (changes: Record<string, unknown> = {}) => ({
  sessionYear: 2027,
  subject: "maths-specialite",
  coefficient: 16,
  writtenExamDate: "2027-06-16",
  durationMinutes: 240,
  format: "Épreuve écrite",
  calculatorRule: "Selon le sujet",
  ...changes,
});

async function listed() {
  const result = await t.app.listExamSpecs(reviewer);
  if (!result.ok) throw new Error(`List refused: ${result.reason}`);
  return result.specs;
}

describe("saving exam specs", () => {
  test("an admin saves a spec and staff read it back", async () => {
    const saved = await t.app.saveExamSpecs(admin, {
      specs: [spec({ notes: "À confirmer." })],
    });

    expect(saved).toEqual({ ok: true, saved: 1 });
    expect(await listed()).toEqual([
      {
        sessionYear: 2027,
        subject: "maths-specialite",
        coefficient: 16,
        writtenExamDate: "2027-06-16",
        durationMinutes: 240,
        format: "Épreuve écrite",
        calculatorRule: "Selon le sujet",
        notes: "À confirmer.",
        examinable: null,
      },
    ]);
  });

  test("only an admin saves; only staff list", async () => {
    const student = await signIn(t, "lea@example.test");
    const document = { specs: [spec()] };

    expect(await t.app.saveExamSpecs(undefined, document)).toEqual({
      ok: false,
      reason: "not-signed-in",
    });
    expect(await t.app.saveExamSpecs("not-a-session", document)).toEqual({
      ok: false,
      reason: "not-signed-in",
    });
    expect(await t.app.saveExamSpecs(student, document)).toEqual({
      ok: false,
      reason: "forbidden",
    });
    expect(await t.app.saveExamSpecs(reviewer, document)).toEqual({
      ok: false,
      reason: "forbidden",
    });
    expect(await listed()).toEqual([]);

    expect(await t.app.listExamSpecs(undefined)).toEqual({ ok: false, reason: "not-signed-in" });
    expect(await t.app.listExamSpecs(student)).toEqual({ ok: false, reason: "forbidden" });
    expect(await t.app.listExamSpecs(admin)).toEqual({ ok: true, specs: [] });
  });

  test("notes may be left out, and the date may be unknown", async () => {
    const saved = await t.app.saveExamSpecs(admin, {
      specs: [spec({ writtenExamDate: null })],
    });

    expect(saved).toEqual({ ok: true, saved: 1 });
    expect(await listed()).toMatchObject([{ notes: "", writtenExamDate: null }]);
  });

  test("saving again for the same session and subject replaces the spec", async () => {
    await t.app.saveExamSpecs(admin, {
      specs: [spec(), spec({ sessionYear: 2028, writtenExamDate: "2028-06-14" })],
    });

    const saved = await t.app.saveExamSpecs(admin, {
      specs: [spec({ coefficient: 12.5, writtenExamDate: "2027-06-17", notes: "Corrigé." })],
    });

    expect(saved).toEqual({ ok: true, saved: 1 });
    expect(await listed()).toMatchObject([
      { sessionYear: 2027, coefficient: 12.5, writtenExamDate: "2027-06-17", notes: "Corrigé." },
      { sessionYear: 2028, coefficient: 16 },
    ]);
  });
});

describe("what a spec may hold", () => {
  test.each([0.5, 2, 12.25, 100])("a coefficient of %d is accepted", async (coefficient) => {
    expect(await t.app.saveExamSpecs(admin, { specs: [spec({ coefficient })] })).toEqual({
      ok: true,
      saved: 1,
    });
    expect(await listed()).toMatchObject([{ coefficient }]);
  });

  test.each([
    "physique-chimie-specialite",
    "maths-expertes",
    "philosophie",
    "histoire-geographie",
    "enseignement-scientifique",
    "emc",
    "lva",
    "lvb",
    "eps",
    "grand-oral",
  ])("the subject %s is known", async (subject) => {
    expect(await t.app.saveExamSpecs(admin, { specs: [spec({ subject })] })).toEqual({
      ok: true,
      saved: 1,
    });
  });

  test("what the list returns can be saved again as it is, null examinable included", async () => {
    await t.app.saveExamSpecs(admin, {
      specs: [spec(), spec({ subject: "philosophie", writtenExamDate: null, notes: "À venir." })],
    });
    const before = await listed();
    expect(before[0]!.examinable).toBeNull();

    expect(await t.app.saveExamSpecs(admin, { specs: before })).toEqual({ ok: true, saved: 2 });
    expect(await listed()).toEqual(before);
  });
});

describe("refusing a document that is not a set of exam specs", () => {
  test.each([
    ["nothing", null],
    ["a text", "specs"],
    ["a list", [spec()]],
    ["an object without specs", { spec: spec() }],
    ["specs that are not a list", { specs: spec() }],
    ["an empty list", { specs: [] }],
    ["a spec that is not an object", { specs: ["maths"] }],
  ])("%s is refused", async (_name, document) => {
    const saved = await t.app.saveExamSpecs(admin, document);

    expect(saved).toMatchObject({ ok: false, reason: "invalid-document" });
    expect(saved.ok === false && "problems" in saved && saved.problems).toHaveLength(1);
    expect(await listed()).toEqual([]);
  });
});

describe("refusing a spec with a bad field", () => {
  const long = (length: number) => "a".repeat(length);

  test.each<[string, unknown]>([
    ["sessionYear", undefined],
    ["sessionYear", "2027"],
    ["sessionYear", 2027.5],
    ["sessionYear", 2019],
    ["sessionYear", 2101],
    ["subject", undefined],
    ["subject", ""],
    ["subject", 12],
    ["subject", "Maths Spécialité"],
    ["subject", long(101)],
    // Well formed, but not a subject of the catalogue.
    ["subject", "astrologie"],
    ["subject", "maths"],
    ["coefficient", undefined],
    ["coefficient", "16"],
    ["coefficient", 0],
    // Under the smallest coefficient, 0.5.
    ["coefficient", 0.004],
    ["coefficient", 0.49],
    // More than two decimals.
    ["coefficient", 16.125],
    ["coefficient", -2],
    ["coefficient", 101],
    ["coefficient", null],
    ["writtenExamDate", undefined],
    ["writtenExamDate", 20270616],
    ["writtenExamDate", "16/06/2027"],
    ["writtenExamDate", "2027-06-16T08:00:00Z"],
    ["writtenExamDate", "2027-13-01"],
    // No 30 February.
    ["writtenExamDate", "2027-02-30"],
    // The exam of session 2027 is sat in 2027.
    ["writtenExamDate", "2026-06-16"],
    ["durationMinutes", undefined],
    ["durationMinutes", "240"],
    ["durationMinutes", 0],
    ["durationMinutes", 90.5],
    ["durationMinutes", 601],
    ["format", undefined],
    ["format", "   "],
    ["format", 4],
    ["format", long(501)],
    ["format", "Épreuve\u0000écrite"],
    ["calculatorRule", undefined],
    ["calculatorRule", ""],
    ["calculatorRule", long(501)],
    ["notes", 12],
    ["notes", long(2001)],
    ["notes", "À\u0000confirmer"],
    // A misspelt field must not pass for a missing one.
    ["coefficent", 16],
  ])("%s: %j", async (field, value) => {
    const saved = await t.app.saveExamSpecs(admin, { specs: [spec({ [field]: value })] });

    expect(saved).toMatchObject({ ok: false, reason: "invalid-document" });
    const problems = saved.ok === false && "problems" in saved ? saved.problems : [];
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain(`specs[0].${field}:`);
    expect(await listed()).toEqual([]);
  });
});

describe("all or nothing", () => {
  test("one bad spec keeps the good ones out too, and every problem is listed", async () => {
    const saved = await t.app.saveExamSpecs(admin, {
      specs: [
        spec(),
        spec({ subject: "physique-chimie-specialite", coefficient: 0, durationMinutes: 0 }),
      ],
    });

    expect(saved).toMatchObject({ ok: false, reason: "invalid-document" });
    const problems = saved.ok === false && "problems" in saved ? saved.problems : [];
    expect(problems).toHaveLength(2);
    expect(problems[0]).toContain("specs[1].coefficient:");
    expect(problems[1]).toContain("specs[1].durationMinutes:");
    expect(await listed()).toEqual([]);
  });

  test("the same session and subject twice in one document is refused", async () => {
    const saved = await t.app.saveExamSpecs(admin, {
      specs: [spec(), spec({ coefficient: 8 })],
    });

    expect(saved).toMatchObject({ ok: false, reason: "invalid-document" });
    const problems = saved.ok === false && "problems" in saved ? saved.problems : [];
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain("specs[1]:");
    expect(await listed()).toEqual([]);
  });
});

describe("examinable nodes", () => {
  const programme = (changes: Record<string, unknown> = {}) => ({
    key: "maths-2019",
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
      { code: "AN.1", type: "chapter", wording: "Suites" },
      { code: "AN.2", type: "chapter", wording: "Limites des fonctions" },
      { code: "PR.1", type: "chapter", wording: "Probabilités" },
    ],
    ...changes,
  });

  async function publish(document: Record<string, unknown>, signOff = true) {
    const loaded = await t.app.loadProgramme(admin, document);
    if (!loaded.ok) throw new Error(`Load failed: ${JSON.stringify(loaded)}`);
    if (!signOff) return;
    const signed = await t.app.signOffProgramme(reviewer, loaded.id);
    if (!signed.ok) throw new Error(`Sign-off failed: ${signed.reason}`);
  }

  test("a spec may name the nodes the exam bears on; saving it again without them clears the list", async () => {
    await publish(programme());

    const saved = await t.app.saveExamSpecs(admin, {
      specs: [spec({ examinable: { programme: "maths-2019", nodes: ["PR.1", "AN.1"] } })],
    });

    expect(saved).toEqual({ ok: true, saved: 1 });
    expect((await listed())[0]!.examinable).toEqual({
      programme: "maths-2019",
      nodes: ["AN.1", "PR.1"],
    });

    await t.app.saveExamSpecs(admin, { specs: [spec()] });
    expect((await listed())[0]!.examinable).toBeNull();
  });

  test.each<[string, unknown, string]>([
    ["not an object", ["AN.1"], "specs[0].examinable:"],
    ["without a programme", { nodes: ["AN.1"] }, "specs[0].examinable.programme:"],
    ["nodes that are not a list", { programme: "maths-2019", nodes: "AN.1" }, "specs[0].examinable.nodes:"],
    ["an empty list of nodes", { programme: "maths-2019", nodes: [] }, "specs[0].examinable.nodes:"],
    ["a node that is not a code", { programme: "maths-2019", nodes: ["AN 1"] }, "specs[0].examinable.nodes:"],
    ["the same node twice", { programme: "maths-2019", nodes: ["AN.1", "AN.1"] }, "specs[0].examinable.nodes:"],
    ["an unknown programme", { programme: "maths-1999", nodes: ["AN.1"] }, "specs[0].examinable.programme:"],
    ["a programme still in draft", { programme: "maths-brouillon", nodes: ["AN.1"] }, "specs[0].examinable.programme:"],
    ["a programme of another subject", { programme: "ses-2019", nodes: ["AN.1"] }, "specs[0].examinable.programme:"],
    ["a node the programme does not have", { programme: "maths-2019", nodes: ["AN.1", "AN.9"] }, "specs[0].examinable.nodes: AN.9"],
  ])("examinable with %s is refused", async (_name, examinable, problem) => {
    await publish(programme());
    await publish(programme({ key: "maths-brouillon", firstSchoolYear: 2030 }), false);
    await publish(programme({ key: "ses-2019", subject: "ses-specialite" }));
    await t.app.saveExamSpecs(admin, { specs: [spec({ coefficient: 7 })] });

    const saved = await t.app.saveExamSpecs(admin, { specs: [spec({ examinable })] });

    expect(saved).toMatchObject({ ok: false, reason: "invalid-document" });
    const problems = saved.ok === false && "problems" in saved ? saved.problems : [];
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain(problem);
    // The spec held before is untouched.
    expect(await listed()).toMatchObject([{ coefficient: 7, examinable: null }]);
  });
});

describe("the exam specs kept with the sources", () => {
  test("the session 2027 file passes validation and carries the maths spécialité", async () => {
    const document: unknown = JSON.parse(
      await readFile(new URL("../sources/exams/session-2027.json", import.meta.url), "utf8"),
    );

    expect(await t.app.saveExamSpecs(admin, document)).toEqual({ ok: true, saved: 1 });
    // As the file states them; see its notes for where they were checked.
    expect(await listed()).toMatchObject([
      {
        sessionYear: 2027,
        subject: "maths-specialite",
        coefficient: 16,
        writtenExamDate: "2027-06-16",
        durationMinutes: 240,
        examinable: null,
      },
    ]);
  });
});
