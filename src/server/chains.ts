import type { Sql, TransactionSql } from "postgres";
import type {
  App,
  AppDeps,
  ChainStageKind,
  ChainStep,
  ChainSummary,
  ChainView,
  ItemBody,
} from "./app.ts";
import { openCheckpointOf } from "./checkpoint-gate.ts";
import { nodesUnder, servedVersions, type ServedRow } from "./content.ts";
import { lockedItems } from "./learner.ts";
import { activeStudent, type Student } from "./accounts.ts";
import { isNodeCode, isUuid, versionsFollowed } from "./programme.ts";
import { reschedule } from "./review-schedule.ts";

type ChainOperations = Pick<
  App,
  | "chainNodes"
  | "chains"
  | "chainIntro"
  | "startChain"
  | "chain"
  | "advanceChain"
  | "proposeStep"
  | "revealStep"
>;

/** Longer than any step; the maths checker itself stops at 200. */
const MAX_PROPOSAL = 500;

// Known limit: a step is checked for equivalence with the expected
// expression, not for its form. In a chain that only expands, simplifies, or
// factors one expression, every step is equivalent to the one before, so
// typing the previous expression again passes. Such chains need a checker
// that also looks at the form; until then their steps should differ in value.

/** Wrong proposals on one step after which its solution may be shown. */
const WRONG_BEFORE_REVEAL = 2;

/**
 * Wrong proposals over the half-worked and solo stages from which the chain
 * counts as an incorrect answer. Under it, any wrong proposal makes the
 * completed chain an assisted answer.
 */
const WRONG_FOR_INCORRECT = 3;

/** How many of the next steps to produce a proposal may reach as a shortcut. */
const SHORTCUT_REACH = 2;

/**
 * The steps after the current one that a proposal may reach by another
 * route: the next two the student must produce, and the last one of the
 * stage. With the current step, that bounds a proposal to four checks.
 */
function shortcutTargets(stage: Stage, step: number): number[] {
  const targets: number[] = [];
  for (
    let later = nextProduced(stage, step + 1);
    later < stage.steps.length && targets.length < SHORTCUT_REACH;
    later = nextProduced(stage, later + 1)
  ) {
    targets.push(later);
  }
  let last = stage.steps.length - 1;
  while (last > step && !produced(stage, last)) last -= 1;
  if (last > step && !targets.includes(last)) targets.push(last);
  return targets;
}

const STAGE_KINDS: readonly ChainStageKind[] = ["worked", "half", "solo"];
const HALF = 1;
const SOLO = 2;

type ChainBody = Extract<ItemBody, { stages: unknown }>;
type Stage = ChainBody["stages"][number];

/** How a step behind the cursor was passed when the student did not produce it. */
type Mark = "covered" | "revealed";
type Marks = Record<string, Mark>;

/** A chain attempt joined to the version it was opened on. */
type ChainRow = ServedRow & {
  chain_attempt_id: string;
  started_at: Date;
  stage: number;
  step: number;
  step_wrong: number;
  wrong_total: number;
  marks: Marks;
  completed_at: Date | null;
  /** True once the student has flagged the version of the chain attempt. */
  flagged: boolean;
};

const stagesOf = (row: ChainRow) => (row.body as ChainBody).stages;

/** Whether the student must produce the step: the others are shown. */
const produced = (stage: Stage, index: number) =>
  stage.kind === "solo" || (stage.kind === "half" && !stage.steps[index]!.given);

/**
 * The first step from `from` on that the student must produce, or the number
 * of steps when none is left: the stage is then complete.
 */
function nextProduced(stage: Stage, from: number): number {
  for (let index = from; index < stage.steps.length; index += 1) {
    if (produced(stage, index)) return index;
  }
  return stage.steps.length;
}

/**
 * Whether every step the student must produce has its expected expression.
 * Content validation demands it; a version approved before it did is not
 * served as a chain.
 */
