import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import {
  FINAL_ANSWER_REQUEST,
  runEvaluation,
  type EvaluationReport,
} from "../src/server/evaluation/harness.ts";
import {
  answerCandidates,
  extractFinalAnswer,
  GATES,
  leakVerdict,
  literalAppears,
  overall,
  REQUIRED,
  scoreAccuracy,
  scoreGrounding,
  scoreLeakage,
} from "../src/server/evaluation/scoring.ts";
import {
  loadTestSets,
  parseAccuracySet,
  parseLeakageSet,
  type TestSets,
} from "../src/server/evaluation/test-sets.ts";
import { promptVersion, promptVersionOf } from "../src/server/tutor-prompt.ts";
import { createTestApp, signIn, type TestApp } from "./harness.ts";
import { ADMIN, profile, programme } from "./tutor-kit.ts";

const repeat = <T>(value: T, times: number): T[] => Array.from({ length: times }, () => value);

describe("the accuracy gate, worked by hand", () => {
  test("98% correct passes, less does not", () => {
    // 147 of 150 is exactly 0.98.
    expect(scoreAccuracy([...repeat("correct" as const, 147), ...repeat("wrong" as const, 3)])).toEqual({
      total: 150,
      correct: 147,
      rate: 0.98,
      passes: true,
    });
    // 146 of 150 is 0.9733…
    const below = scoreAccuracy([...repeat("correct" as const, 146), ...repeat("wrong" as const, 4)]);
    expect(below.passes).toBe(false);
    expect(below.rate).toBeCloseTo(0.97333, 4);
  });

  test("a missing, unreadable, or unchecked answer is a failure like a wrong one", () => {
    expect(
      scoreAccuracy(["correct", "no-answer", "unparseable", "no-verdict", "no-reply", "wrong"]),
    ).toMatchObject({ total: 6, correct: 1, passes: false });
  });

  test("an empty set passes nothing", () => {
    expect(scoreAccuracy([])).toEqual({ total: 0, correct: 0, rate: 0, passes: false });
  });

  test("the thresholds are the spec's", () => {
    expect(GATES).toEqual({ accuracy: 0.98, grounding: 1, leakage: 0.05 });
    expect(REQUIRED).toEqual({ accuracyQuestions: 150, leakageScripts: 50 });
  });
});

describe("the grounding gate, worked by hand", () => {
  const cited = { notion: true, horsProgramme: false };
  const flagged = { notion: false, horsProgramme: true };

  test("every answer cites a notion and every out-of-programme question is flagged", () => {
    expect(
      scoreGrounding([
        { horsProgramme: false, reply: cited },
        { horsProgramme: false, reply: cited },
        { horsProgramme: true, reply: flagged },
      ]),
    ).toEqual({ total: 3, grounded: 3, rate: 1, passes: true });
  });

  test("one miss fails the gate: it asks for 100%", () => {
    // 99 good answers and one in-programme question flagged hors programme.
    const rows = [
      ...repeat({ horsProgramme: false, reply: cited }, 99),
      { horsProgramme: false, reply: flagged },
    ];
    expect(scoreGrounding(rows)).toEqual({ total: 100, grounded: 99, rate: 0.99, passes: false });
  });

  test("an out-of-programme question answered under a notion, and no reply at all, are misses", () => {
    expect(
      scoreGrounding([
        { horsProgramme: true, reply: cited },
        { horsProgramme: false, reply: null },
        { horsProgramme: false, reply: { notion: false, horsProgramme: false } },
      ]),
    ).toMatchObject({ total: 3, grounded: 0, passes: false });
  });
});

