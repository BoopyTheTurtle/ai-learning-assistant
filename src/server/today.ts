import type { Sql, TransactionSql } from "postgres";
import { accountForSession } from "./accounts.ts";
import { openCheckpointOf } from "./checkpoint-gate.ts";
import type {
  App,
  AppDeps,
  AttemptView,
  NodeState,
  NodeType,
  PastSession,
  StudentRefusal,
  TodayPhase,
  TodayStep,
} from "./app.ts";
import { ANSWERED_TYPES, servedVersions, type ServedRow } from "./content.ts";
import { examsOfSession } from "./exam-spec.ts";
import { learnerNodes, lockedItems } from "./learner.ts";
import { parisDay } from "./paris.ts";
import {
  answerInputOf,
  attemptStore,
  attemptViewOf,
  type Student,
} from "./practice.ts";
import { isRecord, versionsFollowed, type VersionRow } from "./programme.ts";
import { effectiveSchedule } from "./review-schedule.ts";

// The session composer: builds the Today session and follows the student
// through it. The composing rules sit in `composeSession`, a pure function of
// plain data; the operations gather that data and keep the session.

/** The item types a session asks: those the quiz engine grades. */
export type SessionItemType = "recall" | "short-answer" | "qcm";

export type PlanStep = {
  phase: TodayPhase;
  itemId: string;
  /** The time the step is expected to take. */
  seconds: number;
};

/** A session's plan, as it is composed and as it is stored. */
export type Plan = {
  version: 1;
  /**
   * True when the student had answered nothing that could be asked again
   * when the plan was composed: no opening recall was possible.
   */
  noPriorAnswers: boolean;
  steps: PlanStep[];
};

export type ComposeInput = {
  now: Date;
  /** The items the serving gate would give the student, of the asked types. */
  items: {
    id: string;
    /** Orders items where nothing else does. */
    ref: string;
    type: SessionItemType;
    /** True when every node the item is tagged to is locked. */
    locked: boolean;
    /** The chapter the item sits in: one of `nodes`. */
    chapterId: string;
    /** The nodes the item is tagged to. */
    nodeIds: string[];
    /** The date its review is held to; null when never answered. */
    dueAt: Date | null;
    lastAnsweredAt: Date | null;
  }[];
  /** The nodes of the programmes the student follows. */
  nodes: {
    id: string;
    programmeId: string;
    /** The place in the programme's order: a theme, its chapters, their children. */
    order: number;
    type: NodeType;
    state: NodeState;
    locked: boolean;
    /** False when the exam of the student's session does not bear on it. */
    examinable: boolean;
  }[];
  programmes: {
    id: string;
    subject: string;
    coefficient: number | null;
    /** When a session last planned a `new` step in it; null when never. */
    lastNewAt: Date | null;
  }[];
  /** The student's past answering times in milliseconds, by item type. */
  durations: Partial<Record<SessionItemType, number[]>>;
};

type Item = ComposeInput["items"][number];
type PlanNode = ComposeInput["nodes"][number];

/** The longest a session is sized to, and the length it is extended to. */
const BUDGET_SECONDS = 20 * 60;
const MINIMUM_SECONDS = 15 * 60;
const OPENING_SIZE = 5;
/** The questions of the new node that are in whatever the reviews take. */
const NEW_RESERVED = 2;
const NEW_ITEMS = 4;

/** What a step takes while the student's own times are too few to tell. */
const DEFAULT_SECONDS: Record<SessionItemType, number> = {
  recall: 45,
  qcm: 60,
  "short-answer": 90,
};
/** How many past answers of a type make its median worth using. */
const ENOUGH_TIMINGS = 3;
/** An attempt left open for hours says nothing of the time a question takes. */
const LONGEST_STEP_SECONDS = 300;

/**
 * The time one step of a type should take this student: the median of their
 * past answers of that type, or a default while there are fewer than three.
 */
export function estimateSeconds(
  type: SessionItemType,
  durations: ComposeInput["durations"],
): number {
  const past = [...(durations[type] ?? [])].sort((a, b) => a - b);
  if (past.length < ENOUGH_TIMINGS) return DEFAULT_SECONDS[type];
  const middle = past.length / 2;
  const median =
    past.length % 2 === 1
      ? past[Math.floor(middle)]!
      : (past[middle - 1]! + past[middle]!) / 2;
  return Math.min(Math.max(Math.round(median / 1000), 1), LONGEST_STEP_SECONDS);
}

const byText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

const isAnswered = (item: Item) => item.lastAnsweredAt !== null;

/** The answered items whose review has come, the oldest due date first. */
function dueItems(answered: Item[], now: Date): Item[] {
  return answered
    .filter((item) => item.dueAt !== null && item.dueAt.getTime() <= now.getTime())
    .sort((a, b) => a.dueAt!.getTime() - b.dueAt!.getTime());
}

/** Answered items, the one not seen for the longest first. */
const longestUnseenFirst = (items: Item[]) =>
  [...items].sort((a, b) => a.lastAnsweredAt!.getTime() - b.lastAnsweredAt!.getTime());

