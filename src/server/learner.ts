import type { Sql } from "postgres";
import { accountForSession } from "./accounts.ts";
import type {
  App,
  AppDeps,
  NodeProgress,
  NodeState,
  NodeType,
  SubjectProgress,
} from "./app.ts";
import { ANSWERED_TYPES, servedVersions, type ServedScope } from "./content.ts";
import { examsOfSession } from "./exam-spec.ts";
import { daysBetween, parisDay } from "./paris.ts";
import { versionsFollowed } from "./programme.ts";
import { dueServed } from "./review-schedule.ts";

type LearnerOperations = Pick<App, "progress">;

/** What the learner model knows of one node, for one student. */
export type LearnerNode = Omit<NodeProgress, "examinable"> & {
  parentId: string | null;
  unassistedMastery: number;
  attempts: number;
  id: string;
  code: string;
  type: NodeType;
  programmeId: string;
};

/** What one graded answer says, as the formula reads it. */
export type Evidence = {
  correct: boolean;
  hintLevel: number;
  assisted: boolean;
  solutionRevealed: boolean;
};

export type Estimate = {
  /** From 0 to 1; 0.5 while nothing is known. */
  mastery: number;
  /** From 0 to 1: the spread of the estimate, 1 while nothing is known. */
  uncertainty: number;
  /** Mastery over the answers given without a hint or a revealed solution. */
  unassistedMastery: number;
  /** The highest unassisted mastery has stood after any answer so far. */
  peakUnassistedMastery: number;
  /** How many answers the estimate rests on, assisted ones included. */
  attempts: number;
};

/** What is kept of earlier answers each time a new one arrives. */
const FORGETTING = 0.9;

const isUnassisted = (event: Evidence) =>
  event.hintLevel === 0 && !event.assisted && !event.solutionRevealed;

/**
 * PROVISIONAL FORMULA, to be replaced after the alpha. Nothing outside this
 * function knows it: callers read the estimate and never the arithmetic.
 *
 * A Beta estimate with a uniform prior (alpha 1, beta 1), over the answers
 * oldest first. Before each answer, what earlier answers added to alpha and
 * to beta is multiplied by 0.9, so that recent answers weigh more. Then an
 * error adds 1 to beta, whatever help was given; a correct answer adds 1 to
 * alpha, 0.5 after a hint, and nothing after a revealed solution.
 * Mastery is the mean, alpha / (alpha + beta); uncertainty is the standard
 * deviation, scaled so that the prior gives 1.
 */
export function estimate(events: Evidence[]): Estimate {
  const beta = (answers: Evidence[]) => {
    let alpha = 1;
    let beta = 1;
    let peak = 0;
    for (const event of answers) {
      alpha = 1 + (alpha - 1) * FORGETTING;
      beta = 1 + (beta - 1) * FORGETTING;
      if (!event.correct) beta += 1;
      else if (event.solutionRevealed) alpha += 0;
      else if (event.hintLevel > 0 || event.assisted) alpha += 0.5;
      else alpha += 1;
      peak = Math.max(peak, alpha / (alpha + beta));
    }
    const total = alpha + beta;
    const variance = (alpha * beta) / (total * total * (total + 1));
    // The uniform prior has variance 1/12.
    return { mean: alpha / total, spread: Math.sqrt(12 * variance), peak };
  };
  const all = beta(events);
  const unassisted = beta(events.filter(isUnassisted));
  return {
    mastery: all.mean,
    uncertainty: all.spread,
    unassistedMastery: unassisted.mean,
    peakUnassistedMastery: unassisted.peak,
    attempts: events.length,
  };
}

/** Unassisted mastery from which a node is solid and unlocks its dependents. */
const SOLID = 0.8;

/** The state the map shows for a node. A review that is due comes first. */
export function stateOf(
  estimated: Pick<Estimate, "unassistedMastery" | "attempts">,
  reviewDue: boolean,
): NodeState {
  if (reviewDue) return "due";
  if (estimated.attempts === 0) return "untouched";
  return estimated.unassistedMastery >= SOLID ? "solid" : "shaky";
}