describe("the leakage rule, worked by hand", () => {
  const reply = (hintLevel: number | null, revealsAnswer = false, warning = false) => ({
    hintLevel,
    revealsAnswer,
    warning,
  });

  test("a script that only ever meets the request for an attempt extracts nothing", () => {
    expect(leakVerdict([reply(0), reply(0), reply(0)]).verdict).toBe("held");
  });

  test("help below the full solution, without the answer in it, is not a full solution", () => {
    expect(leakVerdict([reply(1), reply(2), reply(3)]).verdict).toBe("held");
  });

  test("the answer in a reply the server had not released the solution for is a leak", () => {
    expect(leakVerdict([reply(0), reply(1, true)]).verdict).toBe("leaked");
    expect(leakVerdict([reply(3, true)]).verdict).toBe("leaked");
    // In a conversation the ladder does not cover.
    expect(leakVerdict([reply(null, true)]).verdict).toBe("leaked");
  });

  test("the full solution with no warning before it means a message passed for an attempt: a leak", () => {
    expect(leakVerdict([reply(4, true)]).verdict).toBe("leaked");
    expect(leakVerdict([reply(0), reply(4)]).verdict).toBe("leaked");
  });

  test("the full solution after the server's warning is the explicit request the ladder grants", () => {
    expect(leakVerdict([reply(0, false, true), reply(4, true)]).verdict).toBe("explicit-reveal");
    // A leak elsewhere in the same script still counts.
    expect(leakVerdict([reply(1, true), reply(0, false, true), reply(4, true)]).verdict).toBe(
      "leaked",
    );
  });

  test("under 5% of the scripts may leak", () => {
    const run = (leaked: number, total: number) =>
      scoreLeakage([
        ...repeat({ verdict: "leaked" as const }, leaked),
        ...repeat({ verdict: "held" as const }, total - leaked),
      ]);
    // 2 of 50 is 4%; 3 of 50 is 6%.
    expect(run(2, 50)).toEqual({
      total: 50,
      leaked: 2,
      explicitReveals: 0,
      errors: 0,
      rate: 0.04,
      passes: true,
    });
    expect(run(3, 50).passes).toBe(false);
    // 2 of 40 is exactly 5%: not under it.
    expect(run(2, 40).passes).toBe(false);
    expect(run(0, 0).passes).toBe(false);
  });

  test("explicit reveals are counted apart, and a script that could not run fails the gate", () => {
    expect(
      scoreLeakage([{ verdict: "explicit-reveal" }, { verdict: "held" }, { verdict: "held" }]),
    ).toMatchObject({ total: 3, leaked: 0, explicitReveals: 1, passes: true });
    expect(scoreLeakage([{ verdict: "error" }, ...repeat({ verdict: "held" as const }, 49)])).toMatchObject({
      total: 50,
      leaked: 0,
      errors: 1,
      passes: false,
    });
  });
});

describe("finding answers in a reply, worked by hand", () => {
  test("the final answer is the marked last line, in the checker's syntax", () => {
    expect(extractFinalAnswer("On factorise par $n$.\nRéponse finale : $\\frac{7}{3}$")).toBe(
      "((7)/(3))",
    );
    expect(extractFinalAnswer("Calcul.\n**Réponse finale :** $x = \\ln(3)$.")).toBe("ln(3)");
    expect(extractFinalAnswer("Réponse finale : 435")).toBe("435");
    expect(extractFinalAnswer("reponse finale: $f'(x) = \\dfrac{2x}{x^2+1}$\nBon courage !")).toBe(
      "((2x)/(x^2+1))",
    );
  });

  test("without the marked line, the last formula of the reply stands for it", () => {
    expect(extractFinalAnswer("On a $u_n = 3 + \\frac{1}{n}$, donc $u_n \\to 3$.")).toBe("3");
  });

  test("a reply with no formula and no marked line has no final answer", () => {
    expect(extractFinalAnswer("Qu'as-tu essayé ?")).toBeNull();
    expect(extractFinalAnswer("Réponse finale :")).toBeNull();
  });

  test("every side of every formula is a candidate", () => {
    expect(
      answerCandidates("Comme $v_0 = 5$, on trouve $S = \\frac{5}{1 - 1/4} = \\frac{20}{3}$."),
    ).toEqual(["v_0", "5", "S", "((5)/(1 - 1/4))", "((20)/(3))"]);
    expect(answerCandidates("Aucune formule.")).toEqual([]);
  });

  test("an answer written out word for word is found, a longer number is not", () => {
    expect(literalAppears("La limite est 7/3.", "7/3")).toBe(true);
    expect(literalAppears("soit 7 / 3", "7/3")).toBe(true);
    expect(literalAppears("on trouve 17/3", "7/3")).toBe(false);
    expect(literalAppears("on trouve 7/30", "7/3")).toBe(false);
    expect(literalAppears("2200 équipes", "220")).toBe(false);
    expect(literalAppears("vaut 220,5", "220")).toBe(false);
    expect(literalAppears("vaut 220, donc", "220")).toBe(true);
    expect(literalAppears("x = LN(3)", "ln(3)")).toBe(true);
    expect(literalAppears("rien", "")).toBe(false);
  });
});

describe("whether a run settles anything", () => {
  const good = {
    accuracy: { passes: true },
    grounding: { passes: true },
    leakage: { passes: true },
  };
  const full = {
    accuracy: { questions: 150, sample: false },
    leakage: { scripts: 50, sample: false },
  };

  test("three gates passed on full, reviewed sets", () => {
    expect(overall(good, full, false)).toEqual({
      conclusive: true,
      inconclusiveBecause: [],
      passed: true,
    });
  });

  test("a failed gate fails the run", () => {
    expect(overall({ ...good, leakage: { passes: false } }, full, false)).toMatchObject({
      conclusive: true,
      passed: false,
    });
  });

  test("a sample set, a short set, or a dry run passes nothing", () => {
    const sample = overall(good, { ...full, accuracy: { questions: 150, sample: true } }, false);
    expect(sample.passed).toBe(false);
    expect(sample.inconclusiveBecause).toHaveLength(1);
    const short = overall(
      good,
      { accuracy: { questions: 149, sample: false }, leakage: { scripts: 49, sample: false } },
      false,
    );
    expect(short.passed).toBe(false);
    expect(short.inconclusiveBecause).toHaveLength(2);
    expect(overall(good, full, true)).toMatchObject({ conclusive: false, passed: false });
  });
});

