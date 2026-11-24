import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import type { ReviewItem } from "../src/server/app.ts";
import { normaliseForComparison, toCheckerSyntax } from "../src/server/item-checks.ts";
import { createTestApp, signIn, type TestApp } from "./harness.ts";

// The draft checks, where a first review found them wrong: verdicts that did
// not stand, windows before a verdict, false holds, and false flags.

const ADMIN = "admin@example.test";
const REVIEWER = "prof@example.test";
const KEY = "maths-2019";

let t: TestApp;
let admin: string;
let reviewer: string;
let programmeId: string;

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
          children: [{ code: "AN.1.C1", type: "notion", wording: "Limite d’une suite." }],
        },
        {
          code: "AN.2",
          type: "chapter",
          wording: "Fonction logarithme",
          children: [{ code: "AN.2.C1", type: "notion", wording: "Logarithme népérien." }],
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

async function itemByRef(ref: string, programme = programmeId): Promise<ReviewItem> {
  const result = await t.app.listItems(reviewer, { programmeId: programme });
  if (!result.ok) throw new Error(`List failed: ${result.reason}`);
  const found = result.items.find((entry) => entry.ref === ref);
  if (!found) throw new Error(`Item ${ref} is not listed`);
  return found;
}

const approve = (id: string, version = 1) =>
  t.app.reviewItem(reviewer, id, { action: "approve", version });

/** Waits until the app has asked the maths checker for that many checks. */
async function checksAsked(count: number) {
  for (let tries = 0; t.mathsChecker.calls.length < count; tries += 1) {
    if (tries > 400) throw new Error("The checks were never asked for");
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

describe("a verdict once given stands", () => {
  test("an outage on a new run leaves a held version held", async () => {
    await importBatch(maths("m1", "La limite vaut $3$.", "2"));
    const item = await itemByRef("m1");
    expect(item.checks.held).toBe(true);

    t.mathsChecker.script("2", "0", "unavailable");
    t.advance(60_000);
    await t.app.rerunItemChecks(reviewer, { itemId: item.id });
    const after = await itemByRef("m1");
    expect(after.checks.maths).toEqual({
      outcome: "failed",
      findings: [{ where: "answer", kind: "disagreement", expected: "2", stated: "3" }],
    });
    expect(after.checks.held).toBe(true);
    expect(after.checks.checkedAt).toEqual(new Date("2027-01-18T08:01:00Z"));
    expect(await approve(item.id)).toMatchObject({ ok: false, reason: "held-by-checks" });
  });

  test("a timeout on a new run does not release it either", async () => {
    await importBatch(maths("m1", "La limite vaut $3$.", "2"));
    const item = await itemByRef("m1");
    t.mathsChecker.script("3", "2", "timeout");
    await t.app.rerunItemChecks(reviewer, { itemId: item.id });
    expect((await itemByRef("m1")).checks.held).toBe(true);
  });

  test("after the first timeout a run asks the service nothing more", async () => {
    t.mathsChecker.script("2", "0", "timeout");
    await importBatch(maths("m1", "$2$", "2"), maths("m2", "$3$", "3"));
    expect(t.mathsChecker.calls).toEqual([{ student: "2", expected: "0" }]);
    expect((await itemByRef("m2")).checks.maths.outcome).toBe("not-checked");
  });
});

describe("between the import and the checks", () => {
  test("a version whose checks have not finished is pending and cannot be approved", async () => {
    const release = t.mathsChecker.hold();
    const importing = t.app.importItems(admin, {
      programme: KEY,
      items: [maths("m1", "La limite vaut $3$.", "2")],
    });
    await checksAsked(1);

    const item = await itemByRef("m1");
    expect(item.checks.maths).toEqual({ outcome: "pending", findings: [] });
    expect(item.checks.checkedAt).toBeNull();
    expect(await approve(item.id)).toEqual({ ok: false, reason: "checks-pending" });

    release();
    expect((await importing).ok).toBe(true);
    expect((await itemByRef("m1")).checks.maths.outcome).toBe("failed");
  });

  test("a failed verdict that lands on a version already approved withdraws the item", async () => {
    t.mathsChecker.script("3", "2", "unavailable");
    await importBatch(maths("m1", "La limite vaut $3$.", "2"));
    const item = await itemByRef("m1");
    expect(await approve(item.id)).toMatchObject({ ok: true });

    t.mathsChecker.script("3", "2", "different");
    await t.app.rerunItemChecks(reviewer, { itemId: item.id });
    const after = await itemByRef("m1");
    expect(after.checks.held).toBe(true);
    expect(after.withdrawn).toMatchObject({
      by: null,
      reason:
        "Vérification automatique : la réponse de maths ne correspond pas à l’expression attendue.",
    });
  });
});

describe("an edit goes through the same gate as an approval", () => {
  test("an edit is refused while the maths checker gives no verdict", async () => {
    await importBatch(maths("m1", "La limite vaut $2$.", "2"));
    const item = await itemByRef("m1");
    t.mathsChecker.script("2", "0", "unavailable");
    const edited = await t.app.reviewItem(reviewer, item.id, {
      action: "edit",
      version: 1,
      body: { ...item.latest.body, prompt: "Calcule la limite, autrement dit." },
    });
    expect(edited).toEqual({ ok: false, reason: "checks-unavailable" });
    const history = await t.app.itemHistory(reviewer, item.id);
    expect(history.ok && history.versions.length).toBe(1);
  });

  test("an edit that makes the item another's duplicate needs the reviewer's confirmation", async () => {
    await importBatch(recall("r1", "Première question ?"), recall("r2", "Seconde question ?"));
    const second = await itemByRef("r2");
    const edit = (confirmDuplicate?: boolean) =>
      t.app.reviewItem(reviewer, second.id, {
        action: "edit",
        version: 1,
        body: { prompt: "première QUESTION", answer: "Une réponse." },
        ...(confirmDuplicate ? { confirmDuplicate } : {}),
      });
    expect(await edit()).toEqual({ ok: false, reason: "duplicate-unconfirmed" });
    expect(await edit(true)).toEqual({ ok: true, version: 2, status: "approved" });
    expect((await itemByRef("r2")).checks.duplicates).toMatchObject([
      { ref: "r1", kind: "duplicate" },
    ]);
  });
});

describe("no false hold", () => {
  test("a stated answer whose value the checker could not read is not a disagreement", async () => {
    t.mathsChecker.script("\\lim u_n", "5", "unparseable");
    await importBatch(maths("m1", "On a $n = 3$ et on calcule $\\lim u_n$.", "5"));
    expect((await itemByRef("m1")).checks.maths).toEqual({
      outcome: "not-checked",
      findings: [{ where: "answer", kind: "not-comparable", expected: "5" }],
    });
  });

  test("the last value written, when read and different, is a disagreement", async () => {
    t.mathsChecker.script("\\lim u_n", "5", "unparseable");
    await importBatch(maths("m1", "Donc $\\lim u_n = 3$.", "5"));
    expect((await itemByRef("m1")).checks.maths).toEqual({
      outcome: "failed",
      findings: [{ where: "answer", kind: "disagreement", expected: "5", stated: "3" }],
    });
  });

  test("more LaTeX is rewritten in the checker's syntax", () => {
    expect(toCheckerSyntax("\\ln 3")).toBe("ln(3)");
    expect(toCheckerSyntax("\\ln(3)")).toBe("ln(3)");
    expect(toCheckerSyntax("\\sqrt 2")).toBe("sqrt(2)");
    expect(toCheckerSyntax("\\sqrt2")).toBe("sqrt(2)");
    expect(toCheckerSyntax("\\frac12")).toBe("((1)/(2))");
    expect(toCheckerSyntax("\\boxed{7}")).toBe("(7)");
    expect(toCheckerSyntax("\\dfrac{7}{3}")).toBe("((7)/(3))");
    expect(toCheckerSyntax("\\left\\{ 2 \\right\\}")).toBe("2");
    expect(toCheckerSyntax("\\left( \\ln x \\right)")).toBe("( ln(x) )");
  });

  test("a formula between \\( and \\) is read like one between dollars", async () => {
    await importBatch(maths("m1", "On trouve \\(x = \\ln 3\\).", "ln(3)"));
    expect((await itemByRef("m1")).checks.maths.outcome).toBe("passed");
  });

  test("signs, infinities, and brackets tell two texts apart", () => {
    expect(normaliseForComparison("-2")).not.toBe(normaliseForComparison("2"));
    expect(normaliseForComparison("−2")).toBe(normaliseForComparison("-2"));
    expect(normaliseForComparison("+∞")).not.toBe(normaliseForComparison("−∞"));
    expect(normaliseForComparison("[0;1]")).not.toBe(normaliseForComparison("]0;1["));
    expect(normaliseForComparison("x < 2")).not.toBe(normaliseForComparison("x > 2"));
    expect(normaliseForComparison("x ≤ 2")).not.toBe(normaliseForComparison("x ≥ 2"));
    // A hyphen between two words is punctuation, not a sign.
    expect(normaliseForComparison("Qu’est-ce ?")).toBe("qu est ce");
  });

  test.each([
    [["-2", "2", "4"], 1],
    [["+∞", "−∞", "0"], 0],
    [["[0;1]", "]0;1[", "[0;1["], 0],
  ])("the choices %j are all different: the QCM is not held", async (choices, correct) => {
    await importBatch(qcm("q1", choices, correct));
    const item = await itemByRef("q1");
    expect(item.checks.maths.findings).toEqual([]);
    expect(item.checks.held).toBe(false);
  });
});

describe("duplicates, more precisely", () => {
  test("two drills that differ by their formula are not near-duplicates", async () => {
    // 13 words in common out of 15 distinct: above 0.8, but the formulas differ.
    const drill = (formula: string) =>
      `Calcule la limite de la suite de terme général ${formula} quand n tend vers l’infini.`;
    await importBatch(
      recall("r1", drill("$\\frac{2n+1}{n}$")),
      recall("r2", drill("$\\frac{3n+1}{n}$")),
    );
    expect((await itemByRef("r1")).checks.duplicates).toEqual([]);
  });

  test("a recall question, a short answer, and a QCM that ask the same thing are duplicates", async () => {
    await importBatch(
      recall("r1", "Que vaut la limite de la suite ?"),
      {
        ...recall("s1", ""),
        type: "short-answer",
        body: {
          prompt: "Que vaut la limite de la suite ?",
          answer: "Zéro.",
          accept: { kind: "text", answers: ["zéro"] },
        },
      },
      {
        ...recall("q1", ""),
        type: "qcm",
        body: { prompt: "que vaut la limite de la suite", choices: ["0", "1"], correct: 0 },
      },
    );
    expect((await itemByRef("r1")).checks.duplicates.map((other) => other.ref)).toEqual([
      "q1",
      "s1",
    ]);
  });

  test("a withdrawn item is shown as such and demands no confirmation", async () => {
    await importBatch(recall("r1", "Question identique ?"));
    const first = await itemByRef("r1");
    await approve(first.id);
    await t.app.withdrawItem(reviewer, first.id, "Erreur signalée.");
    await importBatch(recall("r2", "Question identique ?"));
    const second = await itemByRef("r2");
    expect(second.checks.duplicates).toEqual([
      { itemId: first.id, ref: "r1", kind: "duplicate", similarity: 1, withdrawn: true },
    ]);
    expect(await approve(second.id)).toMatchObject({ ok: true });
  });
});

describe("terms, against the official programme", () => {
  const OFFICIAL = "maths-specialite-terminale-2019";
  async function official(...items: Record<string, unknown>[]) {
    const document = JSON.parse(
      readFileSync(`sources/bo/${OFFICIAL}/programme.json`, "utf8"),
    ) as Record<string, unknown>;
    const id = await publish(document);
    const result = await t.app.importItems(admin, { programme: OFFICIAL, items });
    if (!result.ok) throw new Error(`Import failed: ${JSON.stringify(result)}`);
    const list = await t.app.listItems(reviewer, { programmeId: id });
    if (!list.ok) throw new Error(list.reason);
    return new Map(list.items.map((item) => [item.ref, item.checks.terms]));
  }

  test("reasoning by recurrence, a transversal skill, is at home in every chapter", async () => {
    const terms = await official(
      recall("r1", "Raisonne par récurrence pour dénombrer les parties.", { nodes: ["AG.1.C3"] }),
    );
    expect(terms.get("r1")).toEqual([]);
  });

  test("combinations are at home in the chapter on the binomial law", async () => {
    const terms = await official(
      recall("r1", "Combien de combinaisons donnent exactement deux succès ?", {
        nodes: ["PR.1.C4"],
      }),
    );
    expect(terms.get("r1")).toEqual([]);
  });

  test("a hospital is not L'Hôpital's rule", async () => {
    const terms = await official(
      recall("r1", "Dans un hôpital, 3 % des patients sont testés. Quelle loi suit le nombre de tests ?", {
        nodes: ["PR.1.C4"],
      }),
      recall("r2", "Peut-on utiliser la règle de L’Hôpital ici ?", { nodes: ["AN.2.C1"] }),
    );
    expect(terms.get("r1")).toEqual([]);
    expect(terms.get("r2")).toEqual([{ term: "règle de L'Hôpital", chapter: null }]);
  });

  test("a term of another chapter is still flagged there", async () => {
    const terms = await official(
      recall("r1", "Exprime la limite avec un logarithme.", { nodes: ["AN.1.C4"] }),
    );
    expect(terms.get("r1")).toMatchObject([{ term: "logarithme", chapter: { code: "AN.5" } }]);
  });

  test("the list is for maths programmes: another subject's items are not read", async () => {
    const id = await publish(programme({ key: "ses-2019", subject: "ses-specialite" }));
    await t.app.importItems(admin, {
      programme: "ses-2019",
      items: [recall("r1", "Exprime la croissance avec un logarithme.")],
    });
    expect((await itemByRef("r1", id)).checks.terms).toEqual([]);
  });
});