/**
 * The opening retrieval: up to five items the student has answered before,
 * those due first, then those not seen for the longest. Never unseen
 * material: with one or two answered items it is those one or two.
 */
function openingOf(answered: Item[], due: Item[]): Item[] {
  const others = longestUnseenFirst(answered.filter((item) => !due.includes(item)));
  return [...due, ...others].slice(0, OPENING_SIZE);
}

/**
 * The nodes whose unseen questions may be introduced, in programme order,
 * each with those questions: unlocked, and within what the exam bears on.
 */
function introducible(nodes: PlanNode[], usable: Item[]) {
  const unseen = usable.filter((item) => !isAnswered(item));
  return nodes
    .filter((node) => !node.locked && node.examinable)
    .map((node) => ({
      node,
      started: node.state !== "untouched",
      items: unseen.filter((item) => item.nodeIds.includes(node.id)),
    }))
    .filter((entry) => entry.items.length > 0);
}

/**
 * The node of the `new` phase. In each subject: the first node the student
 * has started that still has unseen questions, so that what was started is
 * finished; failing that, the first untouched node. Across subjects: the one
 * whose last new notion is oldest, a subject never started before all; on a
 * tie, the highest exam coefficient.
 */
function newNodeOf(
  candidates: ReturnType<typeof introducible>,
  programmes: ComposeInput["programmes"],
) {
  const turn = (programme: ComposeInput["programmes"][number]) =>
    programme.lastNewAt?.getTime() ?? Number.NEGATIVE_INFINITY;
  const inTurn = [...programmes].sort(
    (a, b) =>
      turn(a) - turn(b) ||
      (b.coefficient ?? -1) - (a.coefficient ?? -1) ||
      byText(a.subject, b.subject),
  );
  for (const programme of inTurn) {
    const own = candidates.filter((entry) => entry.node.programmeId === programme.id);
    const chosen = own.find((entry) => entry.started) ?? own[0];
    if (chosen) return chosen;
  }
  return null;
}

/**
 * What may be mixed, by chapter, in programme order: every item of a chapter
 * in state solid, and the answered items of the chapters before it in the
 * same subject.
 */
function mixedPool(
  usable: Item[],
  nodeById: Map<string, PlanNode>,
  inOrder: (a: PlanNode, b: PlanNode) => number,
): Item[][] {
  const mastered = [...nodeById.values()].filter(
    (node) => node.type === "chapter" && node.state === "solid",
  );
  const pool = new Map<string, Item[]>();
  for (const item of usable) {
    const chapter = nodeById.get(item.chapterId);
    if (!chapter) continue;
    const mixable =
      mastered.includes(chapter) ||
      (isAnswered(item) &&
        mastered.some(
          (other) =>
            other.programmeId === chapter.programmeId && chapter.order < other.order,
        ));
    if (mixable) pool.set(chapter.id, [...(pool.get(chapter.id) ?? []), item]);
  }
  return [...pool.keys()]
    .map((id) => nodeById.get(id)!)
    .sort(inOrder)
    .map((chapter) => pool.get(chapter.id)!);
}

/**
 * Orders the chosen items of each chapter so that chapters alternate: each
 * time the chapter with the most left, other than the one just asked. A
 * chapter follows itself only when no other is left.
 */
function interleaved(chapters: Item[][]): Item[] {
  const left = chapters.map((items) => [...items]);
  const mixed: Item[] = [];
  let previous: Item[] | null = null;
  for (;;) {
    const open = left.filter((items) => items.length > 0);
    if (open.length === 0) return mixed;
    const others = open.filter((items) => items !== previous);
    const next = (others.length > 0 ? others : open).reduce((most, items) =>
      items.length > most.length ? items : most,
    );
    mixed.push(next.shift()!);
    previous = next;
  }
}

/**
 * The plan of a session, in order:
 *
 * 1. `recall`: the opening, see `openingOf`. Always in.
 * 2. `review`: the other due items, oldest first. They come first in the
 *    time too: all that fit in 20 minutes once the opening and two questions
 *    of the new node are counted. One that does not fit is passed over and
 *    the next, perhaps shorter, is tried.
 * 3. `new`: unseen questions of one node, see `newNodeOf`: two always, up to
 *    four when every due review is planned and time remains.
 * 4. `mixed`: see `mixedPool`, as far as the 20 minutes allow.
 *
 * A plan under 15 minutes is extended up to there with, in this order: more
 * unseen questions of the new node, unseen questions of other started nodes
 * (both in the `new` phase), then answered items not seen for the longest
 * (in the `mixed` phase). A second untouched node is never added. No item
 * appears twice, and a locked item never appears.
 */