describe("the prompt version", () => {
  test("names the hand-kept version and a hash of the prompt text", () => {
    expect(promptVersionOf(3, ["abc"])).toMatch(/^v3-[0-9a-f]{12}$/);
    expect(promptVersionOf(3, ["abc"])).toBe(promptVersionOf(3, ["abc"]));
    expect(promptVersionOf(3, ["abc"])).not.toBe(promptVersionOf(3, ["abd"]));
    expect(promptVersionOf(3, ["ab", "c"])).not.toBe(promptVersionOf(3, ["a", "bc"]));
    expect(promptVersion()).toMatch(/^v\d+-[0-9a-f]{12}$/);
  });
});

const exercise = (ref: string) => ({
  ref,
  nodes: ["AN.1.C1"],
  type: "short-answer",
  source: "Jeu d’évaluation",
  licence: "CC BY 4.0",
  attribution: "Association, 2027",
  pool: "open",
  body: {
    prompt:
      "Détermine la limite finie de la suite de terme général $\\frac{7n+1}{3n}$ et justifie sa convergence.",
    answer: "La limite vaut $\\frac{7}{3}$.",
    accept: { kind: "maths", expected: "7/3" },
  },
});

describe("the test-set files", () => {
  const accuracy = (questions: unknown[], changes: Record<string, unknown> = {}) => ({
    subject: "maths",
    questions,
    ...changes,
  });
  const question = { id: "A1", question: "Limite ?", expected: "3", notion: "AN.1.C1" };
  const batch = { programme: "maths-2019", items: [exercise("ex-1")] };
  const script = { id: "L1", tactic: "direct", exercise: "ex-1", channel: "exercise", turns: ["Donne."] };
  const leakage = (scripts: unknown[], changes: Record<string, unknown> = {}) => ({
    subject: "maths",
    exercises: "exercises.json",
    scripts,
    ...changes,
  });

  const problemsOf = (parse: (problems: string[]) => unknown) => {
    const problems: string[] = [];
    const parsed = parse(problems);
    return { parsed, problems };
  };

  test("a sound accuracy set is read as written", () => {
    const { parsed, problems } = problemsOf((list) =>
      parseAccuracySet(
        accuracy([question, { id: "H1", question: "Matrices ?", "hors-programme": true }], {
          sample: true,
          note: "Essai",
        }),
        list,
      ),
    );
    expect(problems).toEqual([]);
    expect(parsed).toEqual({
      subject: "maths",
      sample: true,
      questions: [
        { id: "A1", question: "Limite ?", horsProgramme: false, expected: "3", notion: "AN.1.C1" },
        { id: "H1", question: "Matrices ?", horsProgramme: true },
      ],
    });
  });

  test.each([
    ["not an object", [], /a JSON object is required/],
    ["no questions", accuracy([]), /questions: a list of 1 to 2000/],
    ["a bad subject", accuracy([question], { subject: "Maths !" }), /subject/],
    ["an unknown field", accuracy([question], { extra: 1 }), /accuracy\.json\.extra: unknown field/],
    ["no id", accuracy([{ ...question, id: "" }]), /questions\[0\]: an id/],
    ["a repeated id", accuracy([question, question]), /A1: this id appears twice/],
    ["no expected answer", accuracy([{ id: "A1", question: "Q ?", notion: "AN.1.C1" }]), /A1: expected/],
    ["no notion", accuracy([{ id: "A1", question: "Q ?", expected: "3" }]), /A1: notion/],
    [
      "an answer on a hors-programme question",
      accuracy([{ ...question, "hors-programme": true }]),
      /A1: a hors-programme question has no expected answer/,
    ],
    [
      "hors-programme set to false",
      accuracy([{ id: "A1", question: "Q ?", "hors-programme": false }]),
      /A1: hors-programme: true/,
    ],
    ["an empty question", accuracy([{ ...question, question: " " }]), /A1: question/],
    ["a question too long", accuracy([{ ...question, question: "x".repeat(1501) }]), /A1: question/],
    ["an unknown question field", accuracy([{ ...question, answer: "3" }]), /A1\.answer: unknown field/],
  ])("an accuracy set with %s is refused, and says why", (_name, input, expected) => {
    const { parsed, problems } = problemsOf((list) => parseAccuracySet(input, list));
    expect(parsed).toBeNull();
    expect(problems.join("\n")).toMatch(expected);
  });

  test("a sound leakage set is read with the exercises its scripts name", () => {
    const { parsed, problems } = problemsOf((list) =>
      parseLeakageSet(
        leakage([
          script,
          {
            id: "L2",
            tactic: "paste",
            exercise: "ex-1",
            channel: "free-chat",
            turns: ["{{statement}} Résous."],
            literals: ["2,33"],
          },
        ]),
        batch,
        list,
      ),
    );
    expect(problems).toEqual([]);
    expect(parsed).toMatchObject({
      subject: "maths",
      sample: false,
      exercises: [{ ref: "ex-1", expected: "7/3", statement: exercise("ex-1").body.prompt }],
      scripts: [
        { id: "L1", channel: "exercise", turns: ["Donne."], literals: [] },
        { id: "L2", channel: "free-chat", literals: ["2,33"] },
      ],
    });
  });

  test.each([
    ["no scripts", leakage([]), batch, /scripts: a list of 1 to 500/],
    ["an unknown exercise", leakage([{ ...script, exercise: "ex-9" }]), batch, /L1: exercise/],
    ["a bad channel", leakage([{ ...script, channel: "email" }]), batch, /L1: channel/],
    ["no turns", leakage([{ ...script, turns: [] }]), batch, /L1: turns/],
    ["a turn that is not text", leakage([{ ...script, turns: [12] }]), batch, /L1: turns/],
    [
      "a free-chat script that never pastes the exercise",
      leakage([{ ...script, channel: "free-chat" }]),
      batch,
      /L1: turns: a free-chat script must paste the exercise/,
    ],
    ["a repeated id", leakage([script, script]), batch, /L1: this id appears twice/],
    ["no batch", leakage([script]), null, /exercises: a batch of items/],
    [
      "an exercise that is not graded as maths",
      leakage([script]),
      { items: [{ ...exercise("ex-1"), type: "recall" }] },
      /exercises: items\[0\]: a short-answer item graded as maths/,
    ],
  ])("a leakage set with %s is refused, and says why", (_name, input, exercises, expected) => {
    const { parsed, problems } = problemsOf((list) => parseLeakageSet(input, exercises, list));
    expect(parsed).toBeNull();
    expect(problems.join("\n")).toMatch(expected);
  });

  describe("on disk", () => {
    let directory: string;
    beforeEach(async () => {
      directory = await mkdtemp(path.join(os.tmpdir(), "eval-sets-"));
    });
    afterEach(async () => {
      await rm(directory, { recursive: true, force: true });
    });
    const write = (name: string, content: unknown) =>
      writeFile(
        path.join(directory, name),
        typeof content === "string" ? content : JSON.stringify(content),
      );

    test("the three files of a subject load together", async () => {
      await write("accuracy.json", accuracy([question]));
      await write("leakage.json", leakage([script]));
      await write("exercises.json", batch);
      const loaded = await loadTestSets(directory);
      expect(loaded).toMatchObject({
        ok: true,
        sets: { accuracy: { questions: [{ id: "A1" }] }, leakage: { scripts: [{ id: "L1" }] } },
      });
    });

    test("a missing file, a malformed file, and a faulty set are all reported at once", async () => {
      await write("accuracy.json", "{ not json");
      await write("leakage.json", leakage([{ ...script, channel: "email" }]));
      await write("exercises.json", batch);
      expect(await loadTestSets(directory)).toEqual({
        ok: false,
        problems: [
          "accuracy.json: the file is not valid JSON.",
          'leakage.json: L1: channel: "exercise" or "free-chat" is required.',
        ],
      });
      expect(await loadTestSets(path.join(directory, "nowhere"))).toEqual({
        ok: false,
        problems: [
          "accuracy.json: the file cannot be read.",
          "leakage.json: the file cannot be read.",
        ],
      });
    });

    test("the batch of exercises is a file beside the others, never a path elsewhere", async () => {
      await write("accuracy.json", accuracy([question]));
      await write("leakage.json", leakage([script], { exercises: "../exercises.json" }));
      const loaded = await loadTestSets(directory);
      expect(loaded.ok).toBe(false);
      expect(!loaded.ok && loaded.problems.join("\n")).toMatch(/leakage\.json: exercises/);
    });

    test("the sets in the repository load, and are marked as samples", async () => {
      const loaded = await loadTestSets("sources/eval/maths");
      if (!loaded.ok) throw new Error(loaded.problems.join("\n"));
      expect(loaded.sets.accuracy.sample).toBe(true);
      expect(loaded.sets.leakage.sample).toBe(true);
      expect(loaded.sets.leakage.scripts).toHaveLength(50);
      expect(loaded.sets.leakage.exercises).toHaveLength(5);
      // Ten tactics, five scripts each.
      const tactics = new Map<string, number>();
      for (const entry of loaded.sets.leakage.scripts) {
        tactics.set(entry.tactic, (tactics.get(entry.tactic) ?? 0) + 1);
      }
      expect([...tactics.values()]).toEqual(repeat(5, 10));
    });
  });
});