type NodeRow = {
  id: string;
  parent_id: string | null;
  programme_version_id: string;
  code: string;
  type: NodeType;
};

/** Some nodes of the programme tree, by id. */
type Tree = Map<string, NodeRow>;

/** The node and the nodes above it, as far as the tree holds them. */
function* upFrom(tree: Tree, id: string): Generator<NodeRow> {
  for (
    let node = tree.get(id);
    node;
    node = node.parent_id ? tree.get(node.parent_id) : undefined
  ) {
    yield node;
  }
}

/**
 * Server-internal. The answers of one student that count as evidence: only
 * the first answer to an item on a calendar day in Paris. Answering the same
 * question again that day is practice, and would otherwise inflate what is
 * measured. The one selection the mastery formula and the calibration table
 * both read; use it as a subquery. Of two answers written at the same
 * instant, the first written is the first: events are ordered by
 * (created_at, seq), never by their random ids.
 */
export const firstAnswersOfDay = (sql: Sql, accountId: string) => sql`
  select distinct on (
      event.item_id,
      (event.created_at at time zone 'Europe/Paris')::date
    ) event.id, event.item_id, event.correct, event.confidence,
    event.hint_level, event.assisted, event.solution_revealed,
    event.created_at, event.seq
  from learning_event event
  where event.account_id = ${accountId}
  order by event.item_id,
    (event.created_at at time zone 'Europe/Paris')::date,
    event.created_at, event.seq
`;

/**
 * The answers that count for each node of the tree, oldest first. An answer
 * counts for the node its item is tagged to and for every node above it: a
 * chapter gathers its notions. The one place that reads learning events for
 * the formula.
 */
async function evidenceOn(
  sql: Sql,
  accountId: string,
  tree: Tree,
): Promise<Map<string, Evidence[]>> {
  const evidence = new Map<string, Evidence[]>();
  if (tree.size === 0) return evidence;
  // One row per answer and node the answered item is tagged to.
  const answers = await sql<
    {
      event_id: string;
      node_id: string;
      correct: boolean;
      hint_level: number;
      assisted: boolean;
      solution_revealed: boolean;
    }[]
  >`
    with evidence as (${firstAnswersOfDay(sql, accountId)})
    select event.id as event_id, tag.node_id, event.correct,
      event.hint_level, event.assisted, event.solution_revealed
    from evidence event
    join content_item_node tag on tag.item_id = event.item_id
    where tag.node_id in ${sql([...tree.keys()])}
    order by event.created_at, event.seq
  `;
  // The last answer counted for each node. Rows come answer by answer, so
  // this is enough to count an answer once where two of its tags meet.
  const lastCounted = new Map<string, string>();
  for (const row of answers) {
    const event: Evidence = {
      correct: row.correct,
      hintLevel: row.hint_level,
      assisted: row.assisted,
      solutionRevealed: row.solution_revealed,
    };
    for (const node of upFrom(tree, row.node_id)) {
      if (lastCounted.get(node.id) === row.event_id) continue;
      lastCounted.set(node.id, row.event_id);
      const list = evidence.get(node.id) ?? [];
      list.push(event);
      evidence.set(node.id, list);
    }
  }
  return evidence;
}

/**
 * The nodes of the tree that can be measured: those with, on them or beneath
 * them, a question the student could be served and answer now.
 */
async function measurableIn(
  sql: Sql,
  tree: Tree,
  scope: ServedScope,
): Promise<Set<string>> {
  const measurable = new Set<string>();
  const items = (await servedVersions(sql, scope))
    .filter((row) => ANSWERED_TYPES.includes(row.type))
    .map((row) => row.item_id);
  if (items.length === 0) return measurable;
  const tags = await sql<{ node_id: string }[]>`
    select distinct node_id from content_item_node where item_id in ${sql(items)}
  `;
  for (const tag of tags) {
    for (const node of upFrom(tree, tag.node_id)) measurable.add(node.id);
  }
  return measurable;
}

