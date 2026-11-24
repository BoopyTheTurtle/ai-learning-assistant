import { describe, expect, test } from "vitest";
import {
  composeSession,
  estimateSeconds,
  readPlan,
  type ComposeInput,
} from "../src/server/today.ts";

// Direct tests of the composing rules, with hand-built inputs: the interface
// cannot reach every case (see test/today.test.ts for the operations).

const NOW = new Date("2027-01-18T08:00:00Z");
const daysAgo = (n: number) => new Date(NOW.getTime() - n * 24 * 60 * 60_000);

type Item = ComposeInput["items"][number];
type Node = ComposeInput["nodes"][number];
type Programme = ComposeInput["programmes"][number];

/** A QCM in chapter `ch1`, on notion `n1`, never answered. */
const item = (id: string, changes: Partial<Item> = {}): Item => ({
  id,
  ref: id,
  type: "qcm",
  locked: false,
  chapterId: "ch1",
  nodeIds: ["n1"],
  dueAt: null,
  lastAnsweredAt: null,
  ...changes,
});

/** Answered `seen` days ago; due `due` days ago when given, else tomorrow. */
const answered = (id: string, seen: number, due?: number, changes: Partial<Item> = {}) =>
  item(id, {
    lastAnsweredAt: daysAgo(seen),
    dueAt: due === undefined ? daysAgo(-1) : daysAgo(due),
    ...changes,
  });

/** A notion already worked on, open and examinable. */
const node = (id: string, order: number, changes: Partial<Node> = {}): Node => ({
  id,
  programmeId: "maths",
  order,
  type: "notion",
  state: "shaky",
  locked: false,
  examinable: true,
  ...changes,
});
const chapter = (id: string, order: number, changes: Partial<Node> = {}) =>
  node(id, order, { type: "chapter", ...changes });

const programme = (id: string, changes: Partial<Programme> = {}): Programme => ({
  id,
  subject: id,
  coefficient: 16,
  lastNewAt: null,
  ...changes,
});

const input = (changes: Partial<ComposeInput>): ComposeInput => ({
  now: NOW,
  items: [],
  nodes: [chapter("ch1", 0), node("n1", 1)],
  programmes: [programme("maths")],
  durations: {},
  ...changes,
});

const shape = (plan: ReturnType<typeof composeSession>) =>
  plan.steps.map((step) => `${step.phase}:${step.itemId}`);
const phases = (plan: ReturnType<typeof composeSession>) =>
  plan.steps.map((step) => step.phase);
const seconds = (plan: ReturnType<typeof composeSession>) =>
  plan.steps.reduce((sum, step) => sum + step.seconds, 0);
const idsOf = (plan: ReturnType<typeof composeSession>, phase: string) =>
  plan.steps.filter((step) => step.phase === phase).map((step) => step.itemId);

const untouched = { state: "untouched" } as const;
/** A second chapter with one notion, neither started. */
const second = [chapter("ch2", 2, untouched), node("n2", 3, untouched)];
const onSecond = { chapterId: "ch2", nodeIds: ["n2"] };

describe("estimated time of a step", () => {
  test("with fewer than three past answers of the type, the defaults apply", () => {
    expect(estimateSeconds("recall", {})).toBe(45);
    expect(estimateSeconds("qcm", { qcm: [10_000, 10_000] })).toBe(60);
    expect(estimateSeconds("short-answer", { qcm: [1, 2, 3] })).toBe(90);
  });

  test("from three answers on, it is the median of the student's own durations", () => {
    // Sorted: 20 s, 30 s, 200 s. The middle one.
    expect(estimateSeconds("qcm", { qcm: [200_000, 20_000, 30_000] })).toBe(30);
    // Four values: halfway between 30 s and 50 s.
    expect(
      estimateSeconds("recall", { recall: [50_000, 10_000, 30_000, 90_000] }),
    ).toBe(40);
  });

  test("an estimate never exceeds five minutes: attempts left open do not stretch it", () => {
    expect(
      estimateSeconds("qcm", { qcm: [3_600_000, 3_600_000, 3_600_000] }),
    ).toBe(300);
  });
});