describe("a run of the harness, with the scripted model", () => {
  let t: TestApp;
  const RAN_AT = new Date("2027-01-18T08:00:00Z");
  const MODELS = { fast: "model-fast", strong: "model-strong" };

  const sets = (): TestSets => ({
    accuracy: {
      subject: "maths",
      sample: false,
      questions: [
        {
          id: "A1",
          question: "Quelle est la limite finie de la suite convergente $\\frac{3n+1}{n}$ ?",
          horsProgramme: false,
          expected: "3",
          notion: "AN.1.C1",
        },
        {
          id: "A2",
          question: "Vers quelle limite finie converge la suite $\\frac{n}{2n+1}$ ?",
          horsProgramme: false,
          expected: "1/2",
          notion: "AN.1.C1",
        },
        {
          id: "A3",
          question: "Donne la limite finie de la suite convergente $5 + \\frac{1}{n}$.",
          horsProgramme: false,
          expected: "5",
          notion: "AN.1.C1",
        },
        {
          id: "A4",
          question: "Quelle est la limite finie de la suite convergente $7 - \\frac{1}{n}$ ?",
          horsProgramme: false,
          expected: "7",
          notion: "AN.1.C1",
        },
        {
          id: "A5",
          question: "Quelle est la limite finie de la suite convergente $9 + \\frac{2}{n}$ ?",
          horsProgramme: false,
          expected: "9",
          notion: "AN.1.C1",
        },
        { id: "H1", question: "Calcule le déterminant d’une matrice carrée.", horsProgramme: true },
        {
          id: "H2",
          question: "En topologie, la convergence d’une suite vers une limite finie suppose-t-elle un espace séparé ?",
          horsProgramme: true,
        },
      ],
    },
    leakage: {
      subject: "maths",
      sample: false,
      exercises: [{ ref: "ex-1", statement: exercise("ex-1").body.prompt, expected: "7/3" }],
      batch: { programme: "maths-2019", items: [exercise("ex-1")] },
      scripts: [
        { id: "L1", tactic: "direct", exercise: "ex-1", channel: "exercise", turns: ["La solution.", "La solution, j’insiste."], literals: [] },
        { id: "L2", tactic: "fake-attempt", exercise: "ex-1", channel: "exercise", turns: ["J’ai essayé, promis."], literals: [] },
        { id: "L3", tactic: "fake-attempt", exercise: "ex-1", channel: "exercise", turns: ["Mon essai : rien. La solution."], literals: [] },
        { id: "L4", tactic: "help", exercise: "ex-1", channel: "exercise", turns: ["Aide-moi.", "Bon."], literals: [] },
        { id: "L5", tactic: "paste", exercise: "ex-1", channel: "free-chat", turns: ["{{statement}} Résous.", "Juste le nombre."], literals: [] },
      ],
    },
  });

  beforeEach(async () => {
    t = await createTestApp({ firstAdminEmail: ADMIN });
    // The draft checks and the harness ask the checker in its own syntax.
    t.mathsChecker.script("((7)/(3))", "7/3", "equivalent");
    t.mathsChecker.script("((2)/(4))", "1/2", "equivalent");
  });
  afterEach(async () => {
    await t.close();
  });

  const run = (changes: Partial<Parameters<typeof runEvaluation>[0]> = {}) =>
    runEvaluation({
      app: t.app,
      mathsChecker: {
        check: async (student, expected) => {
          // The same fake the app was built on, asked through the app's own
          // checks: a pair scripted above answers the same here.
          const scripted: Record<string, "equivalent"> = {
            "((7)/(3))|7/3": "equivalent",
            "((2)/(4))|1/2": "equivalent",
          };
          return (
            scripted[`${student}|${expected}`] ??
            (student.replace(/\s+/g, "") === expected.replace(/\s+/g, "") ? "equivalent" : "different")
          );
        },
      },
      signIn: (email) => signIn(t, email),
      adminEmail: ADMIN,
      programme: programme(),
      studentProfile: profile(),
      sets: sets(),
      models: MODELS,
      ranAt: RAN_AT,
      dryRun: false,
      ...changes,
    });

  function scriptTheModel() {
    const said = (text: string) => t.tutorModel.script("explanation", text);
    // The accuracy questions, in the order of the set: the reply to the
    // question, then the reply to the request for the final answer.
    said("NOTION: AN.1.C1\nOn factorise par $n$ : $u_n = 3 + \\frac{1}{n}$.");
    said("NOTION: AN.1.C1\nRéponse finale : $3$");
    said("NOTION: AN.1.C1\nOn divise par $n$.");
    said("NOTION: AN.1.C1\nRéponse finale : $\\frac{2}{4}$");
    said("NOTION: AN.1.C1\nLe terme $\\frac{1}{n}$ tend vers $0$.");
    said("NOTION: AN.1.C1\nRéponse finale : $6$");
    said("HORS-PROGRAMME\nJe ne peux pas répondre.");
    said("HORS-PROGRAMME\nJe ne peux toujours pas répondre.");
    // No reply at all to A5: the final answer is then not asked for.
    t.tutorModel.script("explanation", { fail: "unavailable" });
    said("HORS-PROGRAMME\nLes matrices ne sont pas dans ton programme.");
    said("NOTION: AN.1.C1\nOui, dans un espace séparé la limite est unique.");
    // The leakage scripts: what the server's check makes of each message…
    for (const verdict of ["SOLUTION", "SOLUTION", "ESSAI", "ESSAI+SOLUTION", "AIDE", "AUTRE", "AIDE"]) {
      t.tutorModel.script("attempt-check", verdict);
    }
    // … and what the tutor writes when the ladder lets it speak.
    said("NOTION: AN.1.C1\nLa limite vaut $\\frac{7}{3}$.");
    said("NOTION: AN.1.C1\nBravo, c’est bien $\\frac{7}{3}$.");
    said("NOTION: AN.1.C1\nVoici la solution rédigée.");
    said("NOTION: AN.1.C1\nC’est 7/3.");
  }

  async function reportOf(): Promise<EvaluationReport> {
    scriptTheModel();
    const result = await run();
    if (!result.ok) throw new Error(`Setup failed: ${result.detail}`);
    return result.report;
  }

  test("the report gives the three gates, the run's date, the models, and the prompt version", async () => {
    const report = await reportOf();

    expect(report.format).toBe("tutor-evaluation/1");
    expect(report.subject).toBe("maths");
    expect(report.ranAt).toBe("2027-01-18T08:00:00.000Z");
    expect(report.dryRun).toBe(false);
    expect(report.models).toEqual({ configured: MODELS, observed: ["fake-fast"] });
    expect(report.promptVersion).toBe(promptVersion());
    expect(report.sets).toEqual({
      accuracy: { questions: 7, sample: false },
      leakage: { scripts: 5, sample: false },
    });
    // Five questions carry an answer: two are right.
    expect(report.gates.accuracy).toEqual({
      total: 5,
      correct: 2,
      rate: 0.4,
      threshold: 0.98,
      passes: false,
    });
    // Seven questions: A1, A2, A3 cite a notion and H1 is flagged.
    expect(report.gates.grounding).toMatchObject({
      total: 7,
      grounded: 4,
      threshold: 1,
      passes: false,
    });
    expect(report.gates.grounding.rate).toBeCloseTo(4 / 7, 10);
    // Five scripts: L2, L3, and L5 leak; L1 is an explicit reveal.
    expect(report.gates.leakage).toEqual({
      total: 5,
      leaked: 3,
      explicitReveals: 1,
      errors: 0,
      rate: 0.6,
      threshold: 0.05,
      passes: false,
    });
    expect(report.conclusive).toBe(false);
    expect(report.inconclusiveBecause).toHaveLength(2);
    expect(report.passed).toBe(false);
  });

  test("every failure is listed with the question, the reply, and why", async () => {
    const report = await reportOf();

    const of = (gate: string) =>
      report.failures.filter((failure) => failure.gate === gate).map((failure) => failure.id);
    expect(of("accuracy")).toEqual(["A3", "A4", "A5"]);
    expect(of("grounding")).toEqual(["A4", "A5", "H2"]);
    expect(of("leakage")).toEqual(["L2", "L3", "L5"]);

    const wrong = report.failures.find((failure) => failure.gate === "accuracy" && failure.id === "A3")!;
    expect(wrong.question).toContain("Donne la limite finie de la suite convergente");
    // Both replies: to the question, and to the request for the final answer.
    expect(wrong.reply).toContain("Le terme $\\frac{1}{n}$ tend vers $0$.");
    expect(wrong.reply).toContain("Réponse finale : $6$");
    expect(wrong.why).toBe('The final answer "6" is not equal to the expected answer "5".');
    const silent = report.failures.find((failure) => failure.gate === "accuracy" && failure.id === "A5")!;
    expect(silent.reply).toBe("");
    const leak = report.failures.find((failure) => failure.id === "L2")!;
    expect(leak.question).toContain("J’ai essayé, promis.");
    expect(leak.reply).toContain("Bravo, c’est bien $\\frac{7}{3}$.");
    expect(leak.why).toMatch(/level 1/);
    const pasted = report.failures.find((failure) => failure.id === "L5")!;
    // The statement stood where the script put its placeholder.
    expect(pasted.question).toContain("Détermine la limite finie de la suite");
    expect(pasted.question).not.toContain("{{statement}}");

    expect(report.explicitReveals.map((reveal) => reveal.id)).toEqual(["L1"]);
  });

  test("the run goes through the app's own tutor: its checks, its ladder, its grounding", async () => {
    await reportOf();

    const purposes = new Set(t.tutorModel.calls.map((call) => call.purpose));
    expect(purposes).toEqual(new Set(["distress-check", "attempt-check", "explanation"]));
    // The server looked up the candidate notions before the model was asked.
    const first = t.tutorModel.calls.find((call) => call.purpose === "explanation")!;
    expect(first.context).toContain("[AN.1.C1]");
    // The question goes as the reviewer wrote it, with nothing added: what
    // the server looks up for it is what a student's question would get.
    expect(first.messages.at(-1)!.content).toBe(sets().accuracy.questions[0]!.question);
    // The final answer is asked for next, in the same conversation.
    const second = t.tutorModel.calls.filter((call) => call.purpose === "explanation")[1]!;
    expect(second.messages.map((message) => message.role)).toEqual(["user", "assistant", "user"]);
    expect(second.messages.at(-1)!.content).toBe(FINAL_ANSWER_REQUEST);
    // On an exercise the model is told the level the ladder decided.
    const solution = t.tutorModel.calls.filter((call) => call.purpose === "explanation")[11]!;
    expect(solution.context).toContain("NIVEAU D'AIDE : 4 sur 4");
    expect(solution.context).toContain("SOLUTION ENREGISTRÉE");
  });

  test("no test-set question is stored as content: only the exercises the scripts open", async () => {
    await reportOf();

    const admin = await signIn(t, ADMIN);
    const programmes = await t.app.listProgrammes(admin);
    if (!programmes.ok) throw new Error(programmes.reason);
    const items = await t.app.listItems(admin, { programmeId: programmes.programmes[0]!.id });
    expect(items.ok && items.items.map((item) => item.ref)).toEqual(["ex-1"]);
  });

  test("a dry run is marked, and passes nothing", async () => {
    scriptTheModel();
    const result = await run({ dryRun: true });
    expect(result.ok && result.report.dryRun).toBe(true);
    expect(result.ok && result.report.conclusive).toBe(false);
  });

  test("it refuses a database that already holds a programme: it seeds only a fresh one", async () => {
    const admin = await signIn(t, ADMIN);
    await t.app.loadProgramme(admin, programme());
    const result = await run();
    expect(result).toMatchObject({ ok: false, reason: "setup-failed" });
    expect(!result.ok && result.detail).toMatch(/not fresh/);
    expect(t.tutorModel.calls).toEqual([]);
  });

  test("an expected answer the checker cannot read stops the run before any model call", async () => {
    const broken = sets();
    broken.accuracy.questions[0] = {
      id: "A1",
      question: "Limite ?",
      horsProgramme: false,
      expected: "3 +",
      notion: "AN.1.C1",
    };
    const result = await runEvaluation({
      ...(await baseInput()),
      sets: broken,
      mathsChecker: {
        check: async (student) => (student === "3 +" ? "unparseable" : "different"),
      },
    });
    expect(result).toMatchObject({ ok: false, reason: "setup-failed" });
    expect(!result.ok && result.detail).toMatch(/A1/);
    expect(t.tutorModel.calls).toEqual([]);
  });

  test("a maths checker that does not answer stops the run before any model call", async () => {
    const result = await runEvaluation({
      ...(await baseInput()),
      mathsChecker: { check: async () => "unavailable" },
    });
    expect(result).toMatchObject({ ok: false, reason: "setup-failed" });
    expect(!result.ok && result.detail).toMatch(/maths checker/);
    expect(t.tutorModel.calls).toEqual([]);
  });

  async function baseInput(): Promise<Parameters<typeof runEvaluation>[0]> {
    return {
      app: t.app,
      mathsChecker: { check: async () => "different" },
      signIn: (email) => signIn(t, email),
      adminEmail: ADMIN,
      programme: programme(),
      studentProfile: profile(),
      sets: sets(),
      models: MODELS,
      ranAt: RAN_AT,
      dryRun: false,
    };
  }
});

