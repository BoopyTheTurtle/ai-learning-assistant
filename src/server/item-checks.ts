import type postgres from "postgres";
import type { Sql, TransactionSql } from "postgres";
import type {
  App,
  AppDeps,
  ItemBody,
  ItemChecks,
  ItemStatus,
  ItemType,
  MathsFinding,
  NodeType,
} from "./app.ts";
import { withdrawItemById } from "./content.ts";
import type { MathsChecker, MathsOutcome } from "./ports.ts";
import { isRecord, isUuid } from "./programme.ts";
import { PROGRAMME_TERMS } from "./programme-terms.ts";
import { staffFor } from "./roles.ts";

// The automated checks a drafted item goes through before a reviewer reads
// it: the maths answers, duplicates within a chapter, and terms outside the
// chapter's official wording. Results are stored per item version.

type ItemCheckOperations = Pick<App, "rerunItemChecks">;

/** Two questions at or above this similarity are near-duplicates. */
export const NEAR_DUPLICATE_THRESHOLD = 0.8;

/** At most this many expressions of a stated answer are compared: the last ones. */
const MAX_SIDES = 12;

/** Why an item is pulled when a failed verdict lands on the version students receive. */
export const HELD_AFTER_APPROVAL =
  "Vérification automatique : la réponse de maths ne correspond pas à l’expression attendue.";

/** The subjects the term list is written for. */
const MATHS_SUBJECTS: ReadonlySet<string> = new Set([
  "maths-specialite",
  "maths-expertes",
  "maths-complementaires",
]);

/**
 * Top-level sections that belong to every chapter: their wording joins each
 * chapter's vocabulary, and a term they carry is never "another chapter's".
 * Matched on the section's wording, without accents.
 */
const TRANSVERSAL_SECTION = /\b(vocabulaire|logique|algorithmique|programmation)\b/;

/** A formula: between dollar signs, or between `\(` `\)` or `\[` `\]`. */
const FORMULA = /\$([^$]+)\$|\\\(([\s\S]+?)\\\)|\\\[([\s\S]+?)\\\]/g;

/** The formulas of a text, without their delimiters, in the order written. */
export function formulasOf(text: string): string[] {
  return [...text.matchAll(FORMULA)].map((match) => match[1] ?? match[2] ?? match[3] ?? "");
}

/** The text with each formula replaced by a space. */
export const withoutFormulas = (text: string): string => text.replace(FORMULA, " ");

const unaccented = (text: string) =>
  text
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "");

/** Letters and digits only: what the terms check reads. */
const plain = (text: string) =>
  unaccented(text)
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

/**
 * Prose as it is compared: punctuation goes, but what changes a value stays:
 * the signs, the comparisons, the brackets of an interval, infinity. A
 * hyphen between two words is punctuation; a minus before a number is not.
 */
const comparable = (text: string) =>
  unaccented(text)
    .replace(/−/g, "-")
    .replace(/(?<=[a-z])-(?=[a-z])/g, " ")
    .replace(/[^a-z0-9+\-<>≤≥[\]∞]+/g, " ")
    .trim();

/** The words of a text as compared: each formula is one word, without its spaces. */
function comparableWords(text: string): string[] {
  const words: string[] = [];
  let at = 0;
  const prose = (part: string) => {
    const cleaned = comparable(part);
    if (cleaned !== "") words.push(...cleaned.split(" "));
  };
  for (const match of text.matchAll(FORMULA)) {
    prose(text.slice(at, match.index));
    const inner = (match[1] ?? match[2] ?? match[3] ?? "").replace(/\s+/g, "");
    if (inner !== "") words.push(`$${inner}$`);
    at = match.index + match[0].length;
  }
  prose(text.slice(at));
  return words;
}

/**
 * A text as the duplicate check compares it: lower case, no accents, no
 * punctuation, single spaces. Signs, comparisons, interval brackets, and
 * infinity are kept. A formula is kept as one word, without its spaces.
 */
export function normaliseForComparison(text: string): string {
  return comparableWords(text).join(" ");
}

const jaccard = (first: Set<string>, second: Set<string>): number => {
  const union = new Set([...first, ...second]).size;
  if (union === 0) return 0;
  let shared = 0;
  for (const word of first) if (second.has(word)) shared += 1;
  return shared / union;
};

/**
 * How alike two texts are, from 0 to 1: the number of distinct words they
 * share over the number of distinct words in either (Jaccard), after
 * `normaliseForComparison`.
 */