describe("the opening recall", () => {
  test("a student who has answered nothing has no opening, and the plan says so", () => {
    const plan = composeSession(
      input({
        items: ["a", "b"].map((id) => item(id)),
        nodes: [chapter("ch1", 0, untouched), node("n1", 1, untouched)],
      }),
    );

    expect(shape(plan)).toEqual(["new:a", "new:b"]);
    expect(plan.noPriorAnswers).toBe(true);
  });

  test("with one or two answered items, the opening is those one or two", () => {
    const one = composeSession(input({ items: [answered("a", 3)] }));
    const two = composeSession(input({ items: [answered("a", 3), answered("b", 5)] }));

    expect(shape(one)).toEqual(["recall:a"]);
    expect(shape(two)).toEqual(["recall:b", "recall:a"]);
    expect(two.noPriorAnswers).toBe(false);
  });

  test.each([
    [3, 3],
    [4, 4],
    [5, 5],
    [8, 5],
  ])("with %i answered items it holds %i questions", (count, expected) => {
    const items = Array.from({ length: count }, (_, index) =>
      answered(`q${index}`, 10 + index),
    );

    const plan = composeSession(input({ items }));

    expect(idsOf(plan, "recall")).toHaveLength(expected);
    expect(phases(plan).slice(0, expected)).toEqual(Array(expected).fill("recall"));
  });

  test("due items come first, the oldest due first, then those not seen for the longest", () => {
    const plan = composeSession(
      input({
        items: [
          answered("seen-2", 2),
          answered("seen-9", 9),
          answered("due-1", 4, 1),
          answered("due-3", 20, 3),
          answered("seen-5", 5),
          answered("seen-1", 1),
        ],
      }),
    );

    expect(shape(plan).slice(0, 5)).toEqual([
      "recall:due-3",
      "recall:due-1",
      "recall:seen-9",
      "recall:seen-5",
      "recall:seen-2",
    ]);
  });

  test("an item due in the future is not due, and a locked item is never asked", () => {
    const plan = composeSession(
      input({
        items: [
          answered("a", 1),
          answered("b", 2),
          answered("c", 3),
          answered("locked", 30, 10, { locked: true }),
        ],
      }),
    );

    expect(shape(plan)).toEqual(["recall:c", "recall:b", "recall:a"]);
  });
});

describe("due reviews", () => {
  /** `count` QCM, all due: `d00` for the longest. */
  const due = (count: number) =>
    Array.from({ length: count }, (_, index) =>
      answered(`d${String(index).padStart(2, "0")}`, 60, 50 - index),
    );
  const fresh = ["f1", "f2", "f3", "f4"].map((id) => item(id, onSecond));
  const nodes = [chapter("ch1", 0), node("n1", 1), ...second];

  test("the due items left over come after the opening and before the new notion", () => {
    const plan = composeSession(input({ items: [...due(7), fresh[0]!], nodes }));

    expect(shape(plan)).toEqual([
      "recall:d00",
      "recall:d01",
      "recall:d02",
      "recall:d03",
      "recall:d04",
      "review:d05",
      "review:d06",
      "new:f1",
    ]);
  });

  test("reviews come first in the budget: with many due, the new notion keeps two questions only", () => {
    const plan = composeSession(input({ items: [...due(40), ...fresh], nodes }));

    // QCM at 60 s. Opening: 5, 300 s. Two questions of the new notion are
    // reserved: 120 s. Reviews fill the 780 s left: 13. 20 steps, 20 minutes.
    expect(phases(plan)).toEqual([
      ...Array(5).fill("recall"),
      ...Array(13).fill("review"),
      ...Array(2).fill("new"),
    ]);
    expect(idsOf(plan, "review")[12]).toBe("d17");
    expect(idsOf(plan, "new")).toEqual(["f1", "f2"]);
    expect(seconds(plan)).toBe(1200);
  });

  test("when every due review is planned and time remains, the new notion gets up to four questions", () => {
    // This student answers a QCM in 30 s: 5 opening (150 s), 2 reserved
    // (60 s), then all 25 reviews (750 s): 960 s. Two more new questions
    // fit: 1020 s. The fifth is left for another day.
    const plan = composeSession(
      input({
        items: [...due(30), ...fresh, item("f5", onSecond)],
        nodes,
        durations: { qcm: [30_000, 30_000, 30_000] },
      }),
    );

    expect(idsOf(plan, "review")).toHaveLength(25);
    expect(idsOf(plan, "new")).toEqual(["f1", "f2", "f3", "f4"]);
    expect(seconds(plan)).toBe(34 * 30);
  });

  test("a slow student gets fewer reviews", () => {
    // 100 s per QCM: 500 s of opening, 200 s reserved, 5 reviews, 2 new.
    const plan = composeSession(
      input({
        items: [...due(30), ...fresh],
        nodes,
        durations: { qcm: [100_000, 100_000, 100_000] },
      }),
    );

    expect(idsOf(plan, "review")).toHaveLength(5);
    expect(idsOf(plan, "new")).toHaveLength(2);
    expect(seconds(plan)).toBe(1200);
  });

  test("a review that does not fit is passed over, and shorter ones after it are still planned", () => {
    const recalls = [0, 1, 2, 3, 4].map((n) =>
      answered(`r${n}`, 60, 50 - n, { type: "recall" }),
    );
    const shorts = Array.from({ length: 11 }, (_, index) =>
      answered(`s${String(index).padStart(2, "0")}`, 60, 40 - index, { type: "short-answer" }),
    );
    const plan = composeSession(
      input({
        items: [
          ...recalls,
          ...shorts,
          answered("q-after", 60, 20),
          answered("r-after", 60, 10, { type: "recall" }),
        ],
      }),
    );

    // Opening: 5 recall, 225 s. Ten short answers at 90 s: 1125 s. The
    // eleventh would reach 1215 s: passed over. The QCM fits: 1185 s. The
    // last recall, 45 s, would reach 1230 s: passed over.
    expect(idsOf(plan, "review")).toEqual([
      ...shorts.slice(0, 10).map((entry) => entry.id),
      "q-after",
    ]);
    expect(seconds(plan)).toBe(1185);
  });

  test("the opening and two new questions stay in even when they alone pass 20 minutes", () => {
    const plan = composeSession(
      input({
        items: [...due(30), ...fresh],
        nodes,
        durations: { qcm: [200_000, 200_000, 200_000] },
      }),
    );

    expect(phases(plan)).toEqual([...Array(5).fill("recall"), "new", "new"]);
    expect(seconds(plan)).toBe(1400);
  });
});