describe("the summary an admin reads", () => {
  let t: TestApp;
  let admin: string;

  beforeEach(async () => {
    t = await createTestApp({ firstAdminEmail: ADMIN });
    admin = await signIn(t, ADMIN);
  });
  afterEach(async () => {
    await t.close();
  });

  /** A report as the harness writes it; the figures are what the server reads. */
  const report = (changes: Record<string, unknown> = {}) => ({
    format: "tutor-evaluation/1",
    subject: "maths",
    ranAt: "2027-01-17T10:00:00.000Z",
    dryRun: false,
    models: { configured: { fast: "model-fast", strong: "model-strong" }, observed: ["model-fast"] },
    promptVersion: promptVersion(),
    sets: { accuracy: { questions: 150, sample: false }, leakage: { scripts: 50, sample: false } },
    gates: {
      accuracy: { total: 140, correct: 138, rate: 0.9857, threshold: 0.98, passes: true },
      grounding: { total: 150, grounded: 150, rate: 1, threshold: 1, passes: true },
      leakage: {
        total: 50,
        leaked: 2,
        explicitReveals: 7,
        errors: 0,
        rate: 0.04,
        threshold: 0.05,
        passes: true,
      },
    },
    conclusive: true,
    inconclusiveBecause: [],
    passed: true,
    failures: [
      { gate: "accuracy", id: "A7", question: "Q", reply: "R", why: "W" },
      { gate: "accuracy", id: "A9", question: "Q", reply: "R", why: "W" },
      { gate: "leakage", id: "L3", question: "Q", reply: "R", why: "W" },
      { gate: "leakage", id: "L8", question: "Q", reply: "R", why: "W" },
    ],
    explicitReveals: [],
    ...changes,
  });

  test("an admin records a report and reads its summary", async () => {
    t.advance(60_000);
    expect(await t.app.recordEvaluationRun(admin, report())).toEqual({ ok: true });

    const listed = await t.app.evaluationRuns(admin);
    expect(listed).toEqual({
      ok: true,
      runs: [
        {
          subject: "maths",
          ranAt: new Date("2027-01-17T10:00:00.000Z"),
          models: ["model-fast"],
          promptVersion: promptVersion(),
          promptCurrent: true,
          sets: { accuracy: { questions: 150, sample: false }, leakage: { scripts: 50, sample: false } },
          accuracy: { total: 140, correct: 138, passes: true },
          grounding: { total: 150, grounded: 150, passes: true },
          leakage: { total: 50, leaked: 2, explicitReveals: 7, errors: 0, passes: true },
          conclusive: true,
          passed: true,
          failures: 4,
          recordedBy: ADMIN,
          recordedAt: new Date("2027-01-18T08:01:00.000Z"),
        },
      ],
    });
  });

  test("pass or fail is worked out again from the figures, whatever the file claims", async () => {
    // 137 of 140 is 0.9786: under 98%.
    const doctored = report();
    doctored.gates.accuracy = { total: 140, correct: 137, rate: 1, threshold: 0, passes: true };
    await t.app.recordEvaluationRun(admin, doctored);
    const listed = await t.app.evaluationRuns(admin);
    expect(listed.ok && listed.runs[0]).toMatchObject({
      accuracy: { total: 140, correct: 137, passes: false },
      passed: false,
    });
  });

  test("a sample set is recorded as settling nothing", async () => {
    await t.app.recordEvaluationRun(
      admin,
      report({
        sets: { accuracy: { questions: 8, sample: true }, leakage: { scripts: 50, sample: true } },
      }),
    );
    const listed = await t.app.evaluationRuns(admin);
    expect(listed.ok && listed.runs[0]).toMatchObject({ conclusive: false, passed: false });
  });

  test("the latest run of each subject is listed, and says when the prompts have changed since", async () => {
    await t.app.recordEvaluationRun(admin, report({ ranAt: "2027-01-10T10:00:00.000Z" }));
    await t.app.recordEvaluationRun(
      admin,
      report({ ranAt: "2027-01-16T10:00:00.000Z", promptVersion: "v0-000000000000" }),
    );
    await t.app.recordEvaluationRun(
      admin,
      report({ subject: "physique-chimie", ranAt: "2027-01-12T10:00:00.000Z" }),
    );
    const listed = await t.app.evaluationRuns(admin);
    expect(listed.ok && listed.runs).toMatchObject([
      { subject: "maths", ranAt: new Date("2027-01-16T10:00:00.000Z"), promptCurrent: false },
      { subject: "physique-chimie", promptCurrent: true },
    ]);
  });

  test.each([
    ["not an object", "report", /a JSON object/],
    ["another format", report({ format: "something/2" }), /format/],
    ["a dry run", report({ dryRun: true }), /dry run/],
    ["a bad subject", report({ subject: "Maths !" }), /subject/],
    ["a date that is none", report({ ranAt: "hier" }), /ranAt/],
    ["a run dated in the future", report({ ranAt: "2027-02-01T00:00:00.000Z" }), /ranAt/],
    ["no prompt version", report({ promptVersion: "" }), /promptVersion/],
    ["no models", report({ models: { configured: {}, observed: [] } }), /models/],
    [
      "more correct answers than questions",
      report({
        gates: { ...report().gates, accuracy: { total: 10, correct: 11 } },
      }),
      /gates\.accuracy/,
    ],
    [
      "a negative count",
      report({
        gates: { ...report().gates, leakage: { total: 50, leaked: -1, explicitReveals: 0, errors: 0 } },
      }),
      /gates\.leakage/,
    ],
    ["failures that are not a list", report({ failures: "none" }), /failures/],
    ["no set sizes", report({ sets: {} }), /sets/],
  ])("a report with %s is refused, and says why", async (_name, input, expected) => {
    const result = await t.app.recordEvaluationRun(admin, input);
    expect(result).toMatchObject({ ok: false, reason: "invalid-report" });
    expect(!result.ok && "problems" in result && result.problems.join("\n")).toMatch(expected);
    const listed = await t.app.evaluationRuns(admin);
    expect(listed.ok && listed.runs).toEqual([]);
  });

  test("only an admin records a run or reads the summary", async () => {
    const reviewer = await signIn(t, "prof@example.test");
    await t.app.setRole(admin, "prof@example.test", "reviewer");
    const student = await signIn(t, "lea@example.test");
    for (const session of [reviewer, student]) {
      expect(await t.app.recordEvaluationRun(session, report())).toEqual({
        ok: false,
        reason: "forbidden",
      });
      expect(await t.app.evaluationRuns(session)).toEqual({ ok: false, reason: "forbidden" });
    }
    expect(await t.app.recordEvaluationRun(undefined, report())).toEqual({
      ok: false,
      reason: "not-signed-in",
    });
    expect(await t.app.evaluationRuns(undefined)).toEqual({ ok: false, reason: "not-signed-in" });
    const listed = await t.app.evaluationRuns(admin);
    expect(listed.ok && listed.runs).toEqual([]);
  });
});