export function similarity(a: string, b: string): number {
  return jaccard(new Set(comparableWords(a)), new Set(comparableWords(b)));
}

/**
 * A LaTeX formula rewritten in the maths checker's keypad syntax, as far as
 * simple rules go: fractions, roots, powers, products, functions written
 * without brackets, the decimal comma, infinity, a boxed result, the braces
 * of a set. What the rules do not know is left as it is, and the checker
 * then calls the result unparseable.
 */
export function toCheckerSyntax(latex: string): string {
  const NUMBER_OR_LETTER = "(\\d+(?:[.,]\\d+)?|[a-zA-Z](?![a-zA-Z]))";
  let text = latex
    .replace(/\{,\}/g, ".")
    .replace(/\\[dt]frac/g, "\\frac")
    .replace(/\\boxed\s*\{/g, "{")
    .replace(/\\[{}]/g, " ")
    .replace(/\\(?:mathrm|text|operatorname)\{e\}/g, "e")
    .replace(/\\(?:left|right|displaystyle)(?![a-zA-Z])/g, "")
    .replace(/\\[,;:! ]/g, "")
    .replace(/\\(?:times|cdot)(?![a-zA-Z])/g, "*")
    .replace(/\\div(?![a-zA-Z])/g, "/")
    .replace(/\\infty(?![a-zA-Z])/g, "inf")
    // `\frac12`, `\sqrt 2`, `\ln 3`: one digit or one token, no braces.
    .replace(/\\frac\s*(\d)\s*(\d)/g, "(($1)/($2))")
    .replace(new RegExp(`\\\\sqrt\\s*${NUMBER_OR_LETTER}`, "g"), "sqrt($1)")
    .replace(new RegExp(`\\\\(ln|exp|sin|cos|tan)\\s*${NUMBER_OR_LETTER}`, "g"), "$1($2)")
    .replace(/\\(pi|ln|exp|sin|cos|tan)(?![a-zA-Z])/g, "$1");
  for (;;) {
    const next = text
      .replace(/\\frac\{([^{}]*)\}\{([^{}]*)\}/g, "(($1)/($2))")
      .replace(/\\sqrt\{([^{}]*)\}/g, "sqrt($1)")
      .replace(/\^\{([^{}]*)\}/g, "^($1)");
    if (next === text) break;
    text = next;
  }
  return text.replace(/\{/g, "(").replace(/\}/g, ")").replace(/\s+/g, " ").trim();
}

/** Where a formula is cut into the expressions it relates. */
export const RELATION =
  /=|\\(?:to|rightarrow|longrightarrow|approx|simeq)(?![a-zA-Z])|→|≈/;

/**
 * The expressions a stated answer may carry its value in: each formula of
 * the text, cut at its relations, in the checker's syntax and in the order
 * written. The last ones when there are many.
 */
function sidesOf(text: string): string[] {
  const sides: string[] = [];
  for (const formula of formulasOf(text)) {
    for (const side of formula.split(RELATION)) {
      const converted = toCheckerSyntax(side);
      if (converted !== "") sides.push(converted);
    }
  }
  return sides.slice(-MAX_SIDES);
}

/** The formula a choice consists of, in the checker's syntax, or null. */
export function loneFormula(choice: string): string | null {
  const text = choice.trim().replace(/\s*[.;,]$/, "");
  const [formula, ...more] = formulasOf(text);
  if (formula === undefined || more.length > 0 || withoutFormulas(text).trim() !== "") {
    return null;
  }
  const converted = toCheckerSyntax(formula);
  return converted === "" ? null : converted;
}

/**
 * The checker for one run of checks. After the first "unavailable" or
 * "timeout" it asks the service nothing more: a batch of two thousand items
 * must not wait on a service that is down or drowning. What is left is "not
 * checked", and can be run again. A pair is asked once.
 */
export function runChecker(checker: MathsChecker): MathsChecker {
  let down = false;
  const asked = new Map<string, MathsOutcome>();
  return {
    async check(student, expected) {
      if (down) return "unavailable";
      const key = `${student}\u0000${expected}`;
      const known = asked.get(key);
      if (known) return known;
      let outcome: MathsOutcome;
      try {
        outcome = await checker.check(student, expected);
      } catch {
        outcome = "unavailable";
      }
      if (outcome === "unavailable" || outcome === "timeout") down = true;
      else asked.set(key, outcome);
      return outcome;
    },
  };
}

/** A verdict of the maths check: never `pending`, which is the lack of one. */
export type MathsCheck = {
  outcome: Exclude<ItemChecks["maths"]["outcome"], "pending">;
  findings: MathsFinding[];
};

const FAILURES: readonly MathsFinding["kind"][] = [
  "unparseable-expected",
  "disagreement",
  "equivalent-choices",
];

const verdict = (applicable: boolean, findings: MathsFinding[]): MathsCheck => ({
  outcome: findings.some((finding) => FAILURES.includes(finding.kind))
    ? "failed"
    : findings.length > 0
      ? "not-checked"
      : applicable
        ? "passed"
        : "not-applicable",
  findings,
});

/** True when the service gave no verdict on something: a new run may settle it. */
export const unsettled = (check: { findings: MathsFinding[] }): boolean =>
  check.findings.some((finding) => finding.kind === "no-verdict");

/**
 * What the maths checker can recompute on one body.
 *
 * - A short answer graded as maths: the expected expression must be one the
 *   checker reads, and one of the expressions of the stated answer must
 *   equal it. A disagreement is declared only when the stated value was
 *   read: every expression was read and none is equal, or the last one
 *   written was read and differs. Otherwise the two are not comparable.
 * - A QCM: no other choice may equal the one marked correct, word for word
 *   or, when the choices are formulas, by value.
 * - A chain: every expected expression must be one the checker reads.
 *
 * The expression given to the service as `expected` is always read on its
 * own first, against "0": the service reports an unreadable `expected` as an
 * outage, and an unreadable `student` as unparseable.
 */
export async function mathsCheck(
  checker: MathsChecker,
  type: ItemType,
  stored: ItemBody,
): Promise<MathsCheck> {
  const findings: MathsFinding[] = [];
  const noVerdict = (outcome: MathsOutcome) =>
    outcome === "timeout" || outcome === "unavailable";

  /** True when the expression is readable; otherwise a finding is added. */
  const readable = async (where: string, expected: string): Promise<boolean> => {
    const outcome = await checker.check(expected, "0");
    if (outcome === "unparseable") {
      findings.push({ where, kind: "unparseable-expected", expected });
    } else if (noVerdict(outcome)) {
      findings.push({ where, kind: "no-verdict", expected });
    }
    return outcome === "equivalent" || outcome === "different";
  };

  if (type === "short-answer") {
    const body = stored as Extract<ItemBody, { accept: unknown }>;
    if (body.accept.kind !== "maths") return verdict(false, []);
    const expected = body.accept.expected;
    if (!(await readable("accept.expected", expected))) return verdict(true, findings);
    const sides = sidesOf(body.answer);
    // The value usually comes last: asked first, so that agreement costs
    // one call.
    const outcomes: MathsOutcome[] = [];
    for (let index = sides.length - 1; index >= 0; index -= 1) {
      outcomes[index] = await checker.check(sides[index]!, expected);
      if (outcomes[index] === "equivalent") return verdict(true, findings);
    }
    const last = outcomes.at(-1);
    findings.push(
      outcomes.some(noVerdict)
        ? { where: "answer", kind: "no-verdict", expected }
        : last === "different"
          ? { where: "answer", kind: "disagreement", expected, stated: sides.at(-1)! }
          : sides.length > 0 && outcomes.every((outcome) => outcome === "different")
            ? { where: "answer", kind: "disagreement", expected, stated: sides.at(-1)! }
            : { where: "answer", kind: "not-comparable", expected },
    );
    return verdict(true, findings);
  }

  if (type === "qcm") {
    const body = stored as Extract<ItemBody, { choices: unknown }>;
    const texts = body.choices.map(normaliseForComparison);
    const same = new Set<number>();
    texts.forEach((text, index) => {
      if (index !== body.correct && text === texts[body.correct]) {
        same.add(index);
        findings.push({ where: `choices[${index}]`, kind: "equivalent-choices" });
      }
    });
    const formulas = body.choices.map(loneFormula);
    const correct = formulas[body.correct];
    const others = formulas
      .map((formula, index) => ({ formula, index }))
      .filter(({ formula, index }) =>
        formula !== null && index !== body.correct && !same.has(index),
      );
    if (correct == null || others.length === 0) return verdict(false, findings);
    const expected = correct;
    const outcome = await checker.check(expected, "0");
    if (outcome === "unparseable") {
      findings.push({ where: `choices[${body.correct}]`, kind: "not-comparable", expected });
      return verdict(true, findings);
    }
    if (noVerdict(outcome)) {
      findings.push({ where: `choices[${body.correct}]`, kind: "no-verdict", expected });
      return verdict(true, findings);
    }
    for (const { formula, index } of others) {
      const where = `choices[${index}]`;
      const compared = await checker.check(formula!, expected);
      if (compared === "equivalent") {
        findings.push({ where, kind: "equivalent-choices", expected, stated: formula! });
      } else if (noVerdict(compared)) {
        findings.push({ where, kind: "no-verdict", expected });
      } else if (compared === "unparseable") {
        findings.push({ where, kind: "not-comparable", expected });
      }
    }
    return verdict(true, findings);
  }

  if (type === "chain") {
    const body = stored as Extract<ItemBody, { stages: unknown }>;
    let any = false;
    for (const [stageIndex, stage] of body.stages.entries()) {
      for (const [stepIndex, step] of stage.steps.entries()) {
        if (step.expected === undefined) continue;
        any = true;
        await readable(`stages[${stageIndex}].steps[${stepIndex}].expected`, step.expected);
      }
    }
    return verdict(any, findings);
  }

  return verdict(false, []);
}

/** The text of an item that asks the question: what a duplicate repeats. */
function questionOf(type: ItemType, stored: ItemBody): string {
  const body = stored as Record<string, unknown>;
  switch (type) {
    case "recall":
    case "short-answer":
    case "qcm":
      return body.prompt as string;
    case "chain": {
      const chain = stored as Extract<ItemBody, { stages: unknown }>;
      return [chain.title, ...chain.stages.map((stage) => stage.statement)].join(" ");
    }
    case "exam-task":
      return body.statement as string;
    case "summary":
      return body.text as string;
  }
}

/**
 * What an item is compared with: a recall question, a short answer, and a
 * QCM are all review questions, and one may repeat another.
 */
const categoryOf = (type: ItemType): string =>
  type === "recall" || type === "short-answer" || type === "qcm" ? "review-question" : type;

/** Every text of a body, formulas removed: what the terms check reads. */
function proseOf(value: unknown): string {
  if (typeof value === "string") return withoutFormulas(value);
  if (Array.isArray(value)) return value.map(proseOf).join(" ");
  if (isRecord(value)) {
    return Object.entries(value)
      // An expected expression is maths, not prose.
      .filter(([key]) => key !== "expected" && key !== "kind")
      .map(([, entry]) => proseOf(entry))
      .join(" ");
  }
  return "";
}

/** True when each word of the stem begins a word of the text, in a row. */
function carries(words: string[], stem: string): boolean {
  const parts = stem.split(" ");
  for (let at = 0; at + parts.length <= words.length; at += 1) {
    if (parts.every((part, offset) => words[at + offset]!.startsWith(part))) return true;
  }
  return false;
}

const wordsOf = (text: string) => plain(withoutFormulas(text)).split(" ").filter(Boolean);

type NodeRow = {
  id: string;
  parent_id: string | null;
  type: NodeType;
  code: string;
  wording: string;
};

export type Chapter = { id: string; code: string; wording: string };

/**
 * The chapters of a programme tree: every node of type `chapter`. A
 * programme with no such node at all has its top-level nodes for chapters.
 * In the order of their codes.
 */
export function chapterTree(nodes: NodeRow[]) {
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const ancestorsOf = (id: string): NodeRow[] => {
    const up: NodeRow[] = [];
    for (let at = byId.get(id)?.parent_id; at; at = byId.get(at)?.parent_id) {
      const node = byId.get(at);
      if (!node) break;
      up.push(node);
    }
    return up;
  };
  const typed = nodes.some((node) => node.type === "chapter");
  const isChapter = (node: NodeRow) =>
    typed ? node.type === "chapter" : node.parent_id === null;
  const chapters: Chapter[] = nodes
    .filter(isChapter)
    .map(({ id, code, wording }) => ({ id, code, wording }))
    .sort((a, b) => a.code.localeCompare(b.code, "fr", { numeric: true }));

  /** The chapter a node belongs to: itself, or the nearest one above it. */
  const chapterOf = (nodeId: string): string | null => {
    const node = byId.get(nodeId);
    if (!node) return null;
    return [node, ...ancestorsOf(nodeId)].find(isChapter)?.id ?? null;
  };
  const owner = new Map(nodes.map((node) => [node.id, chapterOf(node.id)]));
  /** The nodes of a chapter: itself and everything beneath it. */
  const within = (chapterId: string) => nodes.filter((node) => owner.get(node.id) === chapterId);

  return { chapters, chapterOf, within, ancestorsOf };
}

/** The nodes of one programme version, for `chapterTree`. */
export const programmeNodes = (sql: Sql | TransactionSql, programmeId: string) =>
  sql<NodeRow[]>`
    select id, parent_id, type, code, wording from node
    where programme_version_id = ${programmeId}
  `;

/** The latest version of an item, as the duplicate check compares it. */
type Peer = {
  id: string;
  itemId: string;
  live: boolean;
  category: string;
  normal: string;
  words: Set<string>;
  /** The formulas of the question, as one key: two drills differ here. */
  formulas: string;
};

const comparisonOf = (type: ItemType, body: ItemBody) => {
  const words = comparableWords(questionOf(type, body));
  return {
    category: categoryOf(type),
    normal: words.join(" "),
    words: new Set(words),
    formulas: [...new Set(words.filter((word) => word.startsWith("$")))].sort().join(" "),
  };
};

/**
 * What the checks of one programme are run against, read once per run: the
 * chapters, what each says, and the latest version of every item, prepared
 * for comparison and filed by chapter.
 */
async function loadContext(sql: Sql | TransactionSql, programmeId: string) {
  const [programme] = await sql<{ subject: string }[]>`
    select subject from programme_version where id = ${programmeId}
  `;
  const nodes = await programmeNodes(sql, programmeId);
  const tree = chapterTree(nodes);
  const required = await sql<{ node_id: string; wording: string }[]>`
    select prerequisite.node_id, required.wording
    from prerequisite
    join node on node.id = prerequisite.node_id
    join node required on required.id = prerequisite.requires_node_id
    where node.programme_version_id = ${programmeId}
  `;
  const tags = await sql<{ item_id: string; node_id: string }[]>`
    select tag.item_id, tag.node_id from content_item_node tag
    join content_item item on item.id = tag.item_id
    where item.programme_version_id = ${programmeId}
  `;
  // The latest version of every item of the programme: what a new draft
  // may repeat.
  const latest = await sql<
    { id: string; item_id: string; status: ItemStatus; body: ItemBody; type: ItemType }[]
  >`
    select distinct on (item.id) version.id, version.item_id, version.status,
      version.body, item.type
    from content_item item
    join content_item_version version on version.item_id = item.id
    where item.programme_version_id = ${programmeId}
    order by item.id, version.version desc
  `;

  const chaptersOfItem = new Map<string, string[]>();
  for (const tag of tags) {
    const chapter = tree.chapterOf(tag.node_id);
    if (chapter === null) continue;
    const mine = chaptersOfItem.get(tag.item_id) ?? [];
    if (!mine.includes(chapter)) mine.push(chapter);
    chaptersOfItem.set(tag.item_id, mine);
  }

  // The transversal sections: at home in every chapter.
  const transversalRoots = new Set(
    nodes
      .filter((node) => node.parent_id === null && TRANSVERSAL_SECTION.test(plain(node.wording)))
      .map((node) => node.id),
  );
  const isTransversal = (node: NodeRow) =>
    transversalRoots.has(node.id) ||
    tree.ancestorsOf(node.id).some((above) => transversalRoots.has(above.id));
  const transversal = nodes.filter(isTransversal);
  const transversalIds = new Set(transversal.map((node) => node.id));
  const shared = transversal.map((node) => node.wording);

  // What each chapter says: its own wording, and with the wording above it,
  // of its prerequisites, and of the transversal sections, its vocabulary.
  const own = new Map<string, string[]>();
  const vocabulary = new Map<string, string[]>();
  for (const chapter of tree.chapters) {
    const inside = tree.within(chapter.id);
    const ids = new Set(inside.map((node) => node.id));
    own.set(chapter.id, wordsOf(inside.map((node) => node.wording).join(" . ")));
    vocabulary.set(
      chapter.id,
      wordsOf(
        [
          ...inside.map((node) => node.wording),
          ...tree.ancestorsOf(chapter.id).map((node) => node.wording),
          ...required.filter((link) => ids.has(link.node_id)).map((link) => link.wording),
          ...shared,
        ].join(" . "),
      ),
    );
  }

  const peers = new Map<string, Peer[]>();
  for (const row of latest) {
    const peer: Peer = {
      id: row.id,
      itemId: row.item_id,
      live: row.status === "pending" || row.status === "approved",
      ...comparisonOf(row.type, row.body),
    };
    for (const chapter of chaptersOfItem.get(row.item_id) ?? []) {
      const key = `${chapter}|${peer.category}`;
      peers.set(key, [...(peers.get(key) ?? []), peer]);
    }
  }

  return {
    maths: MATHS_SUBJECTS.has(programme?.subject ?? ""),
    tree,
    chaptersOfItem,
    transversalIds,
    own,
    vocabulary,
    peers,
  };
}

type Context = Awaited<ReturnType<typeof loadContext>>;
type Pair = { other: string; kind: "duplicate" | "near-duplicate"; similarity: number };

/**
 * The other items of its chapters that a question repeats: the same once
 * normalised, or alike at the threshold with the very same formulas. Two
 * drills cut from one template, with other numbers, are not duplicates.
 */
function pairsOf(context: Context, itemId: string, type: ItemType, body: ItemBody): Pair[] {
  const mine = comparisonOf(type, body);
  const found = new Map<string, Pair>();
  for (const chapter of context.chaptersOfItem.get(itemId) ?? []) {
    for (const peer of context.peers.get(`${chapter}|${mine.category}`) ?? []) {
      if (peer.itemId === itemId || !peer.live || found.has(peer.id)) continue;
      if (mine.normal !== "" && peer.normal === mine.normal) {
        found.set(peer.id, { other: peer.id, kind: "duplicate", similarity: 1 });
        continue;
      }
      if (peer.formulas !== mine.formulas) continue;
      const alike = jaccard(mine.words, peer.words);
      if (alike >= NEAR_DUPLICATE_THRESHOLD) {
        found.set(peer.id, { other: peer.id, kind: "near-duplicate", similarity: alike });
      }
    }
  }
  return [...found.values()];
}

/**
 * The listed terms an item uses and its chapter's vocabulary does not. Read
 * for maths programmes only: the list knows no other subject.
 */
function termsOf(context: Context, itemId: string, body: ItemBody): ItemChecks["terms"] {
  const chapters = context.chaptersOfItem.get(itemId) ?? [];
  if (!context.maths || chapters.length === 0) return [];
  const words = wordsOf(proseOf(body));
  const terms: ItemChecks["terms"] = [];
  for (const term of PROGRAMME_TERMS) {
    const inWords = (list: string[]) => term.stems.some((stem) => carries(list, stem));
    if (!inWords(words)) continue;
    if (chapters.some((chapter) => inWords(context.vocabulary.get(chapter) ?? []))) continue;
    if (term.scope === "beyond") {
      terms.push({ term: term.label, chapter: null });
      continue;
    }
    const elsewhere = context.tree.chapters.find(
      (chapter) =>
        !chapters.includes(chapter.id) &&
        !context.transversalIds.has(chapter.id) &&
        inWords(context.own.get(chapter.id) ?? []),
    );
    if (elsewhere) {
      terms.push({ term: term.label, chapter: { code: elsewhere.code, wording: elsewhere.wording } });
    }
  }
  return terms;
}

/**
 * Server-internal, for an edit: whether the body would make the item the
 * word-for-word duplicate of another item in circulation or waiting.
 */
export async function repeatsAnother(
  sql: Sql | TransactionSql,
  item: { id: string; type: ItemType },
  body: ItemBody,
): Promise<boolean> {
  const [row] = await sql<{ programme_version_id: string }[]>`
    select programme_version_id from content_item where id = ${item.id}
  `;
  if (!row) return false;
  const context = await loadContext(sql, row.programme_version_id);
  const exact = pairsOf(context, item.id, item.type, body)
    .filter((pair) => pair.kind === "duplicate")
    .map((pair) => pair.other);
  if (exact.length === 0) return false;
  const inCirculation = await sql<{ id: string }[]>`
    select version.id from content_item_version version
    join content_item item on item.id = version.item_id
    where version.id in ${sql(exact)} and item.withdrawn_at is null
    limit 1
  `;
  return inCirculation.length > 0;
}

type CheckDeps = Pick<AppDeps, "sql" | "clock" | "mathsChecker">;

/**
 * Runs the checks on the versions named and stores what they find,
 * replacing earlier results. `known` carries a maths result already worked
 * out for a version. Call outside a transaction: the maths checker is a
 * network service.
 *
 * A version's body never changes, so a verdict once given stands: a run in
 * which the service gives no verdict leaves `passed` or `failed` as it was.
 * A `failed` verdict on the version students receive pulls the item.
 */
export async function runChecks(
  { sql, clock, mathsChecker }: CheckDeps,
  versionIds: string[],
  known: Map<string, MathsCheck> = new Map(),
): Promise<void> {
  if (versionIds.length === 0) return;
  const targets = await sql<
    {
      id: string;
      item_id: string;
      body: ItemBody;
      type: ItemType;
      programme_version_id: string;
    }[]
  >`
    select version.id, version.item_id, version.body, item.type,
      item.programme_version_id
    from content_item_version version
    join content_item item on item.id = version.item_id
    where version.id in ${sql(versionIds)}
    order by item.ref
  `;
  const checker = runChecker(mathsChecker);

  for (const programmeId of new Set(targets.map((row) => row.programme_version_id))) {
    const mine = targets.filter((row) => row.programme_version_id === programmeId);
    const ids = mine.map((row) => row.id);
    const context = await loadContext(sql, programmeId);
    const settled = new Map(
      (
        await sql<{ item_version_id: string; maths_outcome: string; maths_findings: MathsFinding[] }[]>`
          select item_version_id, maths_outcome, maths_findings from item_check
          where item_version_id in ${sql(ids)} and maths_outcome in ('passed', 'failed')
        `
      ).map((row) => [row.item_version_id, row]),
    );

    const now = clock.now();
    const rows: postgres.JSONValue[] = [];
    const pairs: postgres.JSONValue[] = [];
    const failed: string[] = [];
    for (const target of mine) {
      let maths: { outcome: string; findings: MathsFinding[] } =
        known.get(target.id) ?? (await mathsCheck(checker, target.type, target.body));
      const earlier = settled.get(target.id);
      if (earlier && unsettled(maths)) {
        maths = { outcome: earlier.maths_outcome, findings: earlier.maths_findings };
      }
      if (maths.outcome === "failed") failed.push(target.id);
      rows.push({
        item_version_id: target.id,
        maths_outcome: maths.outcome,
        maths_findings: maths.findings,
        terms: termsOf(context, target.item_id, target.body),
        checked_at: now.toISOString(),
      });
      for (const pair of pairsOf(context, target.item_id, target.type, target.body)) {
        const [low, high] = target.id < pair.other ? [target.id, pair.other] : [pair.other, target.id];
        pairs.push({
          version_id: low!,
          other_version_id: high!,
          kind: pair.kind,
          similarity: pair.similarity,
        });
      }
    }

    await sql.begin(async (tx) => {
      await tx`
        delete from item_duplicate
        where version_id in ${tx(ids)} or other_version_id in ${tx(ids)}
      `;
      await tx`
        insert into item_check (item_version_id, maths_outcome, maths_findings,
          terms, checked_at)
        select item_version_id, maths_outcome, maths_findings, terms, checked_at
        from jsonb_to_recordset(${tx.json(rows)}) as fresh(item_version_id uuid,
          maths_outcome text, maths_findings jsonb, terms jsonb, checked_at timestamptz)
        on conflict (item_version_id) do update
        set maths_outcome = excluded.maths_outcome,
          maths_findings = excluded.maths_findings,
          terms = excluded.terms, checked_at = excluded.checked_at
      `;
      if (pairs.length > 0) {
        await tx`
          insert into item_duplicate (version_id, other_version_id, kind, similarity)
          select version_id, other_version_id, kind, similarity
          from jsonb_to_recordset(${tx.json(pairs)}) as fresh(version_id uuid,
            other_version_id uuid, kind text, similarity double precision)
          on conflict do nothing
        `;
      }
    });

    // A failed verdict on the version students receive: the item is pulled,
    // by no one, as after repeated flags, and waits for a reviewer.
    if (failed.length > 0) {
      const served = await sql<{ item_id: string }[]>`
        select version.item_id from content_item_version version
        where version.id in ${sql(failed)} and version.status = 'approved'
          and not exists (
            select 1 from content_item_version newer
            where newer.item_id = version.item_id and newer.status = 'approved'
              and newer.version > version.version
          )
      `;
      for (const row of served) {
        await withdrawItemById(sql, {
          itemId: row.item_id,
          reason: HELD_AFTER_APPROVAL,
          actor: null,
          at: now,
        });
      }
    }
  }
}

/** A version no check has settled yet: it cannot be approved. */
const PENDING: Omit<ItemChecks, "duplicates"> = {
  checkedAt: null,
  maths: { outcome: "pending", findings: [] },
  terms: [],
  held: false,
};

/** The pairs that still count, seen from each of the versions named. */
const livePairs = (sql: Sql | TransactionSql, versionIds: string[]) => sql<
  {
    mine: string;
    kind: "duplicate" | "near-duplicate";
    similarity: number;
    item_id: string;
    ref: string;
    withdrawn: boolean;
  }[]
>`
  select pair.mine, pair.kind, pair.similarity, item.id as item_id, item.ref,
    item.withdrawn_at is not null as withdrawn
  from (
    select version_id as mine, other_version_id as theirs, kind, similarity
    from item_duplicate where version_id in ${sql(versionIds)}
    union all
    select other_version_id, version_id, kind, similarity
    from item_duplicate where other_version_id in ${sql(versionIds)}
  ) pair
  join content_item_version other on other.id = pair.theirs
  join content_item item on item.id = other.item_id
  where other.status in ('pending', 'approved')
    and not exists (
      select 1 from content_item_version newer
      where newer.item_id = other.item_id and newer.version > other.version
    )
  order by item.ref
`;

/** What the checks found on each version, as a reviewer reads it. */
export async function checksFor(
  sql: Sql | TransactionSql,
  versionIds: string[],
): Promise<Map<string, ItemChecks>> {
  const found = new Map<string, ItemChecks>();
  if (versionIds.length === 0) return found;
  const rows = await sql<
    {
      item_version_id: string;
      maths_outcome: ItemChecks["maths"]["outcome"];
      maths_findings: MathsFinding[];
      terms: ItemChecks["terms"];
      checked_at: Date | null;
    }[]
  >`select * from item_check where item_version_id in ${sql(versionIds)}`;
  const pairs = await livePairs(sql, versionIds);
  const stored = new Map(rows.map((row) => [row.item_version_id, row]));
  for (const id of versionIds) {
    const row = stored.get(id);
    found.set(id, {
      ...(row && row.maths_outcome !== "pending"
        ? {
            checkedAt: row.checked_at,
            maths: { outcome: row.maths_outcome, findings: row.maths_findings },
            terms: row.terms,
            held: row.maths_outcome === "failed",
          }
        : PENDING),
      duplicates: pairs
        .filter((pair) => pair.mine === id)
        .map(({ item_id, ref, kind, similarity: alike, withdrawn }) => ({
          itemId: item_id,
          ref,
          kind,
          similarity: alike,
          withdrawn,
        })),
    });
  }
  return found;
}

export function itemCheckOperations(deps: AppDeps): ItemCheckOperations {
  const { sql, clock } = deps;
  return {
    async rerunItemChecks(sessionToken, target) {
      const reviewer = await staffFor({ sql, clock }, sessionToken, "reviewer");
      if (typeof reviewer === "string") return { ok: false, reason: reviewer };
      const untrusted: unknown = target;
      if (!isRecord(untrusted)) return { ok: false, reason: "not-found" };
      const { itemId, programmeId } = untrusted;

      if (typeof itemId === "string") {
        if (!isUuid(itemId)) return { ok: false, reason: "not-found" };
        const [latest] = await sql<{ id: string }[]>`
          select id from content_item_version
          where item_id = ${itemId} order by version desc limit 1
        `;
        if (!latest) return { ok: false, reason: "not-found" };
        await runChecks(deps, [latest.id]);
        return { ok: true, checked: 1 };
      }

      if (typeof programmeId !== "string" || !isUuid(programmeId)) {
        return { ok: false, reason: "not-found" };
      }
      const [programme] = await sql<{ id: string }[]>`
        select id from programme_version where id = ${programmeId}
      `;
      if (!programme) return { ok: false, reason: "not-found" };
      // The drafts still waiting that no check has settled: never run, cut
      // short, or left without a verdict.
      const waiting = await sql<{ id: string }[]>`
        select latest.id
        from content_item item
        join lateral (
          select id, status from content_item_version
          where item_id = item.id order by version desc limit 1
        ) latest on true
        left join item_check on item_check.item_version_id = latest.id
        where item.programme_version_id = ${programmeId}
          and latest.status = 'pending'
          and (item_check.item_version_id is null
            or item_check.maths_outcome in ('pending', 'not-checked'))
      `;
      await runChecks(deps, waiting.map((row) => row.id));
      return { ok: true, checked: waiting.length };
    },
  };
}
