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

/** At most this many expressions of a stated answer are compared. */
const MAX_SIDES = 12;

const FORMULA = /\$([^$]+)\$/g;

const plain = (text: string) =>
  text
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

/**
 * A text as the duplicate check compares it: lower case, no accents, no
 * punctuation, single spaces. A formula between dollar signs is kept as one
 * word, without its spaces.
 */
export function normaliseForComparison(text: string): string {
  const words: string[] = [];
  for (const part of text.split(/(\$[^$]+\$)/)) {
    if (/^\$[^$]+\$$/.test(part)) {
      words.push(part.replace(/\s+/g, ""));
    } else {
      const cleaned = plain(part);
      if (cleaned !== "") words.push(cleaned);
    }
  }
  return words.join(" ");
}

/**
 * How alike two texts are, from 0 to 1: the number of distinct words they
 * share over the number of distinct words in either (Jaccard), after
 * `normaliseForComparison`.
 */
export function similarity(a: string, b: string): number {
  const words = (text: string) =>
    new Set(normaliseForComparison(text).split(" ").filter(Boolean));
  const [first, second] = [words(a), words(b)];
  const union = new Set([...first, ...second]).size;
  if (union === 0) return 0;
  let shared = 0;
  for (const word of first) if (second.has(word)) shared += 1;
  return shared / union;
}

/**
 * A LaTeX formula rewritten in the maths checker's keypad syntax, as far as
 * simple rules go: fractions, roots, powers, products, the decimal comma,
 * infinity. What the rules do not know is left as it is, and the checker
 * then calls the result unparseable.
 */