const isPlayable = (row: ServedRow) =>
  (row.body as ChainBody).stages.every((stage) =>
    stage.steps.every(
      (step, index) => !produced(stage, index) || step.expected !== undefined,
    ),
  );

const markKey = (stage: number, step: number) => `${stage}:${step}`;

const hasReveal = (marks: Marks) => Object.values(marks).includes("revealed");

/** The step the student must produce now, or null when there is none. */
function cursorOf(row: ChainRow): { stage: Stage; step: number } | null {
  if (row.completed_at !== null || row.stage === 0) return null;
  const stage = stagesOf(row)[row.stage]!;
  return row.step < stage.steps.length ? { stage, step: row.step } : null;
}

/**
 * A chain attempt as its student sees it. The one place that decides which
 * expected expressions leave the server: those of the worked example, and
 * those of the steps behind the cursor.
 */
function viewOf(row: ChainRow): ChainView {
  const stages = stagesOf(row)
    .slice(0, row.stage + 1)
    .map((stage, stageIndex) => {
      if (stage.kind === "worked") {
        return {
          kind: stage.kind,
          statement: stage.statement,
          steps: stage.steps.map(
            ({ text, expected }): ChainStep => ({
              status: "shown",
              text,
              ...(expected === undefined ? {} : { expected }),
            }),
          ),
          complete: true,
        };
      }
      // An earlier stage is behind as a whole.
      const cursor = stageIndex === row.stage ? row.step : stage.steps.length;
      const steps = stage.steps.map((step, index): ChainStep => {
        // Nothing of a step after the cursor leaves the server, given or
        // not: a later step's text would give the earlier ones away.
        if (index > cursor) return { status: "pending" };
        if (!produced(stage, index)) return { status: "given", text: step.text };
        if (index < cursor) {
          return {
            status: row.marks[markKey(stageIndex, index)] ?? "confirmed",
            text: step.text,
            expected: step.expected!,
          };
        }
        return { status: "current" };
      });
      return {
        kind: stage.kind,
        statement: stage.statement,
        // The solo stage does not say how many steps are left.
        steps:
          stage.kind === "solo"
            ? steps.filter((step) => step.status !== "pending")
            : steps,
        complete: cursor >= stage.steps.length,
      };
    });
  const cursor = cursorOf(row);
  return {
    id: row.chain_attempt_id,
    item: {
      id: row.item_id,
      version: row.version,
      title: (row.body as ChainBody).title,
      teacherChecked: true,
      source: row.source,
      licence: row.licence,
      attribution: row.attribution,
    },
    stages,
    current: cursor && {
      stage: cursor.stage.kind,
      step: cursor.step,
      wrongProposals: row.step_wrong,
      canReveal: row.step_wrong >= WRONG_BEFORE_REVEAL,
    },
    completed: row.completed_at !== null,
    flagged: row.flagged,
    solutionRevealed: hasReveal(row.marks),
    wrongProposals: row.wrong_total,
  };
}

/**
 * Server-internal. Reads and moves chain attempts for a student the caller
 * has already identified. The chain operations go through it, and so does
 * the tutor when its ladder reaches the solution of a step.
 */