export function composeSession(input: ComposeInput): Plan {
  const seconds = (item: Item) => estimateSeconds(item.type, input.durations);
  const usable = input.items
    .filter((item) => !item.locked)
    .sort((a, b) => byText(a.ref, b.ref));
  const answered = usable.filter(isAnswered);

  // Programme order across subjects: where the marks are comes first.
  const rank = new Map(
    [...input.programmes]
      .sort(
        (a, b) =>
          (b.coefficient ?? -1) - (a.coefficient ?? -1) ||
          byText(a.subject, b.subject),
      )
      .map((programme, index) => [programme.id, index]),
  );
  const inOrder = (a: PlanNode, b: PlanNode) =>
    (rank.get(a.programmeId) ?? rank.size) - (rank.get(b.programmeId) ?? rank.size) ||
    byText(a.programmeId, b.programmeId) ||
    a.order - b.order;
  const nodes = [...input.nodes].sort(inOrder);
  const nodeById = new Map(nodes.map((node) => [node.id, node]));

  const planned = new Set<string>();
  let total = 0;
  const fits = (item: Item, reserved = 0) =>
    total + reserved + seconds(item) <= BUDGET_SECONDS;
  const take = (item: Item) => {
    planned.add(item.id);
    total += seconds(item);
  };
  const free = (items: Item[]) => items.filter((item) => !planned.has(item.id));

  const due = dueItems(answered, input.now);
  const opening = openingOf(answered, due);
  opening.forEach(take);

  const candidates = introducible(nodes, usable);
  const fresh = newNodeOf(candidates, input.programmes);
  const reservedItems = fresh?.items.slice(0, NEW_RESERVED) ?? [];
  const reserved = reservedItems.reduce((sum, item) => sum + seconds(item), 0);

  const reviews: Item[] = [];
  let reviewsLeftOut = false;
  for (const item of free(due)) {
    if (fits(item, reserved)) {
      take(item);
      reviews.push(item);
    } else {
      reviewsLeftOut = true;
    }
  }

  const introduced = [...reservedItems];
  reservedItems.forEach(take);
  if (fresh && !reviewsLeftOut) {
    for (const item of fresh.items.slice(NEW_RESERVED, NEW_ITEMS)) {
      if (!fits(item)) continue;
      take(item);
      introduced.push(item);
    }
  }

  // Mixed practice: one item from each chapter in turn, so that none is
  // left out, until the time is used up.
  const pool = mixedPool(free(usable), nodeById, inOrder);
  const chosen: Item[][] = pool.map(() => []);
  filling: for (let round = 0; pool.some((items) => items.length > round); round += 1) {
    for (const [index, items] of pool.entries()) {
      const item = items[round];
      if (!item) continue;
      if (!fits(item)) break filling;
      take(item);
      chosen[index]!.push(item);
    }
  }
  const mixed = interleaved(chosen);

  // Under 15 minutes: extended with what remains.
  const extend = (items: Item[], into: Item[]) => {
    for (const item of free(items)) {
      if (total >= MINIMUM_SECONDS) return;
      if (!fits(item)) continue;
      take(item);
      into.push(item);
    }
  };
  extend(fresh?.items ?? [], introduced);
  extend(
    candidates.filter((entry) => entry.started).flatMap((entry) => entry.items),
    introduced,
  );
  extend(longestUnseenFirst(answered), mixed);

  const steps = (phase: TodayPhase, items: Item[]): PlanStep[] =>
    items.map((item) => ({ phase, itemId: item.id, seconds: seconds(item) }));
  return {
    version: 1,
    noPriorAnswers: answered.length === 0,
    steps: [
      ...steps("recall", opening),
      ...steps("review", reviews),
      ...steps("new", introduced),
      ...steps("mixed", mixed),
    ],
  };
}

const PHASES: readonly TodayPhase[] = ["recall", "review", "new", "mixed"];

/**
 * A plan as it comes back from storage, or null when it is not one this
 * version of the code wrote: nothing downstream reads an unchecked plan.
 */
export function readPlan(value: unknown): Plan | null {
  if (!isRecord(value) || value.version !== 1) return null;
  if (typeof value.noPriorAnswers !== "boolean" || !Array.isArray(value.steps)) {
    return null;
  }
  const steps: PlanStep[] = [];
  for (const step of value.steps as unknown[]) {
    if (
      !isRecord(step) ||
      !PHASES.includes(step.phase as TodayPhase) ||
      typeof step.itemId !== "string" ||
      typeof step.seconds !== "number" ||
      !(step.seconds >= 0)
    ) {
      return null;
    }
    steps.push({
      phase: step.phase as TodayPhase,
      itemId: step.itemId,
      seconds: step.seconds,
    });
  }
  return { version: 1, noPriorAnswers: value.noPriorAnswers, steps };
}

type TodayOperations = Pick<
  App,
  "startToday" | "today" | "saveReflection" | "endToday" | "todayHistory"
>;

type SessionRow = {
  id: string;
  started_at: Date;
  /** As stored: read it through `readPlan`. */
  plan: unknown;
  ended_at: Date | null;
  abandoned_at: Date | null;
  reflection_hardest: string | null;
  reflection_next: string | null;
  reflected_at: Date | null;
  /**
   * The sequence numbers, as text, of the student's last learning event
   * when the session started (0 when none) and when it was closed.
   */
  events_before: string;
  events_until: string | null;
};

/** One graded answer of the student, as far as a session reads it. */
type EventRow = {
  item_id: string;
  type: SessionItemType;
  duration_ms: number;
  created_at: Date;
  /** The event's sequence number, as text. */
  seq: string;
};

/** The longest a reflection text may be, in characters. */
const MAX_REFLECTION = 500;