export function toCheckerSyntax(latex: string): string {
  let text = latex
    .replace(/\{,\}/g, ".")
    .replace(/\\[dt]frac/g, "\\frac")
    .replace(/\\(?:mathrm|text|operatorname)\{e\}/g, "e")
    .replace(/\\(?:left|right|displaystyle)(?![a-zA-Z])/g, "")
    .replace(/\\[,;:! ]/g, "")
    .replace(/\\(?:times|cdot)(?![a-zA-Z])/g, "*")
    .replace(/\\div(?![a-zA-Z])/g, "/")
    .replace(/\\infty(?![a-zA-Z])/g, "inf")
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

/**
 * The expressions a stated answer may carry its value in: each formula of
 * the text, cut at `=` and at `\to`, in the checker's syntax. The last one
 * written comes first.
 */
function sidesOf(text: string): string[] {
  const sides: string[] = [];
  for (const [, formula] of text.matchAll(FORMULA)) {
    for (const side of formula!.split(/=|\\to(?![a-zA-Z])/)) {
      const converted = toCheckerSyntax(side);
      if (converted !== "") sides.push(converted);
    }
  }
  return [...new Set(sides.reverse())].slice(0, MAX_SIDES);
}

/** The formula a choice consists of, in the checker's syntax, or null. */
function loneFormula(choice: string): string | null {
  const match = /^\$([^$]+)\$\s*[.;,]?$/.exec(choice.trim());
  if (!match) return null;
  const converted = toCheckerSyntax(match[1]!);
  return converted === "" ? null : converted;
}

/**
 * The checker for one run of checks. After the first "unavailable" it asks
 * the service nothing more: a batch of two thousand items must not wait on
 * a service that is down. A pair is asked once.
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
      if (outcome === "unavailable") down = true;
      else asked.set(key, outcome);
      return outcome;
    },
  };
}

type MathsCheck = ItemChecks["maths"];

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

/**
 * What the maths checker can recompute on one body.
 *
 * - A short answer graded as maths: the expected expression must be one the
 *   checker reads, and one of the formulas of the stated answer must equal
 *   it.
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
    let different: string | null = null;
    let unknown = false;
    for (const side of sidesOf(body.answer)) {
      const outcome = await checker.check(side, expected);
      if (outcome === "equivalent") return verdict(true, findings);
      if (noVerdict(outcome)) unknown = true;
      else if (outcome === "different") different ??= side;
    }
    findings.push(
      unknown
        ? { where: "answer", kind: "no-verdict", expected }
        : different !== null
          ? { where: "answer", kind: "disagreement", expected, stated: different }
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

/** Every text of a body, formulas removed: what the terms check reads. */
function proseOf(value: unknown): string {
  if (typeof value === "string") return value.replace(FORMULA, " ");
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

const wordsOf = (text: string) => plain(text.replace(FORMULA, " ")).split(" ").filter(Boolean);

type NodeRow = {
  id: string;
  parent_id: string | null;
  type: NodeType;
  code: string;
  wording: string;
};

export type Chapter = { id: string; code: string; wording: string };

/**
 * The chapters of a programme tree: every node of type `chapter`, and every
 * top-level node that has no chapter beneath it, which then stands as one
 * chapter itself. In the order of their codes.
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
  const withChapter = new Set<string>();
  for (const node of nodes) {
    if (node.type !== "chapter") continue;
    withChapter.add(node.id);
    for (const above of ancestorsOf(node.id)) withChapter.add(above.id);
  }
  const isChapter = (node: NodeRow) =>
    node.type === "chapter" || (node.parent_id === null && !withChapter.has(node.id));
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
  /** The nodes of a chapter: itself and everything beneath it. */
  const within = (chapterId: string) =>
    nodes.filter((node) => chapterOf(node.id) === chapterId);

  return { chapters, chapterOf, within, ancestorsOf };
}

/** The nodes of one programme version, for `chapterTree`. */
export const programmeNodes = (sql: Sql | TransactionSql, programmeId: string) =>
  sql<NodeRow[]>`
    select id, parent_id, type, code, wording from node
    where programme_version_id = ${programmeId}
  `;

type CheckDeps = Pick<AppDeps, "sql" | "clock" | "mathsChecker">;

/**
 * Runs the checks on the versions named and stores what they find,
 * replacing earlier results. `known` carries a maths result already worked
 * out for a version. Call outside a transaction: the maths checker is a
 * network service.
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
    const peers = await sql<
      { id: string; item_id: string; status: ItemStatus; body: ItemBody; type: ItemType }[]
    >`
      select distinct on (item.id) version.id, version.item_id, version.status,
        version.body, item.type
      from content_item item
      join content_item_version version on version.item_id = item.id
      where item.programme_version_id = ${programmeId}
      order by item.id, version.version desc
    `;

    const chaptersOfItem = new Map<string, Set<string>>();
    for (const tag of tags) {
      const chapter = tree.chapterOf(tag.node_id);
      if (chapter === null) continue;
      chaptersOfItem.set(tag.item_id, (chaptersOfItem.get(tag.item_id) ?? new Set()).add(chapter));
    }
    // What each chapter says: its own wording, and with the wording above
    // it and of its prerequisites, its vocabulary.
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
          ].join(" . "),
        ),
      );
    }

    const questions = new Map(
      peers.map((peer) => [peer.id, questionOf(peer.type, peer.body)]),
    );
    const results: {
      id: string;
      maths: MathsCheck;
      terms: ItemChecks["terms"];
      pairs: { other: string; kind: "duplicate" | "near-duplicate"; similarity: number }[];
    }[] = [];
    for (const target of mine) {
      const chapters = [...(chaptersOfItem.get(target.item_id) ?? [])];

      const words = wordsOf(proseOf(target.body));
      const terms: ItemChecks["terms"] = [];
      for (const term of PROGRAMME_TERMS) {
        const inWords = (list: string[]) => term.stems.some((stem) => carries(list, stem));
        if (!inWords(words)) continue;
        if (chapters.length === 0) continue;
        if (chapters.some((chapter) => inWords(vocabulary.get(chapter) ?? []))) continue;
        if (term.scope === "beyond") {
          terms.push({ term: term.label, chapter: null });
          continue;
        }
        const elsewhere = tree.chapters.find(
          (chapter) => !chapters.includes(chapter.id) && inWords(own.get(chapter.id) ?? []),
        );
        if (elsewhere) {
          terms.push({
            term: term.label,
            chapter: { code: elsewhere.code, wording: elsewhere.wording },
          });
        }
      }

      const question = questionOf(target.type, target.body);
      const normalised = normaliseForComparison(question);
      const pairs: (typeof results)[number]["pairs"] = [];
      for (const peer of peers) {
        if (
          peer.item_id === target.item_id ||
          peer.type !== target.type ||
          (peer.status !== "pending" && peer.status !== "approved") ||
          !chapters.some((chapter) => chaptersOfItem.get(peer.item_id)?.has(chapter))
        ) {
          continue;
        }
        const other = questions.get(peer.id)!;
        if (normalised !== "" && normaliseForComparison(other) === normalised) {
          pairs.push({ other: peer.id, kind: "duplicate", similarity: 1 });
          continue;
        }
        const alike = similarity(question, other);
        if (alike >= NEAR_DUPLICATE_THRESHOLD) {
          pairs.push({ other: peer.id, kind: "near-duplicate", similarity: alike });
        }
      }

      results.push({
        id: target.id,
        maths: known.get(target.id) ?? (await mathsCheck(checker, target.type, target.body)),
        terms,
        pairs,
      });
    }

    const now = clock.now();
    const ids = mine.map((row) => row.id);
    await sql.begin(async (tx) => {
      await tx`
        delete from item_duplicate
        where version_id in ${tx(ids)} or other_version_id in ${tx(ids)}
      `;
      for (const result of results) {
        await tx`
          insert into item_check (item_version_id, maths_outcome, maths_findings,
            terms, checked_at)
          values (${result.id}, ${result.maths.outcome},
            ${tx.json(result.maths.findings as postgres.JSONValue)},
            ${tx.json(result.terms as postgres.JSONValue)}, ${now})
          on conflict (item_version_id) do update
          set maths_outcome = excluded.maths_outcome,
            maths_findings = excluded.maths_findings,
            terms = excluded.terms, checked_at = excluded.checked_at
        `;
        for (const pair of result.pairs) {
          const [low, high] = result.id < pair.other
            ? [result.id, pair.other]
            : [pair.other, result.id];
          await tx`
            insert into item_duplicate (version_id, other_version_id, kind, similarity)
            values (${low}, ${high}, ${pair.kind}, ${pair.similarity})
            on conflict do nothing
          `;
        }
      }
    });
  }
}

const UNCHECKED: ItemChecks = {
  checkedAt: null,
  maths: { outcome: "not-checked", findings: [] },
  duplicates: [],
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
  }[]
>`
  select pair.mine, pair.kind, pair.similarity, item.id as item_id, item.ref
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
      checked_at: Date;
    }[]
  >`select * from item_check where item_version_id in ${sql(versionIds)}`;
  const pairs = await livePairs(sql, versionIds);
  const stored = new Map(rows.map((row) => [row.item_version_id, row]));
  for (const id of versionIds) {
    const row = stored.get(id);
    found.set(id, {
      ...(row
        ? {
            checkedAt: row.checked_at,
            maths: { outcome: row.maths_outcome, findings: row.maths_findings },
            terms: row.terms,
            held: row.maths_outcome === "failed",
          }
        : UNCHECKED),
      duplicates: pairs
        .filter((pair) => pair.mine === id)
        .map(({ item_id, ref, kind, similarity: alike }) => ({
          itemId: item_id,
          ref,
          kind,
          similarity: alike,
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
      // The drafts still waiting that no check has settled.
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
            or item_check.maths_outcome = 'not-checked')
      `;
      await runChecks(deps, waiting.map((row) => row.id));
      return { ok: true, checked: waiting.length };
    },
  };
}