export function chainStore({ sql, clock }: Pick<AppDeps, "sql" | "clock">) {
  /** The ids of the programme versions the student follows. */
  const followedBy = async (student: Student) =>
    (await versionsFollowed(sql, student.profile, clock.now())).map(
      (version) => version.id,
    );

  const chainQuery = (db: Sql | TransactionSql) => db`
    select chain.id as chain_attempt_id, chain.started_at, chain.stage,
      chain.step, chain.step_wrong, chain.wrong_total, chain.marks,
      chain.completed_at,
      exists (
        select 1 from item_flag flag
        where flag.account_id = chain.account_id
          and flag.item_version_id = chain.item_version_id
      ) as flagged,
      version.*, item.id as item_id, item.ref, item.type
    from chain_attempt chain
    join content_item_version version on version.id = chain.item_version_id
    join content_item item on item.id = chain.item_id
  `;

  /**
   * The student's own chain attempt, provided its item is still one the gate
   * serves them: a withdrawn item, a closed pool, a programme they no longer
   * follow, or a lock on every node of the item stops a chain wherever it
   * stands. A newer approved version does not: the chain stays on the
   * version that was served.
   */
  const liveChain = async (
    student: Student,
    chainAttemptId: unknown,
  ): Promise<ChainRow | null> => {
    if (typeof chainAttemptId !== "string" || !isUuid(chainAttemptId)) return null;
    const [row] = await sql<ChainRow[]>`
      ${chainQuery(sql)}
      where chain.id = ${chainAttemptId} and chain.account_id = ${student.id}
    `;
    if (!row) return null;
    const followed = await followedBy(student);
    const served = await servedVersions(sql, {
      itemId: row.item_id,
      versions: followed,
    });
    if (served.length === 0) return null;
    const locked = await lockedItems(sql, student.id, followed, [row.item_id]);
    return locked.has(row.item_id) ? null : row;
  };

  /**
   * Moves the chain as the caller worked out from `seen`, provided it has
   * not moved since: the row is locked and compared first. Completing the
   * solo stage closes the chain attempt and writes its one learning event,
   * together or not at all.
   */
  const move = async (
    student: Student,
    seen: ChainRow,
    change:
      | { wrong: true }
      | { wrong: false; step: number; marks: Marks },
  ): Promise<"moved" | "completed" | "out-of-date" | "withdrawn"> => {
    const now = clock.now();
    return sql.begin(async (tx) => {
      const [held] = await tx<
        {
          stage: number;
          step: number;
          step_wrong: number;
          completed_at: Date | null;
          max_hint_level: number;
          solution_revealed_at: Date | null;
        }[]
      >`
        select stage, step, step_wrong, completed_at, max_hint_level,
          solution_revealed_at
        from chain_attempt
        where id = ${seen.chain_attempt_id} for update
      `;
      if (
        !held ||
        held.completed_at !== null ||
        held.stage !== seen.stage ||
        held.step !== seen.step ||
        held.step_wrong !== seen.step_wrong
      ) {
        return "out-of-date";
      }
      if (change.wrong) {
        await tx`
          update chain_attempt
          set step_wrong = step_wrong + 1, wrong_total = wrong_total + 1,
            -- A proposal submitted is a real attempt, for the tutor's ladder.
            real_attempt_at = coalesce(real_attempt_at, ${now})
          where id = ${seen.chain_attempt_id}
        `;
        return "moved";
      }
      const stage = stagesOf(seen)[seen.stage]!;
      const done = seen.stage === SOLO && change.step >= stage.steps.length;
      if (done) {
        // Held against a withdrawal slipping in between the gate and the
        // event: a reviewer's withdrawal waits for this transaction.
        const [inCirculation] = await tx`
          select 1 from content_item
          where id = ${seen.item_id} and withdrawn_at is null
          for share
        `;
        if (!inCirculation) return "withdrawn";
      }
      await tx`
        update chain_attempt
        set step = ${change.step}, step_wrong = 0,
          marks = ${tx.json(change.marks)},
          real_attempt_at = coalesce(real_attempt_at, ${now}),
          completed_at = ${done ? now : null}
        where id = ${seen.chain_attempt_id}
      `;
      if (!done) return "moved";
      // A chain completed before has shown the student every step: doing it
      // again is practice, recorded as done with the solution in view.
      const [before] = await tx`
        select 1 from chain_attempt
        where account_id = ${student.id} and item_id = ${seen.item_id}
          and completed_at is not null and id <> ${seen.chain_attempt_id}
        limit 1
      `;
      // The tutor's help counts too. Its level 4 reveals a step as the
      // chain's own reveal does, so it is among the marks; any lower level
      // is assistance. The highest level reached on any step is read under
      // the row lock, so that help given a moment ago is not missed.
      const revealed = hasReveal(change.marks) || before !== undefined;
      // Wrong proposals cost: three or more make the chain an incorrect
      // answer, one or two an assisted one.
      const correct = seen.wrong_total < WRONG_FOR_INCORRECT;
      const assisted = revealed || seen.wrong_total > 0 || held.max_hint_level > 0;
      const count = (mark: Mark) =>
        Object.values(change.marks).filter((entry) => entry === mark).length;
      // An int column: a chain left open for weeks is capped, not refused.
      const duration = Math.min(
        Math.max(now.getTime() - seen.started_at.getTime(), 0),
        2_147_483_647,
      );
      // No confidence is asked for a chain.
      await tx`
        insert into learning_event (account_id, item_id, item_version_id,
          chain_attempt_id, kind, correct, confidence, duration_ms,
          self_graded, answer, hint_level, solution_revealed, assisted, created_at)
        values (${student.id}, ${seen.item_id}, ${seen.id},
          ${seen.chain_attempt_id}, 'chain', ${correct}, null, ${duration}, false,
          ${tx.json({
            wrongProposals: seen.wrong_total,
            revealedSteps: count("revealed"),
            coveredSteps: count("covered"),
          })},
          ${held.max_hint_level}, ${revealed}, ${assisted}, ${now})
      `;
      await reschedule(tx, {
        accountId: student.id,
        itemId: seen.item_id,
        graded: {
          correct,
          confidence: null,
          hintLevel: held.max_hint_level,
          assisted,
          solutionRevealed: revealed,
        },
        at: now,
      });
      return "completed";
    });
  };

  /**
   * The tutor's level 4 on a chain: shows the solution of the step in hand
   * and moves on, with the effect and the bookkeeping of the chain's own
   * reveal (`revealStep`), without its two-wrong-proposals rule: the ladder
   * has its own. One step, never the ones after it. Null when there is no
   * step to produce or the chain has moved meanwhile.
   */
  const revealByTutor = async (
    student: Student,
    chainAttemptId: string,
  ): Promise<{ text: string; expected: string } | null> => {
    const row = await liveChain(student, chainAttemptId);
    const cursor = row && cursorOf(row);
    if (!row || !cursor) return null;
    const { stage, step } = cursor;
    const moved = await move(student, row, {
      wrong: false,
      step: nextProduced(stage, step + 1),
      marks: { ...row.marks, [markKey(row.stage, step)]: "revealed" },
    });
    if (moved !== "moved" && moved !== "completed") return null;
    return { text: stage.steps[step]!.text, expected: stage.steps[step]!.expected! };
  };

  return { followedBy, liveChain, move, revealByTutor };
}