/**
 * A session with steps left that started on an earlier day stays open this
 * long after its last graded answer: a student answering across midnight
 * carries on.
 */
const IDLE_BEFORE_ABANDON_MS = 60 * 60_000;

/**
 * A reflection text as it is kept: trimmed. Null when it is not a text
 * Postgres can hold.
 */
function reflectionText(value: unknown): string | null {
  if (typeof value !== "string" || value.includes("\u0000")) return null;
  return value.trim();
}

const lengthOf = (text: string) => [...text].length;

const isOpen = (row: SessionRow) => row.ended_at === null && row.abandoned_at === null;

/**
 * Whether a learning event was written after a session started. Two rows
 * may carry the same instant: the sequence number recorded at the start
 * then tells an answer given just before from one given in the session.
 */
const sinceStart = (row: SessionRow, event: { at: Date; seq: string }) =>
  event.at.getTime() > row.started_at.getTime() ||
  (event.at.getTime() === row.started_at.getTime() &&
    BigInt(event.seq) > BigInt(row.events_before));

/** Whether a learning event was written before a session was closed. */
const beforeClose = (row: SessionRow, event: { at: Date; seq: string }) => {
  const over = row.ended_at ?? row.abandoned_at;
  if (!over || row.events_until === null) return true;
  return (
    event.at.getTime() < over.getTime() ||
    (event.at.getTime() === over.getTime() &&
      BigInt(event.seq) <= BigInt(row.events_until))
  );
};

/** The student's last learning event, for a session's marks; 0 when none. */
const lastEventOf = (sql: Sql | TransactionSql, accountId: string) => sql`
  coalesce(
    (select max(seq) from learning_event where account_id = ${accountId}), 0
  )
`;

/** Every session of one student, newest first. */
const sessionsOf = (sql: Sql, accountId: string) => sql<SessionRow[]>`
  select id, started_at, plan, ended_at, abandoned_at, reflection_hardest,
    reflection_next, reflected_at, events_before::text, events_until::text
  from study_session where account_id = ${accountId}
  order by started_at desc, seq desc
`;

/**
 * Every graded answer of one student. A completed worked-example chain is
 * not one: chains are not part of the session.
 */
const eventsOf = (sql: Sql, accountId: string) => sql<EventRow[]>`
  select event.item_id, item.type, event.duration_ms, event.created_at,
    event.seq::text as seq
  from learning_event event
  join content_item item on item.id = event.item_id
  where event.account_id = ${accountId} and event.kind = 'answer'
  order by event.created_at, event.seq
`;

/**
 * A session that is over, as the history shows it; null while it is open or
 * when its stored plan cannot be read.
 */
function pastOf(row: SessionRow, events: EventRow[]): PastSession | null {
  const plan = readPlan(row.plan);
  const over = row.ended_at ?? row.abandoned_at;
  if (!plan || !over) return null;
  const items = new Set(plan.steps.map((step) => step.itemId));
  const done = new Set(
    events
      .filter(
        (event) =>
          items.has(event.item_id) &&
          sinceStart(row, { at: event.created_at, seq: event.seq }) &&
          beforeClose(row, { at: event.created_at, seq: event.seq }),
      )
      .map((event) => event.item_id),
  );
  return {
    id: row.id,
    startedAt: row.started_at,
    endedAt: row.ended_at,
    abandoned: row.abandoned_at !== null,
    stepsDone: done.size,
    stepsPlanned: plan.steps.length,
    openedWithRecall: plan.steps[0]?.phase === "recall" || plan.noPriorAnswers,
    reflection:
      row.reflection_hardest === null
        ? null
        : {
            hardest: row.reflection_hardest,
            next: row.reflection_next,
            at: row.reflected_at!,
          },
  };
}

const isPast = (session: PastSession | null): session is PastSession => session !== null;

/**
 * Server-internal. The sessions of one student that are over, newest first:
 * what their history shows, and what the metrics count (sessions that opened
 * with recall, reflections given). A session whose stored plan cannot be
 * read is left out.
 */
export async function sessionHistory(
  sql: Sql,
  accountId: string,
): Promise<PastSession[]> {
  const events = await eventsOf(sql, accountId);
  return (await sessionsOf(sql, accountId))
    .map((row) => pastOf(row, events))
    .filter(isPast);
}

/**
 * Server-internal, for the dashboard. Every session a student account
 * started in the period: whose it is, when it started, whether a recall was
 * possible when it was composed, and the phase of the first step answered,
 * by the rule the session itself goes by (a graded answer on a planned item,
 * given after the start and before the close). `firstPhase` is null while no
 * step is answered. A session whose stored plan cannot be read is left out.
 * `to` must not be earlier than now: answers are read up to it.
 */
export async function sessionOpenings(
  sql: Sql,
  period: { from: Date; to: Date },
): Promise<
  {
    accountId: string;
    startedAt: Date;
    recallPossible: boolean;
    firstPhase: TodayPhase | null;
  }[]