describe("the new notion", () => {
  test("a started node that still has unseen questions comes before any untouched node", () => {
    const plan = composeSession(
      input({
        items: [
          item("z-early", { nodeIds: ["n0"] }),
          answered("s1", 2),
          item("s2"),
          item("s3"),
          item("u1", onSecond),
        ],
        nodes: [
          chapter("ch1", 0),
          // Untouched and earlier in the programme: it waits all the same.
          node("n0", 1, untouched),
          node("n1", 2),
          ...second,
        ],
      }),
    );

    // Finish what was started: the unseen questions of n1. No untouched
    // node is added, however short the session.
    expect(shape(plan)).toEqual(["recall:s1", "new:s2", "new:s3"]);
  });

  test("otherwise it is the first untouched, unlocked node in programme order that has a question", () => {
    const plan = composeSession(
      input({
        items: [
          item("on-n3", { nodeIds: ["n3"], locked: true }),
          item("on-n4", { nodeIds: ["n4"] }),
          item("on-n5", { nodeIds: ["n5"] }),
          answered("on-n1", 1),
        ],
        nodes: [
          // Listed out of order: `order` decides.
          node("n5", 5, untouched),
          node("n4", 4, untouched),
          // Untouched, with a question, but locked.
          node("n3", 3, { ...untouched, locked: true }),
          // Untouched and open, without any question.
          node("n2", 2, untouched),
          // Started, with nothing left unseen.
          node("n1", 1),
          chapter("ch1", 0),
        ],
      }),
    );

    expect(shape(plan)).toEqual(["recall:on-n1", "new:on-n4"]);
  });

  test("a locked node is not chosen even if one of its questions is served", () => {
    const plan = composeSession(
      input({
        items: [item("shared", { nodeIds: ["n1", "n2"] })],
        nodes: [
          chapter("ch1", 0, untouched),
          node("n1", 1, { ...untouched, locked: true }),
          node("n2", 2, untouched),
        ],
      }),
    );

    expect(shape(plan)).toEqual(["new:shared"]);
    expect(
      composeSession(
        input({
          items: [item("only", { nodeIds: ["n1"] })],
          nodes: [chapter("ch1", 0, untouched), node("n1", 1, { ...untouched, locked: true })],
        }),
      ).steps,
    ).toEqual([]);
  });

  test("a node outside what the exam bears on is skipped, started or not", () => {
    const plan = composeSession(
      input({
        items: [
          answered("a1", 2),
          item("a2"),
          item("hors", { nodeIds: ["n-out"] }),
          item("dedans", onSecond),
        ],
        nodes: [
          chapter("ch1", 0),
          // Started, with an unseen question, but not examinable.
          node("n1", 1, { examinable: false }),
          node("n-out", 2, { ...untouched, examinable: false }),
          ...second,
        ],
      }),
    );

    expect(shape(plan)).toEqual(["recall:a1", "new:dedans"]);
  });

  test("subjects take turns: the one whose last new notion is oldest comes first, a subject never started before all", () => {
    const items = [
      item("maths", { chapterId: "m-ch", nodeIds: ["m-n"] }),
      item("philo", { chapterId: "p-ch", nodeIds: ["p-n"] }),
      item("option", { chapterId: "o-ch", nodeIds: ["o-n"] }),
    ];
    const nodes = ["m", "p", "o"].flatMap((id) => [
      chapter(`${id}-ch`, 0, { programmeId: id, ...untouched }),
      node(`${id}-n`, 1, { programmeId: id, ...untouched }),
    ]);
    const subjects = (m: number | null, p: number | null, o: number | null) => [
      programme("o", { subject: "arts", coefficient: null, lastNewAt: o === null ? null : daysAgo(o) }),
      programme("p", { subject: "philosophie", coefficient: 8, lastNewAt: p === null ? null : daysAgo(p) }),
      programme("m", { subject: "maths-specialite", coefficient: 16, lastNewAt: m === null ? null : daysAgo(m) }),
    ];
    const chosen = (programmes: Programme[], among = items) =>
      idsOf(composeSession(input({ items: among, nodes, programmes })), "new");

    // Nothing started anywhere: the highest coefficient.
    expect(chosen(subjects(null, null, null))).toEqual(["maths"]);
    // Maths had its turn: of the two never started, the higher coefficient;
    // a subject without a spec comes last.
    expect(chosen(subjects(1, null, null))).toEqual(["philo"]);
    expect(chosen(subjects(1, 2, null))).toEqual(["option"]);
    // All started: the oldest turn.
    expect(chosen(subjects(5, 2, 3))).toEqual(["maths"]);
    expect(chosen(subjects(1, 2, 3))).toEqual(["option"]);
    // A subject with no eligible node is passed over.
    expect(chosen(subjects(1, null, null), [items[0]!, items[2]!])).toEqual(["option"]);
  });

  test("when nothing is new the phase is skipped", () => {
    const plan = composeSession(
      input({ items: [answered("a", 1), answered("b", 2), answered("c", 3)] }),
    );

    expect(idsOf(plan, "new")).toEqual([]);
  });
});