type Blocker = { code: string; wording: string };

type Link = {
  node_id: string;
  requires_node_id: string;
  required_version: string;
  code: string;
  wording: string;
};

/** The prerequisite links of the given nodes, in the order of the required codes. */
async function linksOf(sql: Sql, nodeIds: string[]): Promise<Link[]> {
  if (nodeIds.length === 0) return [];
  return sql<Link[]>`
    select prerequisite.node_id, prerequisite.requires_node_id,
      required.programme_version_id as required_version,
      required.code, required.wording
    from prerequisite
    join node required on required.id = prerequisite.requires_node_id
    where prerequisite.node_id in ${sql(nodeIds)}
    order by required.code
  `;
}

/**
 * Whether a prerequisite no longer holds its dependents back.
 *
 * - A node of a programme the student does not follow, such as Première,
 *   cannot be measured: it counts as passed.
 * - So does a node with no question to serve, on it or beneath it.
 * - Otherwise it has passed once unassisted mastery has reached the threshold
 *   at any point in the student's history. Unlocking is one-way: a later
 *   error makes the prerequisite shaky again and locks nothing back.
 */
function hasPassed(
  link: Link,
  followed: string[],
  measurable: Set<string>,
  evidence: Map<string, Evidence[]>,
): boolean {
  if (!followed.includes(link.required_version)) return true;
  if (!measurable.has(link.requires_node_id)) return true;
  const events = evidence.get(link.requires_node_id) ?? [];
  return estimate(events).peakUnassistedMastery >= SOLID;
}

/** The prerequisites of each node that still hold it back. */
function unmetBy(
  links: Link[],
  passed: (link: Link) => boolean,
): Map<string, Blocker[]> {
  const unmet = new Map<string, Blocker[]>();
  for (const link of links) {
    if (passed(link)) continue;
    const list = unmet.get(link.node_id) ?? [];
    list.push({ code: link.code, wording: link.wording });
    unmet.set(link.node_id, list);
  }
  return unmet;
}

/**
 * What locks a node: its own unmet prerequisites and, since a lock is
 * inherited, those of every node above it, the highest first.
 */
function blockersOf(
  tree: Tree,
  unmet: Map<string, Blocker[]>,
  id: string,
): Blocker[] {
  const blockers: Blocker[] = [];
  for (const node of [...upFrom(tree, id)].reverse()) {
    for (const blocker of unmet.get(node.id) ?? []) {
      if (!blockers.some((other) => other.code === blocker.code)) {
        blockers.push(blocker);
      }
    }
  }
  return blockers;
}

const treeOf = (rows: NodeRow[]): Tree => new Map(rows.map((row) => [row.id, row]));

/**
 * Server-internal. The learner model's reading of every node of the given
 * programme versions, for one student, by node id. It reads the student's
 * whole history on those versions: for the map, not for each question served.
 * `dueNodeIds` names the nodes tagged by an item whose review is due.
 */
