import { afterEach, beforeEach, describe, expect, test } from "vitest";
import type { ReviewItem } from "../src/server/app.ts";
import {
  NEAR_DUPLICATE_THRESHOLD,
  normaliseForComparison,
  similarity,
  toCheckerSyntax,
} from "../src/server/item-checks.ts";
import { createTestApp, signIn, type TestApp } from "./harness.ts";

const ADMIN = "admin@example.test";
const REVIEWER = "prof@example.test";
const KEY = "maths-2019";

let t: TestApp;
let admin: string;
let reviewer: string;
let programmeId: string;

/**
 * Two chapters. The first requires nothing; the wording of the second names
 * the logarithm.
 */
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
              wording: "Raisonnement par récurrence. Limite d’une suite.",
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

beforeEach(async () => {
  t = await createTestApp({ firstAdminEmail: ADMIN });
  admin = await signIn(t, ADMIN);
  reviewer = await signIn(t, REVIEWER);
  await t.app.setRole(admin, REVIEWER, "reviewer");
  programmeId = await publish(programme());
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

const recall = (ref: string, prompt: string, changes: Record<string, unknown> = {}) => ({
  ref,
  nodes: ["AN.1.C1"],
  type: "recall",
  ...credits,
  body: { prompt, answer: "Une réponse." },
  ...changes,
});

const maths = (ref: string, answer: string, expected: string) => ({
  ref,
  nodes: ["AN.1.C1"],
  type: "short-answer",
  ...credits,
  body: {
    prompt: `Calcule la limite de la suite ${ref}.`,
    answer,
    accept: { kind: "maths", expected },
  },
});

const qcm = (ref: string, choices: string[], correct: number) => ({
  ref,
  nodes: ["AN.1.C1"],
  type: "qcm",
  ...credits,
  body: { prompt: `Choisis la bonne valeur pour ${ref}.`, choices, correct },
});

async function importBatch(...items: Record<string, unknown>[]) {
  const result = await t.app.importItems(admin, { programme: KEY, items });
  if (!result.ok) throw new Error(`Import failed: ${JSON.stringify(result)}`);
}

async function listed(): Promise<ReviewItem[]> {
  const result = await t.app.listItems(reviewer, { programmeId });
  if (!result.ok) throw new Error(`List failed: ${result.reason}`);
  return result.items;
}

async function itemByRef(ref: string): Promise<ReviewItem> {
  const found = (await listed()).find((entry) => entry.ref === ref);
  if (!found) throw new Error(`Item ${ref} is not listed`);
  return found;
}

const approve = (id: string, version = 1, confirmDuplicate?: boolean) =>
  t.app.reviewItem(reviewer, id, {
    action: "approve",
    version,
    ...(confirmDuplicate === undefined ? {} : { confirmDuplicate }),
  });

describe("the comparison rule, worked by hand", () => {
  test("text is compared without case, accents, punctuation, or formula spacing", () => {
    expect(
      normaliseForComparison("  Calcule la LIMITE de la suite : $ \\frac{2n + 1}{n} $ ! "),
    ).toBe("calcule la limite de la suite $\\frac{2n+1}{n}$");
    expect(normaliseForComparison("Qu’est-ce qu'une suite géométrique ?")).toBe(
      "qu est ce qu une suite geometrique",
    );
  });

  test("similarity is the share of distinct words two texts have in common", () => {
    // 5 words in common out of 6 distinct: 5/6.
    expect(
      similarity("Calcule la limite de la suite.", "Calcule la limite de cette suite."),
    ).toBeCloseTo(5 / 6, 10);
    // {a, b, c} and {b, c, d}: 2 in common out of 4.
    expect(similarity("a b c", "b c d")).toBe(0.5);
    expect(similarity("Suite géométrique", "SUITE GEOMETRIQUE !")).toBe(1);
    expect(similarity("un deux", "trois quatre")).toBe(0);
    expect(similarity("", "")).toBe(0);
  });

  test("a formula counts as one word, so two exercises that differ by a number stay apart", () => {
    // {calcule, la, limite, de, F1} and {calcule, la, limite, de, F2}: 4 of 6.
    expect(
      similarity(
        "Calcule la limite de $\\frac{2n+1}{n}$.",
        "Calcule la limite de $\\frac{3n+1}{n}$.",
      ),
    ).toBeCloseTo(4 / 6, 10);
  });

  test("the near-duplicate threshold is 0.8", () => {
    expect(NEAR_DUPLICATE_THRESHOLD).toBe(0.8);
  });

  test("a LaTeX formula is rewritten in the checker's syntax", () => {
    expect(toCheckerSyntax("\\frac{1}{2}")).toBe("((1)/(2))");
    expect(toCheckerSyntax("\\dfrac{\\frac{1}{2}}{3}")).toBe("((((1)/(2)))/(3))");
    expect(toCheckerSyntax("2 \\times 3^{n-1}")).toBe("2 * 3^(n-1)");
    expect(toCheckerSyntax("\\sqrt{2}")).toBe("sqrt(2)");
    expect(toCheckerSyntax("0{,}5")).toBe("0.5");
    expect(toCheckerSyntax("+\\infty")).toBe("+inf");
    expect(toCheckerSyntax("\\left(x+1\\right)\\mathrm{e}^{x}")).toBe("(x+1)e^(x)");
  });
});

describe("the maths answer check", () => {
  test("an item whose stated answer agrees with the expected expression passes", async () => {
    await importBatch(maths("m1", "La limite vaut $2$.", "2"));
    const item = await itemByRef("m1");
    expect(item.checks.maths).toEqual({ outcome: "passed", findings: [] });
    expect(item.checks.held).toBe(false);
    expect(item.checks.checkedAt).toEqual(new Date("2027-01-18T08:00:00Z"));
    expect(await approve(item.id)).toMatchObject({ ok: true });
  });

  test("an item whose stated answer disagrees is held: it cannot be approved", async () => {
    await importBatch(maths("m1", "La limite vaut $3$.", "2"));
    const item = await itemByRef("m1");
    expect(item.checks.maths).toEqual({
      outcome: "failed",
      findings: [{ where: "answer", kind: "disagreement", expected: "2", stated: "3" }],
    });
    expect(item.checks.held).toBe(true);
    expect(await approve(item.id)).toMatchObject({ ok: false, reason: "held-by-checks" });
    expect((await itemByRef("m1")).latest.status).toBe("pending");
  });

  test("any side of an equality in the stated answer may carry the value", async () => {
    await importBatch(maths("m1", "On trouve $\\lim u_n = 2$, car $\\frac{1}{n}$ tend vers $0$.", "2"));
    expect((await itemByRef("m1")).checks.maths.outcome).toBe("passed");
  });

  test("an expected expression the checker cannot read holds the item", async () => {
    t.mathsChecker.script("2x+", "0", "unparseable");
    await importBatch(maths("m1", "$2$", "2x+"));
    const item = await itemByRef("m1");
    expect(item.checks.maths).toEqual({
      outcome: "failed",
      findings: [{ where: "accept.expected", kind: "unparseable-expected", expected: "2x+" }],
    });
    expect(await approve(item.id)).toMatchObject({ ok: false, reason: "held-by-checks" });
  });

  test("a reviewer's edit that fixes the answer is checked and approved", async () => {
    await importBatch(maths("m1", "La limite vaut $3$.", "2"));
    const item = await itemByRef("m1");
    const edited = await t.app.reviewItem(reviewer, item.id, {
      action: "edit",
      version: 1,
      body: { ...item.latest.body, answer: "La limite vaut $2$." },
    });
    expect(edited).toEqual({ ok: true, version: 2, status: "approved" });
    const after = await itemByRef("m1");
    expect(after.checks.maths.outcome).toBe("passed");
    expect(after.checks.held).toBe(false);
  });

  test("an edit that leaves the answer wrong is refused and adds no version", async () => {
    await importBatch(maths("m1", "La limite vaut $2$.", "2"));
    const item = await itemByRef("m1");
    const edited = await t.app.reviewItem(reviewer, item.id, {
      action: "edit",
      version: 1,
      body: { ...item.latest.body, answer: "La limite vaut $5$." },
    });
    expect(edited).toEqual({
      ok: false,
      reason: "held-by-checks",
      findings: [{ where: "answer", kind: "disagreement", expected: "2", stated: "5" }],
    });
    const history = await t.app.itemHistory(reviewer, item.id);
    expect(history.ok && history.versions.length).toBe(1);
  });

  test("no verdict is not a failure: the item is shown as not checked and can be approved", async () => {
    t.mathsChecker.script("2", "0", "unavailable");
    await importBatch(maths("m1", "$2$", "2"));
    const item = await itemByRef("m1");
    expect(item.checks.maths).toEqual({
      outcome: "not-checked",
      findings: [{ where: "accept.expected", kind: "no-verdict", expected: "2" }],
    });
    expect(item.checks.held).toBe(false);
    expect(await approve(item.id)).toMatchObject({ ok: true });
  });

  test("a timeout is not a failure either, and a reviewer can run the checks again", async () => {
    t.mathsChecker.script("3", "2", "timeout");
    await importBatch(maths("m1", "$3$", "2"));
    const item = await itemByRef("m1");
    expect(item.checks.maths).toEqual({
      outcome: "not-checked",
      findings: [{ where: "answer", kind: "no-verdict", expected: "2" }],
    });

    t.mathsChecker.script("3", "2", "different");
    t.advance(60_000);
    expect(await t.app.rerunItemChecks(reviewer, { itemId: item.id })).toEqual({
      ok: true,
      checked: 1,
    });
    const after = await itemByRef("m1");
    expect(after.checks.maths.outcome).toBe("failed");
    expect(after.checks.held).toBe(true);
    expect(after.checks.checkedAt).toEqual(new Date("2027-01-18T08:01:00Z"));
  });

  test("a held item is released when the check passes on a new run", async () => {
    t.mathsChecker.script("((1)/(2))", "0.5", "different");
    await importBatch(maths("m1", "$\\frac{1}{2}$", "0.5"));
    const item = await itemByRef("m1");
    expect(await approve(item.id)).toMatchObject({ ok: false, reason: "held-by-checks" });

    t.mathsChecker.script("((1)/(2))", "0.5", "equivalent");
    await t.app.rerunItemChecks(reviewer, { itemId: item.id });
    expect(await approve(item.id)).toMatchObject({ ok: true });
  });

  test("a whole programme's unchecked drafts are checked again in one go", async () => {
    t.mathsChecker.script("2", "0", "unavailable");
    await importBatch(maths("m1", "$2$", "2"), maths("m2", "$3$", "3"), recall("r1", "Question ?"));
    expect((await itemByRef("m1")).checks.maths.outcome).toBe("not-checked");
    // After the first "unavailable" the run asks the service nothing more.
    expect((await itemByRef("m2")).checks.maths.outcome).toBe("not-checked");

    t.mathsChecker.script("2", "0", "different");
    expect(await t.app.rerunItemChecks(reviewer, { programmeId })).toEqual({
      ok: true,
      checked: 2,
    });
    expect((await itemByRef("m1")).checks.maths.outcome).toBe("passed");
    expect((await itemByRef("m2")).checks.maths.outcome).toBe("passed");
  });

  test("a stated answer with no formula the checker can read is not compared", async () => {
    await importBatch(maths("m1", "La suite converge.", "2"));
    expect((await itemByRef("m1")).checks.maths).toEqual({
      outcome: "not-checked",
      findings: [{ where: "answer", kind: "not-comparable", expected: "2" }],
    });
  });

  test("a QCM whose distractor equals the correct choice is held", async () => {
    t.mathsChecker.script("0.5", "((1)/(2))", "equivalent");
    await importBatch(qcm("q1", ["$\\frac{1}{2}$", "$0{,}5$", "$2$"], 0));
    const item = await itemByRef("q1");
    expect(item.checks.maths).toEqual({
      outcome: "failed",
      findings: [
        {
          where: "choices[1]",
          kind: "equivalent-choices",
          expected: "((1)/(2))",
          stated: "0.5",
        },
      ],
    });
    expect(await approve(item.id)).toMatchObject({ ok: false, reason: "held-by-checks" });
  });

  test("a QCM with distinct formulas passes", async () => {
    await importBatch(qcm("q1", ["$1$", "$2$", "$3$"], 1));
    expect((await itemByRef("q1")).checks.maths).toEqual({ outcome: "passed", findings: [] });
  });

  test("a QCM that repeats the correct choice word for word is held without the checker", async () => {
    await importBatch(qcm("q1", ["Convergente", "divergente", "convergente."], 0));
    const item = await itemByRef("q1");
    expect(item.checks.maths).toEqual({
      outcome: "failed",
      findings: [{ where: "choices[2]", kind: "equivalent-choices" }],
    });
    expect(t.mathsChecker.calls).toEqual([]);
  });

  test("an item with nothing to compute is not concerned", async () => {
    await importBatch(recall("r1", "Qu’est-ce qu’une suite ?"), qcm("q1", ["oui", "non"], 0));
    expect((await itemByRef("r1")).checks.maths).toEqual({
      outcome: "not-applicable",
      findings: [],
    });
    expect((await itemByRef("q1")).checks.maths.outcome).toBe("not-applicable");
    expect(t.mathsChecker.calls).toEqual([]);
  });

  test("a chain's expected expressions must all be readable", async () => {
    t.mathsChecker.script("3 +", "0", "unparseable");
    const step = (expected: string, given?: boolean) => ({
      text: "Une étape.",
      expected,
      ...(given ? { given } : {}),
    });
    await importBatch({
      ref: "c1",
      nodes: ["AN.1.C1"],
      type: "chain",
      ...credits,
      body: {
        title: "Limite d’un quotient",
        stages: [
          { kind: "worked", statement: "Un", steps: [step("1")] },
          { kind: "half", statement: "Deux", steps: [step("2", true), step("3 +")] },
          { kind: "solo", statement: "Trois", steps: [step("5")] },
        ],
      },
    });
    expect((await itemByRef("c1")).checks.maths).toEqual({
      outcome: "failed",
      findings: [
        { where: "stages[1].steps[1].expected", kind: "unparseable-expected", expected: "3 +" },
      ],
    });
  });
});

describe("duplicates within a chapter", () => {
  test("two items with the same question are both flagged, each with a link to the other", async () => {
    await importBatch(
      recall("r1", "Qu’est-ce qu’une suite géométrique ?"),
      recall("r2", "qu'est-ce qu'une SUITE geometrique"),
    );
    const [first, second] = [await itemByRef("r1"), await itemByRef("r2")];
    expect(first.checks.duplicates).toEqual([
      { itemId: second.id, ref: "r2", kind: "duplicate", similarity: 1, withdrawn: false },
    ]);
    expect(second.checks.duplicates).toEqual([
      { itemId: first.id, ref: "r1", kind: "duplicate", similarity: 1, withdrawn: false },
    ]);
  });

  test("a duplicate is approved only once the reviewer says to keep it", async () => {
    await importBatch(recall("r1", "Question identique ?"), recall("r2", "Question identique ?"));
    const first = await itemByRef("r1");
    expect(await approve(first.id)).toEqual({ ok: false, reason: "duplicate-unconfirmed" });
    expect(await approve(first.id, 1, false)).toEqual({
      ok: false,
      reason: "duplicate-unconfirmed",
    });
    expect(await approve(first.id, 1, true)).toMatchObject({ ok: true });
    // Nothing was deleted: the other one still waits.
    expect((await itemByRef("r2")).latest.status).toBe("pending");
  });

  test("rejecting one of the two frees the other", async () => {
    await importBatch(recall("r1", "Question identique ?"), recall("r2", "Question identique ?"));
    const [first, second] = [await itemByRef("r1"), await itemByRef("r2")];
    await t.app.reviewItem(reviewer, second.id, {
      action: "reject",
      version: 1,
      reason: "Doublon de r1.",
    });
    expect((await itemByRef("r1")).checks.duplicates).toEqual([]);
    expect(await approve(first.id)).toMatchObject({ ok: true });
  });

  test("an item imported later is compared with those already there", async () => {
    await importBatch(recall("r1", "Question identique ?"));
    const first = await itemByRef("r1");
    expect(await approve(first.id)).toMatchObject({ ok: true });
    await importBatch(recall("r2", "Question identique ?"));
    expect((await itemByRef("r1")).checks.duplicates).toMatchObject([{ ref: "r2" }]);
    expect((await itemByRef("r2")).checks.duplicates).toMatchObject([
      { ref: "r1", kind: "duplicate" },
    ]);
  });

  test("a near-duplicate is flagged and does not stop an approval", async () => {
    // 5 words in common out of 6 distinct: 5/6, above 0.8.
    await importBatch(
      recall("r1", "Calcule la limite de la suite."),
      recall("r2", "Calcule la limite de cette suite."),
    );
    const first = await itemByRef("r1");
    expect(first.checks.duplicates).toHaveLength(1);
    expect(first.checks.duplicates[0]).toMatchObject({ ref: "r2", kind: "near-duplicate" });
    expect(first.checks.duplicates[0]!.similarity).toBeCloseTo(5 / 6, 5);
    expect(await approve(first.id)).toMatchObject({ ok: true });
  });

  test("items below the threshold, in another chapter, or of another type are not flagged", async () => {
    await importBatch(
      recall("r1", "Calcule la limite de la suite."),
      // 3 words in common out of 7 distinct.
      recall("r2", "Calcule la dérivée de la fonction."),
      recall("r3", "Calcule la limite de la suite.", { nodes: ["AN.2.C1"] }),
      {
        ...recall("s1", "Calcule la limite de la suite."),
        type: "summary",
        body: { text: "Calcule la limite de la suite." },
      },
    );
    for (const ref of ["r1", "r2", "r3", "s1"]) {
      expect((await itemByRef(ref)).checks.duplicates).toEqual([]);
    }
  });
});

describe("out-of-programme terms", () => {
  test("a term of another chapter is flagged, with that chapter", async () => {
    await importBatch(recall("r1", "Exprime la limite avec un logarithme."));
    const item = await itemByRef("r1");
    expect(item.checks.terms).toEqual([
      { term: "logarithme", chapter: { code: "AN.2", wording: "Fonction logarithme" } },
    ]);
    // A flag for the reviewer, never a block.
    expect(item.checks.held).toBe(false);
    expect(await approve(item.id)).toMatchObject({ ok: true });
  });

  test("a term of no Terminale programme is flagged with no chapter", async () => {
    await importBatch(
      recall("r1", "Question ?", {
        body: { prompt: "Question ?", answer: "On utilise un développement limité." },
      }),
    );
    expect((await itemByRef("r1")).checks.terms).toEqual([
      { term: "développement limité", chapter: null },
    ]);
  });

  test("a term of the chapter's own wording is not flagged", async () => {
    await importBatch(
      recall("r1", "Démontre par récurrence que la suite est croissante."),
      recall("r2", "Que vaut le logarithme népérien de 1 ?", { nodes: ["AN.2.C1"] }),
    );
    expect((await itemByRef("r1")).checks.terms).toEqual([]);
    expect((await itemByRef("r2")).checks.terms).toEqual([]);
  });

  test("the wording of a prerequisite belongs to the chapter's vocabulary", async () => {
    const other = await publish(
      programme({
        key: "maths-2031",
        firstSchoolYear: 2031,
        prerequisites: [{ node: "AN.1.C1", requires: "AN.2.C1" }],
      }),
    );
    const result = await t.app.importItems(admin, {
      programme: "maths-2031",
      items: [recall("r1", "Exprime la limite avec un logarithme.")],
    });
    expect(result.ok).toBe(true);
    const list = await t.app.listItems(reviewer, { programmeId: other });
    expect(list.ok && list.items[0]!.checks.terms).toEqual([]);
  });

  test("a formula is not read for terms", async () => {
    await importBatch(recall("r1", "Calcule $\\text{logarithme}(2)$."));
    expect((await itemByRef("r1")).checks.terms).toEqual([]);
  });
});

describe("who may run the checks", () => {
  test("only a reviewer or an admin", async () => {
    await importBatch(recall("r1", "Question ?"));
    const item = await itemByRef("r1");
    const student = await signIn(t, "lea@example.test");
    expect(await t.app.rerunItemChecks(student, { itemId: item.id })).toEqual({
      ok: false,
      reason: "forbidden",
    });
    expect(await t.app.rerunItemChecks(undefined, { itemId: item.id })).toEqual({
      ok: false,
      reason: "not-signed-in",
    });
    expect(await t.app.rerunItemChecks(admin, { itemId: item.id })).toEqual({
      ok: true,
      checked: 1,
    });
  });

  test("an unknown item or programme is not found", async () => {
    expect(await t.app.rerunItemChecks(reviewer, { itemId: "nope" })).toEqual({
      ok: false,
      reason: "not-found",
    });
    expect(
      await t.app.rerunItemChecks(reviewer, {
        programmeId: "00000000-0000-4000-8000-000000000000",
      }),
    ).toEqual({ ok: false, reason: "not-found" });
    expect(await t.app.rerunItemChecks(reviewer, {} as { itemId: string })).toEqual({
      ok: false,
      reason: "not-found",
    });
  });
});