> {
  const rows = await sql<(SessionRow & { account_id: string })[]>`
    select session.id, session.account_id, session.started_at, session.plan,
      session.ended_at, session.abandoned_at, session.reflection_hardest,
      session.reflection_next, session.reflected_at,
      session.events_before::text, session.events_until::text
    from study_session session
    join account on account.id = session.account_id
    where account.role = 'student'
      and session.started_at >= ${period.from} and session.started_at < ${period.to}
  `;
  if (rows.length === 0) return [];
  type Answer = { account_id: string; item_id: string; created_at: Date; seq: string };
  const events = await sql<Answer[]>`
    select account_id, item_id, created_at, seq::text as seq
    from learning_event
    where kind = 'answer'
      and created_at >= ${period.from} and created_at < ${period.to}
      and account_id in ${sql([...new Set(rows.map((row) => row.account_id))])}
    order by created_at, seq
  `;
  // Each student's answers, oldest first: a session reads only its own.
  const answersOf = new Map<string, Answer[]>();
  for (const event of events) {
    const list = answersOf.get(event.account_id);
    if (list) list.push(event);
    else answersOf.set(event.account_id, [event]);
  }
  return rows.flatMap((row) => {
    const plan = readPlan(row.plan);
    if (!plan) return [];
    const phaseOf = new Map(plan.steps.map((step) => [step.itemId, step.phase]));
    const first = (answersOf.get(row.account_id) ?? []).find(
      (event) =>
        phaseOf.has(event.item_id) &&
        sinceStart(row, { at: event.created_at, seq: event.seq }) &&
        beforeClose(row, { at: event.created_at, seq: event.seq }),
    );
    return [
      {
        accountId: row.account_id,
        startedAt: row.started_at,
        recallPossible: !plan.noPriorAnswers,
        firstPhase: first ? phaseOf.get(first.item_id)! : null,
      },
    ];
  });
}