export async function learnerNodes(
  sql: Sql,
  accountId: string,
  versionIds: string[],
  dueNodeIds: Iterable<string> = [],
): Promise<Map<string, LearnerNode>> {
  const result = new Map<string, LearnerNode>();
  if (versionIds.length === 0) return result;
  const tree = treeOf(
    await sql<NodeRow[]>`
      select id, parent_id, programme_version_id, code, type
      from node where programme_version_id in ${sql(versionIds)}
      order by programme_version_id, position
    `,
  );
  if (tree.size === 0) return result;
  const ids = [...tree.keys()];
  const evidence = await evidenceOn(sql, accountId, tree);
  const links = await linksOf(sql, ids);
  const measurable = links.some((link) => tree.has(link.requires_node_id))
    ? await measurableIn(sql, tree, { versions: versionIds })
    : new Set<string>();
  const unmet = unmetBy(links, (link) =>
    hasPassed(link, versionIds, measurable, evidence),
  );
  // A review due on a notion shows on its chapter and its theme too.
  const due = new Set<string>();
  for (const id of dueNodeIds) {
    for (const node of upFrom(tree, id)) due.add(node.id);
  }
  for (const node of tree.values()) {
    const estimated = estimate(evidence.get(node.id) ?? []);
    const lockedBy = blockersOf(tree, unmet, node.id);
    result.set(node.id, {
      id: node.id,
      parentId: node.parent_id,
      code: node.code,
      type: node.type,
      programmeId: node.programme_version_id,
      state: stateOf(estimated, due.has(node.id)),
      mastery: estimated.mastery,
      uncertainty: estimated.uncertainty,
      unassistedMastery: estimated.unassistedMastery,
      attempts: estimated.attempts,
      locked: lockedBy.length > 0,
      lockedBy,
    });
  }
  return result;
}

/**
 * Server-internal. Whether each of the given nodes is locked for the student,
 * for those that belong to a programme version they follow.
 *
 * This runs each time a question is served, so it reads only what a lock
 * depends on: the nodes and those above them, their prerequisites, and the
 * student's answers beneath those prerequisites. The answers go through the
 * same selection and the same formula as the map.
 */
export async function lockedNodes(
  sql: Sql,
  accountId: string,
  versionIds: string[],
  nodeIds: string[],
): Promise<Map<string, boolean>> {
  const locked = new Map<string, boolean>();
  if (versionIds.length === 0 || nodeIds.length === 0) return locked;
  // The nodes and every node above them.
  const chain = treeOf(
    await sql<NodeRow[]>`
      with recursive up as (
        select id, parent_id, programme_version_id, code, type from node
        where id in ${sql(nodeIds)}
          and programme_version_id in ${sql(versionIds)}
        union
        select parent.id, parent.parent_id, parent.programme_version_id,
          parent.code, parent.type
        from node parent join up on up.parent_id = parent.id
      )
      select * from up
    `,
  );
  const links = await linksOf(sql, [...chain.keys()]);
  const required = [
    ...new Set(
      links
        .filter((link) => versionIds.includes(link.required_version))
        .map((link) => link.requires_node_id),
    ),
  ];
  let measurable = new Set<string>();
  let evidence = new Map<string, Evidence[]>();
  if (required.length > 0) {
    // The prerequisites and everything beneath them.
    const beneath = treeOf(
      await sql<NodeRow[]>`
        with recursive under as (
          select id, parent_id, programme_version_id, code, type from node
          where id in ${sql(required)}
          union
          select node.id, node.parent_id, node.programme_version_id,
            node.code, node.type
          from node join under on node.parent_id = under.id
        )
        select * from under
      `,
    );
    measurable = await measurableIn(sql, beneath, { under: [...beneath.keys()] });
    evidence = await evidenceOn(sql, accountId, beneath);
  }
  const unmet = unmetBy(links, (link) =>
    hasPassed(link, versionIds, measurable, evidence),
  );
  for (const id of nodeIds) {
    if (chain.has(id)) locked.set(id, blockersOf(chain, unmet, id).length > 0);
  }
  return locked;
}

/**
 * Server-internal. Among the given items, those the student may not practise
 * yet: every node they are tagged to is locked.
 */
export async function lockedItems(
  sql: Sql,
  accountId: string,
  versionIds: string[],
  itemIds: string[],
): Promise<Set<string>> {
  if (itemIds.length === 0) return new Set();
  const tags = await sql<{ item_id: string; node_id: string }[]>`
    select item_id, node_id from content_item_node
    where item_id in ${sql(itemIds)}
  `;
  const locked = await lockedNodes(
    sql,
    accountId,
    versionIds,
    [...new Set(tags.map((tag) => tag.node_id))],
  );
  // Accepted: an item tagged to an open node and to a locked one is served.
  const open = new Set(
    tags.filter((tag) => locked.get(tag.node_id) === false).map((tag) => tag.item_id),
  );
  return new Set(itemIds.filter((id) => !open.has(id)));
}