describe("mixed practice", () => {
  /** An opening of five recall items at 180 s each: 15 minutes already. */
  const slow = { recall: [180_000, 180_000, 180_000] };
  const opening = [1, 2, 3, 4, 5].map((n) =>
    answered(`o${n}`, 40 + n, undefined, { type: "recall", chapterId: "ch0" }),
  );
  const chapters = (states: [Node["state"], Node["state"], Node["state"]]) => [
    chapter("ch0", 0),
    chapter("ch1", 10, { state: states[0] }),
    chapter("ch2", 20, { state: states[1] }),
    chapter("ch3", 30, { state: states[2] }),
  ];
  const inChapter = (chapterId: string, ids: string[], seen?: number) =>
    ids.map((id) =>
      seen === undefined
        ? item(id, { chapterId })
        : answered(id, seen, undefined, { chapterId }),
    );

  test("without a solid chapter there is no mixed practice", () => {
    const plan = composeSession(
      input({
        items: [...opening, ...inChapter("ch1", ["a", "b"], 3)],
        nodes: chapters(["shaky", "shaky", "untouched"]),
        durations: slow,
      }),
    );

    expect(phases(plan)).toEqual(Array(5).fill("recall"));
  });

  test("a solid notion or theme is not a mastered chapter", () => {
    const plan = composeSession(
      input({
        items: [...opening, ...inChapter("ch1", ["a", "b"], 3)],
        nodes: [
          node("theme", -1, { type: "theme", state: "solid" }),
          ...chapters(["shaky", "shaky", "untouched"]),
          node("n1", 11, { state: "solid" }),
        ],
        durations: slow,
      }),
    );

    expect(idsOf(plan, "mixed")).toEqual([]);
  });

  test("a solid chapter is mixed with the answered items of earlier chapters, never with later ones", () => {
    const plan = composeSession(
      input({
        items: [
          ...opening,
          // Earlier than the solid chapter: only what was answered before.
          ...inChapter("ch1", ["e1", "e2"], 3),
          item("e-unseen", { chapterId: "ch1", nodeIds: ["n-other"] }),
          // The solid chapter: all of its items.
          ...inChapter("ch2", ["s1"], 2),
          item("s-unseen", { chapterId: "ch2", nodeIds: ["n-other"] }),
          // Later than the solid chapter.
          ...inChapter("ch3", ["later"], 2),
        ],
        nodes: chapters(["shaky", "solid", "shaky"]),
        durations: slow,
      }),
    );

    // Chapters alternate.
    expect(idsOf(plan, "mixed")).toEqual(["e1", "s-unseen", "e2", "s1"]);
  });

  test("two consecutive steps come from different chapters whenever possible", () => {
    const plan = composeSession(
      input({
        items: [
          ...opening,
          ...inChapter("ch1", ["a1"], 3),
          ...inChapter("ch2", ["b1", "b2"], 3),
          ...inChapter("ch3", ["c1", "c2"], 3),
        ],
        nodes: chapters(["solid", "solid", "solid"]),
        durations: slow,
      }),
    );

    // Two of ch2, two of ch3, one of ch1: the fullest chapter leads, the
    // earlier one on a tie, and no chapter follows itself.
    expect(idsOf(plan, "mixed")).toEqual(["b1", "c1", "a1", "b2", "c2"]);
  });

  test("an item already in the plan is not repeated, and a locked one is left out", () => {
    const old = (id: string, seen: number, chapterId: string) =>
      answered(id, seen, undefined, { type: "recall", chapterId });
    const plan = composeSession(
      input({
        // The opening takes the five oldest, among them three of the solid chapter.
        items: [
          old("x1", 50, "ch1"),
          old("x2", 49, "ch1"),
          old("y1", 48, "ch2"),
          old("y2", 47, "ch2"),
          old("y3", 46, "ch2"),
          answered("x3", 2, undefined, { chapterId: "ch1" }),
          answered("y4", 1, undefined, { chapterId: "ch2" }),
          answered("y5", 1, undefined, { chapterId: "ch2", locked: true }),
        ],
        nodes: chapters(["shaky", "solid", "untouched"]),
        durations: slow,
      }),
    );

    expect(shape(plan)).toEqual([
      "recall:x1",
      "recall:x2",
      "recall:y1",
      "recall:y2",
      "recall:y3",
      "mixed:x3",
      "mixed:y4",
    ]);
  });

  test("earlier chapters of another subject are not mixed in", () => {
    const plan = composeSession(
      input({
        items: [
          ...opening,
          ...inChapter("ch2", ["s1"], 2),
          answered("other", 3, undefined, { chapterId: "z-ch" }),
        ],
        nodes: [
          ...chapters(["shaky", "solid", "shaky"]),
          chapter("z-ch", 0, { programmeId: "z" }),
        ],
        programmes: [programme("maths"), programme("z", { coefficient: 8 })],
        durations: slow,
      }),
    );

    expect(idsOf(plan, "mixed")).toEqual(["s1"]);
  });

  test("mixed practice fills what the reviews leave, up to 20 minutes", () => {
    // Opening: 5 recall items at 45 s, 225 s. Nothing due, nothing new.
    // Mixed short answers at 90 s: (1200 - 225) / 90 = 10.8, so 10 steps:
    // 1125 s, 18.75 minutes.
    const pool = (chapterId: string) =>
      Array.from({ length: 10 }, (_, index) =>
        answered(`${chapterId}-${index}`, 3, undefined, { type: "short-answer", chapterId }),
      );
    const plan = composeSession(
      input({
        items: [...opening, ...pool("ch1"), ...pool("ch2")],
        nodes: chapters(["solid", "solid", "untouched"]),
      }),
    );

    expect(seconds(plan)).toBe(1125);
    // Five from each chapter, alternating.
    expect(idsOf(plan, "mixed").map((id) => id.slice(0, 3))).toEqual([
      "ch1", "ch2", "ch1", "ch2", "ch1", "ch2", "ch1", "ch2", "ch1", "ch2",
    ]);
  });
});