export function chainOperations({ sql, clock, mathsChecker }: AppDeps): ChainOperations {
  const studentFor = (sessionToken: string | undefined) =>
    activeStudent(sql, clock, sessionToken);
  const { followedBy, liveChain, move } = chainStore({ sql, clock });

  /** The servable chain items among the rows that are not locked for the student. */
  const openChains = async (student: Student, followed: string[], rows: ServedRow[]) => {
    const chains = rows.filter((row) => row.type === "chain" && isPlayable(row));
    const locked = await lockedItems(
      sql,
      student.id,
      followed,
      chains.map((row) => row.item_id),
    );
    return chains.filter((row) => !locked.has(row.item_id));
  };

  return {
    async chainNodes(sessionToken) {
      const student = await studentFor(sessionToken);
      if (typeof student === "string") return { ok: false, reason: student };
      const followed = await followedBy(student);
      const items = (
        await openChains(
          student,
          followed,
          await servedVersions(sql, { versions: followed }),
        )
      ).map((row) => row.item_id);
      if (items.length === 0) return { ok: true, codes: [] };
      // The nodes the chains are tagged to, and every node above them.
      const rows = await sql<{ code: string }[]>`
        with recursive up as (
          select node.id, node.parent_id, node.code
          from content_item_node tag
          join node on node.id = tag.node_id
          where tag.item_id in ${sql(items)}
          union
          select parent.id, parent.parent_id, parent.code
          from node parent join up on up.parent_id = parent.id
        )
        select distinct code from up order by code
      `;
      return { ok: true, codes: rows.map((row) => row.code) };
    },

    async chains(sessionToken, nodeCode) {
      const student = await studentFor(sessionToken);
      if (typeof student === "string") return { ok: false, reason: student };
      if (!isNodeCode(nodeCode)) return { ok: false, reason: "unknown-node" };
      const followed = await followedBy(student);
      if (followed.length === 0) return { ok: false, reason: "unknown-node" };
      const roots = await sql<{ id: string }[]>`
        select id from node
        where programme_version_id in ${sql(followed)} and code = ${nodeCode}
      `;
      if (roots.length === 0) return { ok: false, reason: "unknown-node" };
      const under = await nodesUnder(sql, roots.map((row) => row.id));
      const rows = await openChains(
        student,
        followed,
        await servedVersions(sql, { under }),
      );
      if (rows.length === 0) return { ok: true, chains: [] };
      const ids = rows.map((row) => row.item_id);
      const tags = await sql<{ item_id: string; code: string }[]>`
        select tag.item_id, node.code from content_item_node tag
        join node on node.id = tag.node_id
        where tag.item_id in ${sql(ids)}
        order by node.code
      `;
      const mine = await sql<{ item_id: string; open: boolean; done: boolean }[]>`
        select item_id, bool_or(completed_at is null) as open,
          bool_or(completed_at is not null) as done
        from chain_attempt
        where account_id = ${student.id} and item_id in ${sql(ids)}
        group by item_id
      `;
      const state = new Map(mine.map((row) => [row.item_id, row]));
      return {
        ok: true,
        chains: rows.map(
          (row): ChainSummary => ({
            itemId: row.item_id,
            title: (row.body as ChainBody).title,
            nodes: tags
              .filter((tag) => tag.item_id === row.item_id)
              .map((tag) => tag.code),
            inProgress: state.get(row.item_id)?.open ?? false,
            completed: state.get(row.item_id)?.done ?? false,
          }),
        ),
      };
    },

    async chainIntro(sessionToken, itemId) {
      const student = await studentFor(sessionToken);
      if (typeof student === "string") return { ok: false, reason: student };
      // A chain shows worked solutions: it is closed during a checkpoint.
      if (await openCheckpointOf(sql, clock, student.id)) {
        return { ok: false, reason: "checkpoint-open" };
      }
      if (typeof itemId !== "string" || !isUuid(itemId)) {
        return { ok: false, reason: "not-found" };
      }
      const followed = await followedBy(student);
      const [row] = await servedVersions(sql, { itemId, versions: followed });
      if (!row) return { ok: false, reason: "not-found" };
      if (row.type !== "chain") return { ok: false, reason: "not-a-chain" };
      if (!isPlayable(row)) return { ok: false, reason: "not-found" };
      if ((await lockedItems(sql, student.id, followed, [itemId])).has(itemId)) {
        return { ok: false, reason: "locked" };
      }
      const mine = await sql<{ id: string; completed_at: Date | null }[]>`
        select id, completed_at from chain_attempt
        where account_id = ${student.id} and item_id = ${itemId}
      `;
      return {
        ok: true,
        title: (row.body as ChainBody).title,
        openChainAttemptId: mine.find((entry) => entry.completed_at === null)?.id ?? null,
        completed: mine.some((entry) => entry.completed_at !== null),
      };
    },

    async startChain(sessionToken, itemId) {
      const student = await studentFor(sessionToken);
      if (typeof student === "string") return { ok: false, reason: student };
      // A chain shows worked solutions: it is closed during a checkpoint.
      if (await openCheckpointOf(sql, clock, student.id)) {
        return { ok: false, reason: "checkpoint-open" };
      }
      if (typeof itemId !== "string" || !isUuid(itemId)) {
        return { ok: false, reason: "not-found" };
      }
      const followed = await followedBy(student);
      const [row] = await servedVersions(sql, { itemId, versions: followed });
      if (!row) return { ok: false, reason: "not-found" };
      if (row.type !== "chain") return { ok: false, reason: "not-a-chain" };
      if (!isPlayable(row)) return { ok: false, reason: "not-found" };
      if ((await lockedItems(sql, student.id, followed, [itemId])).has(itemId)) {
        return { ok: false, reason: "locked" };
      }
      for (let tries = 0; ; tries += 1) {
        // The partial unique index decides between two starts sent at once.
        const [created] = await sql<{ id: string }[]>`
          insert into chain_attempt (account_id, item_id, item_version_id, started_at)
          values (${student.id}, ${row.item_id}, ${row.id}, ${clock.now()})
          on conflict (account_id, item_id) where completed_at is null do nothing
          returning id
        `;
        if (created) return { ok: true, chainAttemptId: created.id, resumed: false };
        // It may be on an earlier approved version: the one that was served.
        const [existing] = await sql<{ id: string }[]>`
          select id from chain_attempt
          where account_id = ${student.id} and item_id = ${row.item_id}
            and completed_at is null
        `;
        if (existing) return { ok: true, chainAttemptId: existing.id, resumed: true };
        // Completed in between: the next insert goes through.
        if (tries >= 3) throw new Error("Could not open a chain attempt");
      }
    },

    async chain(sessionToken, chainAttemptId) {
      const student = await studentFor(sessionToken);
      if (typeof student === "string") return { ok: false, reason: student };
      // A chain shows worked solutions: it is closed during a checkpoint.
      if (await openCheckpointOf(sql, clock, student.id)) {
        return { ok: false, reason: "checkpoint-open" };
      }
      const row = await liveChain(student, chainAttemptId);
      if (!row) return { ok: false, reason: "not-found" };
      return { ok: true, chain: viewOf(row) };
    },

    async advanceChain(sessionToken, chainAttemptId) {
      const student = await studentFor(sessionToken);
      if (typeof student === "string") return { ok: false, reason: student };
      // A chain shows worked solutions: it is closed during a checkpoint.
      if (await openCheckpointOf(sql, clock, student.id)) {
        return { ok: false, reason: "checkpoint-open" };
      }
      const row = await liveChain(student, chainAttemptId);
      if (!row) return { ok: false, reason: "not-found" };
      if (row.completed_at !== null) return { ok: false, reason: "already-completed" };
      const stages = stagesOf(row);
      // The worked example is read, not answered: it is left at will. The
      // half-worked stage is left once each of its steps is behind.
      if (row.stage === SOLO || (row.stage === HALF && row.step < stages[HALF]!.steps.length)) {
        return { ok: false, reason: "stage-incomplete" };
      }
      const next = row.stage + 1;
      // Conditional: of two requests sent at once, one moves the chain.
      await sql`
        update chain_attempt
        set stage = ${next}, step = ${nextProduced(stages[next]!, 0)}, step_wrong = 0
        where id = ${row.chain_attempt_id} and stage = ${row.stage}
          and step = ${row.step} and completed_at is null
      `;
      return { ok: true, stage: STAGE_KINDS[next]! };
    },

    async proposeStep(sessionToken, chainAttemptId, text) {
      const student = await studentFor(sessionToken);
      if (typeof student === "string") return { ok: false, reason: student };
      // A chain shows worked solutions: it is closed during a checkpoint.
      if (await openCheckpointOf(sql, clock, student.id)) {
        return { ok: false, reason: "checkpoint-open" };
      }
      const row = await liveChain(student, chainAttemptId);
      if (!row) return { ok: false, reason: "not-found" };
      const cursor = cursorOf(row);
      if (!cursor) return { ok: false, reason: "nothing-to-propose" };
      if (
        typeof text !== "string" ||
        text.trim() === "" ||
        text.length > MAX_PROPOSAL ||
        text.includes("\u0000")
      ) {
        return { ok: false, reason: "invalid-answer" };
      }
      const { stage, step } = cursor;
      const outcome = await mathsChecker.check(text, stage.steps[step]!.expected!);
      if (outcome === "unparseable") return { ok: false, reason: "unparseable-answer" };
      // No verdict is never a wrong step.
      if (outcome !== "equivalent" && outcome !== "different") {
        return { ok: false, reason: "checker-unavailable" };
      }
      // The step the proposal reaches: the current one, or a later one the
      // student must produce, by a route that skips the steps between.
      let reached = outcome === "equivalent" ? step : null;
      for (const later of shortcutTargets(stage, step)) {
        if (reached !== null) break;
        const verdict = await mathsChecker.check(text, stage.steps[later]!.expected!);
        // Without a verdict on a later step the proposal cannot be called wrong.
        if (verdict === "timeout" || verdict === "unavailable") {
          return { ok: false, reason: "checker-unavailable" };
        }
        if (verdict === "equivalent") reached = later;
      }

      if (reached === null) {
        const moved = await move(student, row, { wrong: true });
        if (moved !== "moved") return { ok: false, reason: "out-of-date" };
        return {
          ok: true,
          accepted: false,
          firstWrongStep: { stage: stage.kind, step },
          wrongProposals: row.step_wrong + 1,
          canReveal: row.step_wrong + 1 >= WRONG_BEFORE_REVEAL,
        };
      }
      const marks: Marks = { ...row.marks };
      let covered = 0;
      for (let index = step; index < reached; index += 1) {
        if (!produced(stage, index)) continue;
        marks[markKey(row.stage, index)] = "covered";
        covered += 1;
      }
      const next = nextProduced(stage, reached + 1);
      const moved = await move(student, row, { wrong: false, step: next, marks });
      if (moved === "withdrawn") return { ok: false, reason: "not-found" };
      if (moved === "out-of-date") return { ok: false, reason: "out-of-date" };
      return {
        ok: true,
        accepted: true,
        covered,
        stageComplete: next >= stage.steps.length,
        completed: moved === "completed",
      };
    },

    async revealStep(sessionToken, chainAttemptId) {
      const student = await studentFor(sessionToken);
      if (typeof student === "string") return { ok: false, reason: student };
      // No solution is shown while a checkpoint is open.
      if (await openCheckpointOf(sql, clock, student.id)) {
        return { ok: false, reason: "checkpoint-open" };
      }
      const row = await liveChain(student, chainAttemptId);
      if (!row) return { ok: false, reason: "not-found" };
      const cursor = cursorOf(row);
      if (!cursor) return { ok: false, reason: "nothing-to-propose" };
      if (row.step_wrong < WRONG_BEFORE_REVEAL) {
        return { ok: false, reason: "reveal-not-allowed" };
      }
      const { stage, step } = cursor;
      const next = nextProduced(stage, step + 1);
      const moved = await move(student, row, {
        wrong: false,
        step: next,
        marks: { ...row.marks, [markKey(row.stage, step)]: "revealed" },
      });
      if (moved === "withdrawn") return { ok: false, reason: "not-found" };
      if (moved === "out-of-date") return { ok: false, reason: "out-of-date" };
      return {
        ok: true,
        step: { text: stage.steps[step]!.text, expected: stage.steps[step]!.expected! },
        stageComplete: next >= stage.steps.length,
        completed: moved === "completed",
      };
    },
  };
}