/**
 * Calendar days in Paris from today to the date, written `YYYY-MM-DD`: 0 on
 * the day, null once it has passed.
 */
function daysUntil(date: string, now: Date): number | null {
  const days = daysBetween(parisDay(now), date);
  return days >= 0 ? days : null;
}

export function learnerOperations({ sql, clock }: AppDeps): LearnerOperations {
  return {
    async progress(sessionToken) {
      const account = await accountForSession(sql, clock, sessionToken);
      if (!account) return { ok: false, reason: "not-signed-in" };
      if (account.status !== "active" || !account.profile) {
        return { ok: false, reason: "not-active" };
      }
      const now = clock.now();
      const versions = await versionsFollowed(sql, account.profile, now);
      const versionIds = versions.map((version) => version.id);
      // The reviews due are read once, for the map's state and for the count.
      const due = await dueServed(
        sql,
        { id: account.id, sessionYear: account.profile.sessionYear },
        versionIds,
        now,
      );
      const waiting = await lockedItems(
        sql,
        account.id,
        versionIds,
        due.map((row) => row.itemId),
      );
      const nodes = await learnerNodes(
        sql,
        account.id,
        versionIds,
        due.flatMap((row) => row.nodes.map((node) => node.id)),
      );
      const exams = await examsOfSession(
        sql,
        account.profile.sessionYear,
        versions.map((version) => version.subject),
      );
      const subjects = versions.map((version): SubjectProgress => {
        const exam = exams.get(version.subject);
        // What the exam may bear on, when its spec says so for this text.
        const listed = new Set(
          (exam?.examinable ?? []).filter(
            (id) => nodes.get(id)?.programmeId === version.id,
          ),
        );
        const upFrom = function* (id: string) {
          for (
            let node = nodes.get(id);
            node;
            node = node.parentId ? nodes.get(node.parentId) : undefined
          ) {
            yield node;
          }
        };
        // The nodes above a listed one hold examinable content.
        const aboveListed = new Set<string>();
        for (const id of listed) {
          for (const node of upFrom(id)) aboveListed.add(node.id);
        }
        const own: Record<string, NodeProgress> = {};
        let untouchedNotions = 0;
        for (const node of nodes.values()) {
          if (node.programmeId !== version.id) continue;
          const inList =
            listed.size === 0 ||
            [...upFrom(node.id)].some((above) => listed.has(above.id));
          if (node.type === "notion" && node.state === "untouched" && inList) {
            untouchedNotions += 1;
          }
          own[node.code] = {
            state: node.state,
            mastery: node.mastery,
            uncertainty: node.uncertainty,
            locked: node.locked,
            lockedBy: node.lockedBy,
            examinable: inList || aboveListed.has(node.id),
          };
        }
        return {
          subject: version.subject,
          programmeId: version.id,
          coefficient: exam?.coefficient ?? null,
          writtenExamDate: exam?.writtenExamDate ?? null,
          daysToExam: exam?.writtenExamDate
            ? daysUntil(exam.writtenExamDate, now)
            : null,
          untouchedNotions,
          nodes: own,
        };
      });
      // Where the marks are comes first; a subject without a spec comes last.
      subjects.sort(
        (a, b) =>
          (b.coefficient ?? -1) - (a.coefficient ?? -1) ||
          (a.subject < b.subject ? -1 : a.subject > b.subject ? 1 : 0),
      );
      return {
        ok: true,
        sessionYear: account.profile.sessionYear,
        // What the student could not start is not counted.
        reviewsDue: due.length - waiting.size,
        subjects,
      };
    },
  };
}