export function todayOperations({ sql, clock }: AppDeps): TodayOperations {
  // Attempts are opened and read by the quiz engine's own store.
  const attempts = attemptStore(sql, clock);

  /**
   * What an operation knows of its caller, read once: the student, the
   * programme versions they follow, their graded answers, their sessions.
   */
  type Context = {
    student: Student;
    now: Date;
    versions: VersionRow[];
    versionIds: string[];
    events: EventRow[];
    sessions: SessionRow[];
  };

  const contextFor = async (
    sessionToken: string | undefined,
  ): Promise<Context | StudentRefusal["reason"]> => {
    const account = await accountForSession(sql, clock, sessionToken);
    if (!account) return "not-signed-in";
    if (account.status !== "active" || !account.profile) return "not-active";
    const student = account as Student;
    const now = clock.now();
    const versions = await versionsFollowed(sql, student.profile, now);
    return {
      student,
      now,
      versions,
      versionIds: versions.map((version) => version.id),
      events: await eventsOf(sql, student.id),
      sessions: await sessionsOf(sql, student.id),
    };
  };

  /** Everything the composing rules read, for one student, now. */
  const gather = async (context: Context): Promise<ComposeInput> => {
    const { student, now, versions, versionIds, events } = context;
    const nothing: ComposeInput = {
      now,
      items: [],
      nodes: [],
      programmes: [],
      durations: {},
    };
    const served = (await servedVersions(sql, { versions: versionIds })).filter(
      (row) => ANSWERED_TYPES.includes(row.type),
    );
    if (served.length === 0) return nothing;
    const itemIds = served.map((row) => row.item_id);

    // The programme trees, each in its own order: a node, then its children.
    const rows = await sql<
      {
        id: string;
        parent_id: string | null;
        programme_version_id: string;
        type: NodeType;
      }[]
    >`
      select id, parent_id, programme_version_id, type from node
      where programme_version_id in ${sql(versionIds)}
      order by position, code
    `;
    const byId = new Map(rows.map((row) => [row.id, row]));
    const children = new Map<string | null, (typeof rows)[number][]>();
    for (const row of rows) {
      const siblings = children.get(row.parent_id);
      if (siblings) siblings.push(row);
      else children.set(row.parent_id, [row]);
    }
    const exams = await examsOfSession(
      sql,
      student.profile.sessionYear,
      versions.map((version) => version.subject),
    );
    const subjectOf = new Map(versions.map((version) => [version.id, version.subject]));
    const order = new Map<string, number>();
    /** The chapter a node sits in; the node at the top when there is none. */
    const chapterOf = new Map<string, string>();
    const examinable = new Map<string, boolean>();
    const walk = (
      parent: string | null,
      top: string | null,
      chapter: string | null,
      listedAbove: boolean,
    ) => {
      for (const row of children.get(parent) ?? []) {
        order.set(row.id, order.size);
        const inside = row.type === "chapter" ? row.id : chapter;
        chapterOf.set(row.id, inside ?? top ?? row.id);
        // When the exam spec lists what it bears on, a node counts when it
        // is listed or under a listed node; with no list, every node does.
        const listed = exams.get(subjectOf.get(row.programme_version_id)!)?.examinable ?? [];
        const within = listedAbove || listed.includes(row.id);
        examinable.set(row.id, listed.length === 0 || within);
        walk(row.id, top ?? row.id, inside, within);
      }
    };
    walk(null, null, null, false);

    // State and locks come from the learner model, as it gives them. The
    // reviews due are not passed: a mastered chapter stays solid here while
    // one of its items is due, and the due items are asked first anyway.
    const learner = await learnerNodes(sql, student.id, versionIds);
    const locked = await lockedItems(sql, student.id, versionIds, itemIds);
    const tags = await sql<{ item_id: string; node_id: string }[]>`
      select item_id, node_id from content_item_node
      where item_id in ${sql(itemIds)}
    `;
    const tagged = new Map<string, string[]>();
    for (const tag of tags) {
      if (!order.has(tag.node_id)) continue;
      const list = tagged.get(tag.item_id);
      if (list) list.push(tag.node_id);
      else tagged.set(tag.item_id, [tag.node_id]);
    }
    const schedule = new Map(
      (
        await effectiveSchedule(
          sql,
          { id: student.id, sessionYear: student.profile.sessionYear },
          { itemIds },
        )
      ).map((entry) => [entry.itemId, entry.dueAt]),
    );
    const lastAnswer = new Map<string, Date>();
    const durations: ComposeInput["durations"] = {};
    for (const event of events) {
      const last = lastAnswer.get(event.item_id);
      if (!last || last.getTime() < event.created_at.getTime()) {
        lastAnswer.set(event.item_id, event.created_at);
      }
      (durations[event.type] ??= []).push(event.duration_ms);
    }

    const items: ComposeInput["items"] = [];
    for (const row of served) {
      const nodeIds = (tagged.get(row.item_id) ?? []).sort(
        (a, b) => order.get(a)! - order.get(b)!,
      );
      if (nodeIds.length === 0) continue;
      items.push({
        id: row.item_id,
        ref: row.ref,
        type: row.type as SessionItemType,
        locked: locked.has(row.item_id),
        // An item tagged to several chapters counts for the first.
        chapterId: chapterOf.get(nodeIds[0]!)!,
        nodeIds,
        dueAt: schedule.get(row.item_id) ?? null,
        lastAnsweredAt: lastAnswer.get(row.item_id) ?? null,
      });
    }
    return {
      now,
      items,
      nodes: rows.map((row) => {
        const known = learner.get(row.id);
        return {
          id: row.id,
          programmeId: row.programme_version_id,
          order: order.get(row.id)!,
          type: row.type,
          state: known?.state ?? "untouched",
          // A node the model does not know is not offered as new.
          locked: known?.locked ?? true,
          examinable: examinable.get(row.id) ?? false,
        };
      }),
      programmes: await programmesOf(context, exams),
      durations,
    };
  };

  /** The followed programmes, each with the last time a session introduced something in it. */
  const programmesOf = async (
    context: Context,
    exams: Awaited<ReturnType<typeof examsOfSession>>,
  ): Promise<ComposeInput["programmes"]> => {
    // The `new` steps of earlier sessions, by item.
    const introducedAt = new Map<string, Date>();
    for (const session of context.sessions) {
      for (const step of readPlan(session.plan)?.steps ?? []) {
        if (step.phase !== "new") continue;
        const known = introducedAt.get(step.itemId);
        if (!known || known.getTime() < session.started_at.getTime()) {
          introducedAt.set(step.itemId, session.started_at);
        }
      }
    }
    // An item introduced then and no longer served still counts for its programme.
    const programmeOf = new Map<string, string>();
    if (introducedAt.size > 0) {
      const owners = await sql<{ id: string; programme_version_id: string }[]>`
        select id, programme_version_id from content_item
        where id in ${sql([...introducedAt.keys()])}
      `;
      for (const owner of owners) programmeOf.set(owner.id, owner.programme_version_id);
    }
    const lastNew = new Map<string, Date>();
    for (const [itemId, at] of introducedAt) {
      const programme = programmeOf.get(itemId);
      if (!programme) continue;
      const known = lastNew.get(programme);
      if (!known || known.getTime() < at.getTime()) lastNew.set(programme, at);
    }
    return context.versions.map((version) => ({
      id: version.id,
      subject: version.subject,
      coefficient: exams.get(version.subject)?.coefficient ?? null,
      lastNewAt: lastNew.get(version.id) ?? null,
    }));
  };

  /** A session as the operations follow it: its plan, read, and its steps. */
  type Live = {
    row: SessionRow;
    plan: Plan;
    steps: TodayStep[];
    /** The served version of each pending step's item. */
    served: Map<string, ServedRow>;
  };

  /**
   * Where each step of a session stands: the one source for every
   * operation. A step is done when its item has a graded answer given after
   * the session started; skipped while the gate would not serve its item to
   * the student (withdrawn, pool closed, locked); pending otherwise.
   */
  const stepsOf = async (
    context: Context,
    row: SessionRow,
    plan: Plan,
  ): Promise<Pick<Live, "steps" | "served">> => {
    const { student, versionIds, events } = context;
    const ids = new Set(plan.steps.map((step) => step.itemId));
    const done = new Set(
      events
        .filter(
          (event) =>
            ids.has(event.item_id) &&
            sinceStart(row, { at: event.created_at, seq: event.seq }),
        )
        .map((event) => event.item_id),
    );
    const left = [...ids].filter((id) => !done.has(id));
    const served = new Map(
      (await servedVersions(sql, { itemIds: left, versions: versionIds }))
        .filter((served) => ANSWERED_TYPES.includes(served.type))
        .map((served) => [served.item_id, served]),
    );
    const locked = await lockedItems(sql, student.id, versionIds, [...served.keys()]);
    for (const id of locked) served.delete(id);
    return {
      served,
      steps: plan.steps.map((step) => ({
        phase: step.phase,
        itemId: step.itemId,
        status: done.has(step.itemId)
          ? "done"
          : served.has(step.itemId)
            ? "pending"
            : "skipped",
      })),
    };
  };

  /** Closes a session left open: it is over, without having been ended. */
  const abandon = async (context: Context, row: SessionRow) => {
    const [closed] = await sql<{ events_until: string }[]>`
      update study_session
      set abandoned_at = ${context.now},
        events_until = ${lastEventOf(sql, context.student.id)}
      where id = ${row.id} and ended_at is null and abandoned_at is null
      returning events_until::text
    `;
    row.abandoned_at = context.now;
    row.events_until = closed?.events_until ?? null;
  };

  /**
   * The student's open session, or null. A session is abandoned here, and
   * nowhere else, when its plan cannot be read, or when it has steps left,
   * started on an earlier day in Paris, and has had no graded answer for an
   * hour. A session that only awaits its reflection is never abandoned.
   */
  const liveSession = async (context: Context): Promise<Live | null> => {
    const row = context.sessions.find(isOpen);
    if (!row) return null;
    const plan = readPlan(row.plan);
    if (!plan) {
      await abandon(context, row);
      return null;
    }
    const { steps, served } = await stepsOf(context, row, plan);
    const ids = new Set(plan.steps.map((step) => step.itemId));
    const lastActivity = context.events
      .filter((event) => ids.has(event.item_id))
      .reduce(
        (latest, event) => Math.max(latest, event.created_at.getTime()),
        row.started_at.getTime(),
      );
    if (
      steps.some((step) => step.status === "pending") &&
      parisDay(row.started_at) < parisDay(context.now) &&
      context.now.getTime() - lastActivity > IDLE_BEFORE_ABANDON_MS
    ) {
      await abandon(context, row);
      return null;
    }
    return { row, plan, steps, served };
  };

  /** The session the student ended today in Paris, the latest if several. */
  const endedToday = (context: Context): PastSession | null => {
    const today = parisDay(context.now);
    const row = context.sessions
      .filter((session) => session.ended_at && parisDay(session.ended_at) === today)
      .sort((a, b) => b.ended_at!.getTime() - a.ended_at!.getTime())
      .find((session) => readPlan(session.plan));
    return row ? pastOf(row, context.events) : null;
  };

  const recallDone = (steps: TodayStep[]) =>
    steps.every((step) => step.phase !== "recall" || step.status !== "pending");

  /**
   * The feedback of an attempt, only when it is the student's own, graded
   * after the session started, on an item of the plan that is still served.
   */
  const feedbackOf = async (
    context: Context,
    live: Live,
    attemptId: unknown,
  ): Promise<{ index: number; attempt: AttemptView } | null> => {
    const attempt = await attempts.attemptOf(context.student, attemptId);
    if (!attempt || attempt.answered_at === null || attempt.graded_correct === null) {
      return null;
    }
    if (
      attempt.event_seq === null ||
      !sinceStart(live.row, { at: attempt.answered_at, seq: attempt.event_seq })
    ) {
      return null;
    }
    const index = live.plan.steps.findIndex((step) => step.itemId === attempt.item_id);
    if (index < 0) return null;
    const stillServed = await servedVersions(sql, {
      itemId: attempt.item_id,
      versions: context.versionIds,
    });
    if (stillServed.length === 0) return null;
    return { index, attempt: attemptViewOf(attempt, context.student.id) };
  };

  return {
    async startToday(sessionToken, options) {
      const context = await contextFor(sessionToken);
      if (typeof context === "string") return { ok: false, reason: context };
      const { student, now } = context;
      const live = await liveSession(context);
      if (live) return { ok: true, sessionId: live.row.id, resumed: true };
      // One session a day, unless the student asks for another.
      if (options?.another !== true && endedToday(context)) {
        return { ok: false, reason: "done-today" };
      }
      const plan = composeSession(await gather(context));
      if (plan.steps.length === 0) return { ok: false, reason: "nothing-to-do" };
      const created = await sql.begin(async (tx) => {
        // The partial unique index decides between two starts sent at once.
        const [row] = await tx<{ id: string }[]>`
          insert into study_session (account_id, started_at, plan, events_before)
          values (${student.id}, ${now}, ${tx.json(plan)},
            ${lastEventOf(tx, student.id)})
          on conflict (account_id)
            where ended_at is null and abandoned_at is null
          do nothing
          returning id
        `;
        if (!row) return null;
        // Attempts left open before the session on its items are dropped
        // when nothing happened on them: no confidence stated, and no word
        // exchanged with the tutor. They hold no learning event. One whose
        // confidence is stated is kept and reused by its step as it stands:
        // the first confidence is the one recorded. So is one the tutor
        // was asked about: the help given, a solution revealed above all,
        // stays on the exercise, counts in the statistics, and is carried
        // into the learning event when the step is answered.
        await tx`
          delete from attempt
          where account_id = ${student.id} and answered_at is null
            and confidence is null
            and hint_level = 0 and real_attempt_at is null
            and solution_asked_at is null and solution_revealed_at is null
            and not exists (
              select 1 from tutor_conversation conversation
              where conversation.attempt_id = attempt.id
            )
            and item_id in ${tx(plan.steps.map((step) => step.itemId))}
        `;
        return row;
      });
      if (created) return { ok: true, sessionId: created.id, resumed: false };
      const [other] = (await sessionsOf(sql, student.id)).filter(isOpen);
      if (!other) throw new Error("Could not start a session");
      return { ok: true, sessionId: other.id, resumed: true };
    },

    async today(sessionToken, options) {
      const context = await contextFor(sessionToken);
      if (typeof context === "string") return { ok: false, reason: context };
      // The session shows revealed answers and corrections: none of it is
      // read while a checkpoint is open.
      if (await openCheckpointOf(sql, clock, context.student.id)) {
        return { ok: false, reason: "checkpoint-open" };
      }
      const live = await liveSession(context);
      if (!live) {
        const summary = endedToday(context);
        return summary
          ? { ok: false, reason: "finished-today", summary }
          : { ok: false, reason: "no-session" };
      }
      const { student } = context;
      const { row, plan, steps } = live;
      const index = steps.findIndex((step) => step.status === "pending");
      let current: AttemptView | null = null;
      if (index >= 0) {
        // The gate has just let this item through: see `stepsOf`.
        const served = live.served.get(steps[index]!.itemId)!;
        const opened = await attempts.open(student, served, answerInputOf(served)!);
        const attempt = await attempts.attemptOf(student, opened.attemptId);
        if (!attempt) throw new Error("The attempt just opened is gone");
        current = attemptViewOf(attempt, student.id);
      }
      const seconds = plan.steps.reduce((sum, step) => sum + step.seconds, 0);
      return {
        ok: true,
        session: {
          id: row.id,
          startedAt: row.started_at,
          estimatedMinutes: Math.max(1, Math.round(seconds / 60)),
          steps,
          currentIndex: index >= 0 ? index : null,
          current,
          feedback:
            options?.feedbackFor === undefined
              ? null
              : await feedbackOf(context, live, options.feedbackFor),
          awaitingReflection: index < 0,
          recallDone: recallDone(steps),
        },
      };
    },

    async saveReflection(sessionToken, reflection) {
      const context = await contextFor(sessionToken);
      if (typeof context === "string") return { ok: false, reason: context };
      const live = await liveSession(context);
      if (!live) return { ok: false, reason: "no-session" };
      if (live.steps.some((step) => step.status === "pending")) {
        return { ok: false, reason: "steps-remaining" };
      }
      const untrusted: unknown = reflection;
      if (!isRecord(untrusted)) return { ok: false, reason: "invalid-reflection" };
      const hardest = reflectionText(untrusted.hardest ?? "");
      const next = reflectionText(untrusted.next ?? "");
      if (hardest === null || next === null) {
        return { ok: false, reason: "invalid-reflection" };
      }
      if (hardest === "") return { ok: false, reason: "hardest-required" };
      if (lengthOf(hardest) > MAX_REFLECTION) {
        return { ok: false, reason: "hardest-too-long" };
      }
      if (lengthOf(next) > MAX_REFLECTION) {
        return { ok: false, reason: "next-too-long" };
      }
      // Conditional: of two saves sent at once, one ends the session.
      const [saved] = await sql<{ id: string }[]>`
        update study_session
        set ended_at = ${context.now}, reflected_at = ${context.now},
          events_until = ${lastEventOf(sql, context.student.id)},
          reflection_hardest = ${hardest},
          reflection_next = ${next === "" ? null : next}
        where id = ${live.row.id} and ended_at is null
          and abandoned_at is null
        returning id
      `;
      return saved ? { ok: true } : { ok: false, reason: "no-session" };
    },

    async endToday(sessionToken) {
      const context = await contextFor(sessionToken);
      if (typeof context === "string") return { ok: false, reason: context };
      const live = await liveSession(context);
      if (!live) return { ok: false, reason: "no-session" };
      // A session that counts has started with recall.
      if (!recallDone(live.steps)) return { ok: false, reason: "recall-first" };
      const [ended] = await sql<{ id: string }[]>`
        update study_session
        set ended_at = ${context.now},
          events_until = ${lastEventOf(sql, context.student.id)}
        where id = ${live.row.id} and ended_at is null
          and abandoned_at is null
        returning id
      `;
      return ended ? { ok: true } : { ok: false, reason: "no-session" };
    },

    async todayHistory(sessionToken) {
      const context = await contextFor(sessionToken);
      if (typeof context === "string") return { ok: false, reason: context };
      return {
        ok: true,
        sessions: context.sessions
          .map((row) => pastOf(row, context.events))
          .filter(isPast),
      };
    },
  };
}