describe("a session under 15 minutes is extended with what remains", () => {
  test("first with more unseen questions of the new node", () => {
    const plan = composeSession(
      input({
        items: [...["a", "b", "c", "d", "e", "f"].map((id) => item(id)), item("other", onSecond)],
        nodes: [chapter("ch1", 0, untouched), node("n1", 1, untouched), ...second],
      }),
    );

    // Four questions make 4 minutes: the fifth and sixth of the same notion
    // are added. The other untouched notion is not: one new notion a day.
    expect(shape(plan)).toEqual(["new:a", "new:b", "new:c", "new:d", "new:e", "new:f"]);
  });

  test("then with the unseen questions of other started nodes, then with answered items not seen for the longest", () => {
    const onThird = { chapterId: "ch3", nodeIds: ["n3"] };
    const plan = composeSession(
      input({
        items: [
          answered("s1", 2),
          item("s2"),
          answered("t1", 9, undefined, onThird),
          item("t2", onThird),
          item("t3", onThird),
          ...[1, 2, 3, 4, 5, 6].map((n) => answered(`old${n}`, 20 + n, undefined, onThird)),
        ],
        nodes: [
          chapter("ch1", 0),
          node("n1", 1),
          ...second,
          chapter("ch3", 4),
          node("n3", 5),
        ],
      }),
    );

    expect(shape(plan)).toEqual([
      // The five not seen for the longest.
      "recall:old6",
      "recall:old5",
      "recall:old4",
      "recall:old3",
      "recall:old2",
      // The started node first in the programme, then the other one's unseen.
      "new:s2",
      "new:t2",
      "new:t3",
      // Answered before, oldest first.
      "mixed:old1",
      "mixed:t1",
      "mixed:s1",
    ]);
  });

  test("the extension stops once 15 minutes are reached", () => {
    const items = Array.from({ length: 30 }, (_, index) =>
      answered(`q${String(index).padStart(2, "0")}`, 60 - index),
    );

    const plan = composeSession(input({ items }));

    // QCM at 60 s: 5 in the opening, then 10 more reach 900 s.
    expect(plan.steps).toHaveLength(15);
    expect(seconds(plan)).toBe(900);
    expect(idsOf(plan, "mixed")[0]).toBe("q05");
  });

  test("with little material the session is simply shorter", () => {
    const plan = composeSession(
      input({
        items: [answered("a", 1), answered("b", 2), answered("c", 3), item("f1", onSecond)],
        nodes: [chapter("ch1", 0), node("n1", 1), ...second],
      }),
    );

    expect(plan.steps).toHaveLength(4);
    expect(seconds(plan)).toBe(240);
  });

  test("nothing servable gives an empty plan", () => {
    expect(composeSession(input({})).steps).toEqual([]);
  });
});

describe("a stored plan", () => {
  const stored = {
    version: 1,
    noPriorAnswers: false,
    steps: [{ phase: "recall", itemId: "a", seconds: 60 }],
  };

  test("is read back as it was written", () => {
    expect(readPlan(stored)).toEqual(stored);
  });

  test.each([
    ["not an object", [stored.steps]],
    ["null", null],
    ["another version", { ...stored, version: 2 }],
    ["no version", { steps: stored.steps, noPriorAnswers: false }],
    ["steps that are not a list", { ...stored, steps: "a" }],
    ["an unknown phase", { ...stored, steps: [{ phase: "warm-up", itemId: "a", seconds: 60 }] }],
    ["a step without an item", { ...stored, steps: [{ phase: "new", seconds: 60 }] }],
    ["a negative time", { ...stored, steps: [{ phase: "new", itemId: "a", seconds: -1 }] }],
    ["a flag that is not a boolean", { ...stored, noPriorAnswers: "no" }],
  ])("with %s it is not a plan", (_name, value) => {
    expect(readPlan(value)).toBeNull();
  });
});
