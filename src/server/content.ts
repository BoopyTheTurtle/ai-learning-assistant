import { createHash } from "node:crypto";
import type postgres from "postgres";
import type { Sql, TransactionSql } from "postgres";
import { accountForSession } from "./accounts.ts";
import type {
  App,
  AppDeps,
  ChainStageKind,
  ItemBody,
  ItemStatus,
  ItemType,
  ItemVersion,
  NodeType,
  Pool,
  PracticeBody,
  PracticeItem,
  ReviewItem,
  Withdrawal,
} from "./app.ts";
import {
  checksFor,
  mathsCheck,
  repeatsAnother,
  runChecker,
  runChecks,
  unsettled,
} from "./item-checks.ts";
import { isNodeCode, isRecord, isUuid, versionsFollowed } from "./programme.ts";
import { staffFor } from "./roles.ts";

type ContentOperations = Pick<
  App,
  | "importItems"
  | "listItems"
  | "reviewItem"
  | "withdrawItem"
  | "reinstateItem"
  | "itemHistory"
  | "practiceItems"
  | "setNonCommercialPool"
  | "nonCommercialPool"
>;

// Limits on untrusted input: generous for any real item, and small enough
// that a hostile or broken batch is refused before it costs anything.
const MAX_ITEMS = 2000;
const MAX_NODES_PER_ITEM = 20;
const MAX_TEXT = 20_000;
const MAX_FIELD = 500;
const MAX_STEPS = 30;
const MAX_ANSWERS = 20;
const MAX_GRID = 50;
const MAX_MINUTES = 600;
const MAX_POINTS = 100;
const MAX_REASON = 1000;

const ITEM_TYPES: readonly ItemType[] = [
  "recall",
  "short-answer",
  "qcm",
  "chain",
  "exam-task",
  "summary",
];
const POOLS: readonly Pool[] = ["open", "share-alike", "non-commercial"];
const STATUSES: readonly ItemStatus[] = [
  "pending",
  "approved",
  "rejected",
  "superseded",
];
const EDITABLE = ["body", "source", "licence", "attribution", "pool"] as const;
const STAGES: readonly ChainStageKind[] = ["worked", "half", "solo"];

const NON_COMMERCIAL_SWITCH = "non-commercial-pool";

const isPool = (value: unknown): value is Pool =>
  (POOLS as readonly unknown[]).includes(value);

/**
 * Reads the fields of one untrusted object, collecting a problem for every
 * field that is missing, of the wrong type, out of range, or not expected.
 */
function reader(value: unknown, where: string, problems: string[]) {
  const record = isRecord(value) ? value : null;
  if (!record) problems.push(`${where}: an object is required.`);
  const seen = new Set<string>();
  const get = (field: string): unknown => {
    seen.add(field);
    return record?.[field];
  };
  const cleanText = (raw: unknown, max: number): raw is string =>
    typeof raw === "string" &&
    raw.trim() !== "" &&
    raw.length <= max &&
    !raw.includes("\u0000");

  return {
    ok: record !== null,
    get,
    /** A non-empty text, stored as given. */
    text(field: string): string {
      const raw = get(field);
      if (cleanText(raw, MAX_TEXT)) return raw;
      if (record) {
        problems.push(
          `${where}.${field}: a non-empty text of at most ${MAX_TEXT} characters is required.`,
        );
      }
      return "";
    },
    optionalText(field: string): string | undefined {
      const raw = get(field);
      if (raw === undefined || cleanText(raw, MAX_TEXT)) return raw;
      problems.push(
        `${where}.${field}: when given, a non-empty text of at most ${MAX_TEXT} characters is required.`,
      );
      return undefined;
    },
    /** A list of `min` to `max` entries, or an empty list and a problem. */
    list(field: string, min: number, max: number): unknown[] {
      const raw = get(field);
      if (Array.isArray(raw) && raw.length >= min && raw.length <= max) {
        return raw;
      }
      if (record) {
        problems.push(
          min === max
            ? `${where}.${field}: a list of exactly ${min} entries is required.`
            : `${where}.${field}: a list of ${min} to ${max} entries is required.`,
        );
      }
      return [];
    },
    /** Call last: every field not read above is refused. */
    end(): void {
      for (const field of Object.keys(record ?? {})) {
        if (!seen.has(field)) problems.push(`${where}.${field}: unknown field.`);
      }
    },
  };
}

/** A list whose every entry is a non-empty text. */
function texts(entries: unknown[], where: string, problems: string[]): string[] {
  return entries.map((entry, index) => {
    if (
      typeof entry === "string" &&
      entry.trim() !== "" &&
      entry.length <= MAX_TEXT &&
      !entry.includes("\u0000")
    ) {
      return entry;
    }
    problems.push(`${where}[${index}]: a non-empty text is required.`);
    return "";
  });
}

/**
 * Checks an untrusted body against the shape its type demands. Returns the
 * body rebuilt from the known fields; problems are added to the list, each
 * naming the field at fault from `body` down.
 */
function checkBody(type: ItemType, value: unknown, problems: string[]): ItemBody {
  const body = reader(value, "body", problems);
  if (!body.ok) return { text: "" };

  switch (type) {
    case "recall": {
      const checked = { prompt: body.text("prompt"), answer: body.text("answer") };
      body.end();
      return checked;
    }
    case "short-answer": {
      const prompt = body.text("prompt");
      const answer = body.text("answer");
      const accept = reader(body.get("accept"), "body.accept", problems);
      let rule:
        | { kind: "maths"; expected: string }
        | { kind: "text"; answers: string[] } = { kind: "text", answers: [] };
      if (accept.ok) {
        const kind = accept.get("kind");
        if (kind === "maths") {
          rule = { kind, expected: accept.text("expected") };
          accept.end();
        } else if (kind === "text") {
          rule = {
            kind,
            answers: texts(
              accept.list("answers", 1, MAX_ANSWERS),
              "body.accept.answers",
              problems,
            ),
          };
          accept.end();
        } else {
          problems.push(`body.accept.kind: "maths" or "text" is required.`);
        }
      }
      const explanation = body.optionalText("explanation");
      body.end();
      return {
        prompt,
        answer,
        accept: rule,
        ...(explanation === undefined ? {} : { explanation }),
      };
    }
    case "qcm": {
      const prompt = body.text("prompt");
      const choices = texts(body.list("choices", 2, 6), "body.choices", problems);
      const correct = body.get("correct");
      const given = body.get("choices");
      const count = Array.isArray(given) ? given.length : 0;
      if (
        !Number.isInteger(correct) ||
        (correct as number) < 0 ||
        (correct as number) >= count
      ) {
        problems.push("body.correct: the index of one of the choices is required.");
      }
      const explanation = body.optionalText("explanation");
      body.end();
      return {
        prompt,
        choices,
        correct: correct as number,
        ...(explanation === undefined ? {} : { explanation }),
      };
    }
    case "chain": {
      const title = body.text("title");
      const stages = body.list("stages", STAGES.length, STAGES.length).map((raw, index) => {
        const where = `body.stages[${index}]`;
        const stage = reader(raw, where, problems);
        if (stage.get("kind") !== STAGES[index] && stage.ok) {
          problems.push(
            `${where}.kind: "${STAGES[index]}" is required here; the stages are ${STAGES.join(", ")}, in that order.`,
          );
        }
        const statement = stage.text("statement");
        const steps = stage.list("steps", 1, MAX_STEPS).map((rawStep, stepIndex) => {
          const step = reader(rawStep, `${where}.steps[${stepIndex}]`, problems);
          const text = step.text("text");
          const expected = step.optionalText("expected");
          const given = step.get("given");
          if (given !== undefined && typeof given !== "boolean") {
            problems.push(
              `${where}.steps[${stepIndex}].given: true or false is required.`,
            );
          }
          // A step the student must produce is checked against its expected
          // expression: every step of the solo stage, and the steps of the
          // half-worked stage that are not given.
          const produced =
            STAGES[index] === "solo" || (STAGES[index] === "half" && given !== true);
          if (step.ok && produced && step.get("expected") === undefined) {
            problems.push(
              `${where}.steps[${stepIndex}].expected: the expected expression is required for a step the student must produce.`,
            );
          }
          step.end();
          return {
            text,
            ...(expected === undefined ? {} : { expected }),
            ...(given === true ? { given } : {}),
          };
        });
        // The steps shown come first: a given step after one to find would
        // give that one away.
        if (STAGES[index] === "half") {
          const firstToFind = steps.findIndex((step) => !step.given);
          steps.forEach((step, stepIndex) => {
            if (step.given && firstToFind >= 0 && stepIndex > firstToFind) {
              problems.push(
                `${where}.steps[${stepIndex}].given: a given step must come before every step left to complete.`,
              );
            }
          });
        }
        // The half-worked stage shows some steps and asks for the others.
        const shown = steps.filter((step) => step.given).length;
        if (
          STAGES[index] === "half" &&
          steps.length > 0 &&
          (shown === 0 || shown === steps.length)
        ) {
          problems.push(
            `${where}.steps: at least one step marked given and one left to complete are required.`,
          );
        }
        stage.end();
        return { kind: STAGES[index]!, statement, steps };
      });
      body.end();
      return { title, stages };
    }
    case "exam-task": {
      const statement = body.text("statement");
      const duration = body.get("durationMinutes");
      if (
        !Number.isInteger(duration) ||
        (duration as number) < 1 ||
        (duration as number) > MAX_MINUTES
      ) {
        problems.push(
          `body.durationMinutes: a whole number of minutes from 1 to ${MAX_MINUTES} is required.`,
        );
      }
      const grid = body.list("grid", 1, MAX_GRID).map((raw, index) => {
        const where = `body.grid[${index}]`;
        const line = reader(raw, where, problems);
        const criterion = line.text("criterion");
        const points = line.get("points");
        if (
          line.ok &&
          !(
            typeof points === "number" &&
            Number.isFinite(points) &&
            points > 0 &&
            points <= MAX_POINTS
          )
        ) {
          problems.push(
            `${where}.points: a number above 0 and at most ${MAX_POINTS} is required.`,
          );
        }
        line.end();
        return { criterion, points: points as number };
      });
      body.end();
      return { statement, durationMinutes: duration as number, grid };
    }
    case "summary": {
      const checked = { text: body.text("text") };
      body.end();
      return checked;
    }
  }
}

/**
 * A source, licence, or attribution: a short text, trimmed. It may be empty
 * while the item waits for review, never once it is approved.
 */
function checkCredit(value: unknown, where: string, problems: string[]): string {
  if (
    typeof value === "string" &&
    value.length <= MAX_FIELD &&
    !value.includes("\u0000")
  ) {
    return value.trim();
  }
  problems.push(`${where}: a text of at most ${MAX_FIELD} characters is required.`);
  return "";
}

type Draft = {
  ref: string;
  nodes: string[];
  type: ItemType;
  source: string;
  licence: string;
  attribution: string;
  pool: Pool;
  body: ItemBody;
};

/**
 * Checks everything about a batch that needs no database. Problems name the
 * item by its ref, or by its place in the list when the ref is unusable.
 */
function checkBatch(
  input: unknown,
  problems: string[],
): { programme: string; items: Draft[] } {
  const empty = { programme: "", items: [] };
  if (!isRecord(input)) {
    problems.push("The document must be a JSON object.");
    return empty;
  }
  const programme = input.programme;
  if (
    typeof programme !== "string" ||
    !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(programme) ||
    programme.length > MAX_FIELD
  ) {
    problems.push("programme: the key of a loaded programme is required.");
  }
  if (
    !Array.isArray(input.items) ||
    input.items.length === 0 ||
    input.items.length > MAX_ITEMS
  ) {
    problems.push(`items: a list of 1 to ${MAX_ITEMS} items is required.`);
    return empty;
  }

  const refs = new Set<string>();
  const items = input.items.map((raw, index): Draft => {
    const blank: Draft = {
      ref: "",
      nodes: [],
      type: "summary",
      source: "",
      licence: "",
      attribution: "",
      pool: "open",
      body: { text: "" },
    };
    if (
      !isRecord(raw) ||
      typeof raw.ref !== "string" ||
      !/^[A-Za-z0-9._:-]{1,100}$/.test(raw.ref)
    ) {
      problems.push(
        `items[${index}]: an item needs a ref of letters, digits, dots, colons, and hyphens.`,
      );
      return blank;
    }
    const ref = raw.ref;
    const mine: string[] = [];
    if (refs.has(ref)) mine.push("ref: this ref appears twice in the batch.");
    refs.add(ref);

    const type = raw.type as ItemType;
    const knownType = ITEM_TYPES.includes(type);
    if (!knownType) {
      mine.push(`type: one of ${ITEM_TYPES.join(", ")} is required.`);
    }
    const source = checkCredit(raw.source, "source", mine);
    const licence = checkCredit(raw.licence, "licence", mine);
    const attribution = checkCredit(raw.attribution, "attribution", mine);
    if (!isPool(raw.pool)) {
      mine.push(`pool: one of ${POOLS.join(", ")} is required.`);
    }
    let nodes: string[] = [];
    if (
      Array.isArray(raw.nodes) &&
      raw.nodes.length >= 1 &&
      raw.nodes.length <= MAX_NODES_PER_ITEM &&
      raw.nodes.every(isNodeCode)
    ) {
      nodes = [...new Set(raw.nodes as string[])];
    } else {
      mine.push(
        `nodes: a list of 1 to ${MAX_NODES_PER_ITEM} node codes is required.`,
      );
    }
    const body = knownType ? checkBody(type, raw.body, mine) : blank.body;

    problems.push(...mine.map((problem) => `${ref}: ${problem}`));
    return {
      ref,
      nodes,
      type,
      source,
      licence,
      attribution,
      pool: raw.pool as Pool,
      body,
    };
  });
  return { programme: typeof programme === "string" ? programme : "", items };
}

/** JSON with object keys sorted, so that equal bodies compare equal. */
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (isRecord(value)) {
    return `{${Object.keys(value)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonical(value[key])}`)
      .join(",")}}`;
  }
  return JSON.stringify(value);
}

const sameSet = (a: string[], b: string[]) =>
  a.length === b.length && a.every((entry) => b.includes(entry));

/**
 * The key under which one student sees one stored choice. `seed` must be a
 * value no student ever receives: the keys then say nothing of the stored
 * order, and one student's keys are useless to another.
 */
function choiceKey(seed: string, accountId: string, index: number): string {
  return createHash("sha256")
    .update(`${seed}:${accountId}:${index}`)
    .digest("hex")
    .slice(0, 16);
}

/**
 * A QCM's choices as one student sees them: each under its key, in an order
 * fixed for that student and that seed.
 */
export function shuffledChoices(
  seed: string,
  accountId: string,
  choices: string[],
): { key: string; text: string }[] {
  return choices
    .map((text, index) => ({ key: choiceKey(seed, accountId, index), text }))
    .sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
}

/** The stored index behind a key from `shuffledChoices`, or null. */
export function choiceIndexFor(
  seed: string,
  accountId: string,
  count: number,
  key: string,
): number | null {
  for (let index = 0; index < count; index += 1) {
    if (choiceKey(seed, accountId, index) === key) return index;
  }
  return null;
}

/**
 * Server-internal, for grading: the stored index of the choice a student
 * names by its key, or null when the key is not one this student was served
 * for this version of the item.
 */
export async function qcmChoiceIndex(
  sql: Sql,
  answer: { accountId: string; itemId: string; version: number; key: string },
): Promise<number | null> {
  if (
    !isUuid(answer.itemId) ||
    !Number.isInteger(answer.version) ||
    typeof answer.key !== "string"
  ) {
    return null;
  }
  const [row] = await sql<{ id: string; body: ItemBody }[]>`
    select version.id, version.body from content_item_version version
    join content_item item on item.id = version.item_id
    where item.id = ${answer.itemId} and item.type = 'qcm'
      and version.version = ${answer.version}
  `;
  if (!row) return null;
  const { choices } = row.body as Extract<ItemBody, { choices: unknown }>;
  return choiceIndexFor(row.id, answer.accountId, choices.length, answer.key);
}

/**
 * What a student sees of a body: the question, never the answer. The seed
 * and the account fix the order of a QCM's choices.
 */
function studentSafe(
  type: ItemType,
  stored: ItemBody,
  seed: string,
  accountId: string,
): PracticeBody {
  const body = stored as Record<string, unknown>;
  switch (type) {
    case "recall":
    case "short-answer":
      return { prompt: body.prompt as string };
    case "qcm":
      return {
        prompt: body.prompt as string,
        choices: shuffledChoices(seed, accountId, body.choices as string[]),
      };
    case "chain": {
      const chain = stored as Extract<ItemBody, { stages: unknown }>;
      return {
        title: chain.title,
        stages: chain.stages.map((stage) => ({
          kind: stage.kind,
          statement: stage.statement,
          steps:
            stage.kind === "worked"
              ? // The worked example is shown whole.
                stage.steps.map(({ text, expected }) => ({
                  text,
                  ...(expected === undefined ? {} : { expected }),
                }))
              : stage.kind === "half"
                ? // The given steps, and the place of each one to find. The
                  // expected values are the answers: never sent.
                  stage.steps.map((step) =>
                    step.given ? { text: step.text } : { blank: true as const },
                  )
                : null,
        })),
      };
    }
    case "exam-task": {
      // The marking grid is the examiner's; the student learns the total.
      const task = stored as Extract<ItemBody, { grid: unknown }>;
      const total = task.grid.reduce((sum, line) => sum + line.points, 0);
      return {
        statement: task.statement,
        durationMinutes: task.durationMinutes,
        totalPoints: Math.round(total * 100) / 100,
      };
    }
    case "summary":
      return { text: body.text as string };
  }
}

type VersionRow = {
  id: string;
  version: number;
  status: ItemStatus;
  body: ItemBody;
  source: string;
  licence: string;
  attribution: string;
  pool: Pool;
  reject_reason: string | null;
  reviewed_by_email: string | null;
  reviewed_at: Date | null;
  created_at: Date;
};

type WithdrawalRow = {
  withdrawn_at: Date | null;
  withdrawn_by_email: string | null;
  withdrawn_reason: string | null;
};

const withdrawalOf = (row: WithdrawalRow): Withdrawal | null =>
  row.withdrawn_at === null
    ? null
    : {
        by: row.withdrawn_by_email,
        at: row.withdrawn_at,
        reason: row.withdrawn_reason ?? "",
      };

type Content = {
  body: ItemBody;
  source: string;
  licence: string;
  attribution: string;
  pool: Pool;
};

const sameContent = (a: Content, b: Content) =>
  canonical(a.body) === canonical(b.body) &&
  a.source === b.source &&
  a.licence === b.licence &&
  a.attribution === b.attribution &&
  a.pool === b.pool;

const hasCredits = (version: {
  source: string;
  licence: string;
  attribution: string;
}) =>
  version.source !== "" && version.licence !== "" && version.attribution !== "";

/** A reason typed by a reviewer, trimmed, or null when it will not do. */
function checkReason(value: unknown): string | null {
  return typeof value === "string" &&
    value.trim() !== "" &&
    value.length <= MAX_REASON &&
    !value.includes("\u0000")
    ? value.trim()
    : null;
}

/** The ids of a node and of every node beneath it. */
export async function nodesUnder(sql: Sql, rootIds: string[]): Promise<string[]> {
  if (rootIds.length === 0) return [];
  const rows = await sql<{ id: string }[]>`
    with recursive under as (
      select id from node where id in ${sql(rootIds)}
      union
      select node.id from node join under on node.parent_id = under.id
    )
    select id from under
  `;
  return rows.map((row) => row.id);
}

/**
 * The types of item a student answers and has graded here: the ones that
 * produce learning events. `practice.ts` says how each is answered.
 */
export const ANSWERED_TYPES: readonly ItemType[] = ["recall", "short-answer", "qcm"];

/** The approved version of an item that students receive, with its item. */
export type ServedRow = VersionRow & { item_id: string; ref: string; type: ItemType };

/**
 * Which items to look at: those tagged to one of the nodes, one item or some
 * items if they belong to one of the programme versions, or every item of
 * the versions.
 */
export type ServedScope =
  | { under: string[] }
  | { itemId: string; versions: string[] }
  | { itemIds: string[]; versions: string[] }
  | { versions: string[] };

/**
 * Server-internal. The gate every student-facing read goes through: only
 * approved versions of items in circulation are read at all. The newest
 * approved version of each item is served, whatever was imported or rejected
 * after it. Sorted by ref.
 */
export async function servedVersions(
  sql: Sql,
  scope: ServedScope,
): Promise<ServedRow[]> {
  const ids = "under" in scope ? scope.under : scope.versions;
  if (ids.length === 0) return [];
  if ("itemIds" in scope && scope.itemIds.length === 0) return [];
  const within =
    "itemIds" in scope
      ? sql`item.id in ${sql(scope.itemIds)}
          and item.programme_version_id in ${sql(scope.versions)}`
      : "under" in scope
      ? sql`exists (
          select 1 from content_item_node tag
          where tag.item_id = item.id and tag.node_id in ${sql(scope.under)}
        )`
      : "itemId" in scope
        ? sql`item.id = ${scope.itemId}
            and item.programme_version_id in ${sql(scope.versions)}`
        : sql`item.programme_version_id in ${sql(scope.versions)}`;
  const rows = await sql<ServedRow[]>`
    select distinct on (item.id) version.*, item.id as item_id, item.ref,
      item.type
    from content_item item
    join content_item_version version
      on version.item_id = item.id and version.status = 'approved'
    where item.withdrawn_at is null and ${within}
    order by item.id, version.version desc
  `;
  const [nonCommercial] = await sql<{ value: unknown }[]>`
    select value from setting where key = ${NON_COMMERCIAL_SWITCH}
  `;
  return (
    rows
      // The pool of the newest approved version decides: an older version
      // in another pool is not served in its place.
      .filter((row) => row.pool !== "non-commercial" || nonCommercial?.value === true)
      .sort((a, b) => (a.ref < b.ref ? -1 : a.ref > b.ref ? 1 : 0))
  );
}

/** A served version as one student receives it: never the answer. */
export function practiceItemOf(row: ServedRow, accountId: string): PracticeItem {
  return {
    id: row.item_id,
    version: row.version,
    type: row.type,
    // The version row's id never leaves the server: it seeds the order and
    // the keys of a QCM's choices.
    body: studentSafe(row.type, row.body, row.id, accountId),
    teacherChecked: true,
    source: row.source,
    licence: row.licence,
    attribution: row.attribution,
  };
}

/**
 * Server-internal. Pulls an item from circulation: it is served to no one
 * until a reviewer reinstates it or approves a newer version. `actor` is null
 * when the pull is automatic, as after repeated student flags. Safe inside a
 * transaction or outside one: the update is conditional.
 */
export async function withdrawItemById(
  sql: Sql | TransactionSql,
  input: {
    itemId: string;
    reason: string;
    actor: { id: string; email: string } | null;
    at: Date;
  },
): Promise<"withdrawn" | "not-found" | "not-approved" | "already-withdrawn"> {
  const [done] = await sql<{ id: string }[]>`
    update content_item
    set withdrawn_at = ${input.at},
      withdrawn_by = ${input.actor?.id ?? null},
      withdrawn_by_email = ${input.actor?.email ?? null},
      withdrawn_reason = ${input.reason}
    where id = ${input.itemId}
      and withdrawn_at is null
      and exists (
        select 1 from content_item_version version
        where version.item_id = content_item.id and version.status = 'approved'
      )
    returning id
  `;
  if (done) return "withdrawn";
  const [item] = await sql<{ withdrawn_at: Date | null }[]>`
    select withdrawn_at from content_item where id = ${input.itemId}
  `;
  if (!item) return "not-found";
  return item.withdrawn_at ? "already-withdrawn" : "not-approved";
}

export function contentOperations({ sql, clock, mathsChecker }: AppDeps): ContentOperations {
  const staff = (sessionToken: string | undefined, minimum: "reviewer" | "admin") =>
    staffFor({ sql, clock }, sessionToken, minimum);

  const poolSwitch = async () => {
    const [row] = await sql<
      { value: unknown; updated_by_email: string | null; updated_at: Date }[]
    >`
      select value, updated_by_email, updated_at from setting
      where key = ${NON_COMMERCIAL_SWITCH}
    `;
    return {
      enabled: row?.value === true,
      changedBy: row?.updated_by_email ?? null,
      changedAt: row?.updated_at ?? null,
    };
  };

  return {
    async importItems(sessionToken, input) {
      const admin = await staff(sessionToken, "admin");
      if (typeof admin === "string") return { ok: false, reason: admin };
      const problems: string[] = [];
      const batch = checkBatch(input, problems);
      if (batch.programme === "" || batch.items.length === 0) {
        return { ok: false, reason: "invalid-document", problems };
      }
      const now = clock.now();
      // The versions this import adds: the automated checks run on them
      // once the batch is in.
      const added: string[] = [];

      const imported = await sql.begin(async (tx) => {
        // One import per programme at a time, so that two batches naming the
        // same new ref cannot both create it.
        await tx`select pg_advisory_xact_lock(hashtext(${`content:${batch.programme}`}))`;
        const [version] = await tx<{ id: string; signed_off_at: Date | null }[]>`
          select id, signed_off_at from programme_version
          where key = ${batch.programme}
        `;
        if (!version) return { ok: false, reason: "unknown-programme" } as const;
        // A draft tree may still be replaced; nothing can hang from it yet.
        if (!version.signed_off_at) {
          return { ok: false, reason: "programme-not-signed-off" } as const;
        }

        const nodeIds = new Map(
          (
            await tx<{ id: string; code: string }[]>`
              select id, code from node where programme_version_id = ${version.id}
            `
          ).map((row) => [row.code, row.id]),
        );
        // Locked against a reviewer deciding on these items meanwhile.
        const existing = new Map(
          (
            await tx<{ id: string; ref: string; type: ItemType }[]>`
              select id, ref, type from content_item
              where programme_version_id = ${version.id}
                and ref in ${tx(batch.items.map((item) => item.ref))}
              order by id
              for update
            `
          ).map((row) => [row.ref, row]),
        );
        const ids = [...existing.values()].map((row) => row.id);
        const versions =
          ids.length === 0
            ? []
            : await tx<(VersionRow & { item_id: string })[]>`
                select * from content_item_version
                where item_id in ${tx(ids)} order by version
              `;
        const tags =
          ids.length === 0
            ? []
            : await tx<{ item_id: string; code: string }[]>`
                select tag.item_id, node.code from content_item_node tag
                join node on node.id = tag.node_id
                where tag.item_id in ${tx(ids)}
              `;

        type Plan =
          | { kind: "create" | "unchanged" }
          | { kind: "revise"; itemId: string; next: number | null; retag: boolean };
        const plans: Plan[] = batch.items.map((draft): Plan => {
          const unknown = draft.nodes.filter((code) => !nodeIds.has(code));
          if (unknown.length > 0) {
            problems.push(
              `${draft.ref}: nodes: ${unknown.join(", ")} is not a node of this programme.`,
            );
          }
          const known = existing.get(draft.ref);
          if (!known) return { kind: "create" };
          if (known.type !== draft.type) {
            problems.push(
              `${draft.ref}: type: this ref is a ${known.type} item; an item keeps its type. Use a new ref.`,
            );
            return { kind: "unchanged" };
          }
          const history = versions.filter((row) => row.item_id === known.id);
          const retag = !sameSet(
            tags.filter((tag) => tag.item_id === known.id).map((tag) => tag.code),
            draft.nodes,
          );
          // Tags are not versioned, so moving an approved item would put it
          // before students under another node without review.
          if (retag && history.some((row) => row.status === "approved")) {
            problems.push(
              `${draft.ref}: nodes: an approved item keeps its nodes. Use a new ref.`,
            );
          }
          // Content the item has already held, at any version, is not news:
          // the original batch may be imported again after a reviewer's edit.
          const same = history.some((row) => sameContent(row, draft));
          if (same && !retag) return { kind: "unchanged" };
          return {
            kind: "revise",
            itemId: known.id,
            next: same ? null : history.at(-1)!.version + 1,
            retag,
          };
        });
        if (problems.length > 0) {
          return { ok: false, reason: "invalid-document", problems } as const;
        }

        const insertVersion = async (itemId: string, number: number, draft: Draft) => {
          const [row] = await tx<{ id: string }[]>`
            insert into content_item_version (item_id, version, body, source,
              licence, attribution, pool, status, created_at)
            values (${itemId}, ${number}, ${tx.json(draft.body as postgres.JSONValue)},
              ${draft.source}, ${draft.licence}, ${draft.attribution},
              ${draft.pool}, 'pending', ${now})
            returning id
          `;
          // No verdict yet: the version cannot be approved until the checks
          // below have run, or are run again should they be cut short.
          await tx`
            insert into item_check (item_version_id, maths_outcome,
              maths_findings, terms)
            values (${row!.id}, 'pending', '[]', '[]')
          `;
          added.push(row!.id);
        };
        const insertTags = async (itemId: string, draft: Draft) => {
          for (const code of draft.nodes) {
            await tx`
              insert into content_item_node (item_id, node_id)
              values (${itemId}, ${nodeIds.get(code)!})
            `;
          }
        };
        for (const [index, draft] of batch.items.entries()) {
          const plan = plans[index]!;
          if (plan.kind === "create") {
            const [item] = await tx<{ id: string }[]>`
              insert into content_item (programme_version_id, ref, type, created_at)
              values (${version.id}, ${draft.ref}, ${draft.type}, ${now})
              returning id
            `;
            await insertTags(item!.id, draft);
            await insertVersion(item!.id, 1, draft);
          } else if (plan.kind === "revise") {
            if (plan.retag) {
              await tx`delete from content_item_node where item_id = ${plan.itemId}`;
              await insertTags(plan.itemId, draft);
            }
            // An earlier version is never overwritten, approved or not; one
            // still waiting gives way to the new one.
            if (plan.next !== null) {
              await tx`
                update content_item_version set status = 'superseded'
                where item_id = ${plan.itemId} and status = 'pending'
              `;
              await insertVersion(plan.itemId, plan.next, draft);
            }
          }
        }
        const count = (kind: Plan["kind"]) =>
          plans.filter((plan) => plan.kind === kind).length;
        return {
          ok: true,
          programmeId: version.id,
          created: count("create"),
          revised: count("revise"),
          unchanged: count("unchanged"),
        } as const;
      });
      // Outside the transaction: the maths checker is a network service. The
      // batch is in whatever becomes of the checks: versions they did not
      // reach stay pending, and a reviewer runs them again.
      if (imported.ok) {
        try {
          await runChecks({ sql, clock, mathsChecker }, added);
        } catch (error) {
          // The kind of error and its code only: the object may carry a
          // query's parameters, item text among them.
          const name = error instanceof Error ? error.name : typeof error;
          const code =
            typeof error === "object" && error !== null && "code" in error
              ? String((error as { code: unknown }).code)
              : "none";
          console.error(
            `The draft checks stopped (${name}, code ${code}); the versions they did not reach stay pending.`,
          );
        }
      }
      return imported;
    },

    async listItems(sessionToken, filter) {
      const reviewer = await staff(sessionToken, "reviewer");
      if (typeof reviewer === "string") return { ok: false, reason: reviewer };
      const { programmeId, status, node, withdrawn, flagged } = filter;
      if (typeof programmeId !== "string" || !isUuid(programmeId)) {
        return { ok: true, items: [] };
      }
      if (status !== undefined && !STATUSES.includes(status)) {
        return { ok: true, items: [] };
      }
      let under: string[] | null = null;
      if (node !== undefined) {
        if (!isNodeCode(node)) return { ok: true, items: [] };
        const roots = await sql<{ id: string }[]>`
          select id from node
          where programme_version_id = ${programmeId} and code = ${node}
        `;
        under = await nodesUnder(sql, roots.map((row) => row.id));
        if (under.length === 0) return { ok: true, items: [] };
      }

      const rows = await sql<
        (VersionRow &
          WithdrawalRow & {
            item_id: string;
            ref: string;
            type: ItemType;
            approved_version: number | null;
            flag_count: number;
            served_version_id: string | null;
          })[]
      >`
        select latest.*, item.id as item_id, item.ref, item.type,
          item.withdrawn_at, item.withdrawn_by_email, item.withdrawn_reason,
          (
            select max(version) from content_item_version
            where item_id = item.id and status = 'approved'
          ) as approved_version,
          flags.count as flag_count, flags.served_version_id
        from content_item item
        -- The student flags on the version students receive: the newest
        -- approved one.
        join lateral (
          select count(flag.id)::int as count,
            (array_agg(served.id))[1] as served_version_id
          from (
            select id from content_item_version
            where item_id = item.id and status = 'approved'
            order by version desc limit 1
          ) served
          left join item_flag flag on flag.item_version_id = served.id
        ) flags on true
        join lateral (
          select * from content_item_version
          where item_id = item.id
          order by version desc limit 1
        ) latest on true
        where item.programme_version_id = ${programmeId}
          ${status ? sql`and latest.status = ${status}` : sql``}
          ${
            withdrawn === true
              ? sql`and item.withdrawn_at is not null`
              : withdrawn === false
                ? sql`and item.withdrawn_at is null`
                : sql``
          }
          ${
            flagged === true
              ? sql`and flags.count > 0`
              : flagged === false
                ? sql`and flags.count = 0`
                : sql``
          }
          ${
            under
              ? sql`and exists (
                  select 1 from content_item_node tag
                  where tag.item_id = item.id and tag.node_id in ${sql(under)}
                )`
              : sql``
          }
        order by item.ref
      `;
      if (rows.length === 0) return { ok: true, items: [] };
      const tags = await sql<
        { item_id: string; code: string; type: NodeType; wording: string }[]
      >`
        select tag.item_id, node.code, node.type, node.wording
        from content_item_node tag
        join node on node.id = tag.node_id
        where tag.item_id in ${sql(rows.map((row) => row.item_id))}
        order by node.code
      `;
      // The texts of the flags of every listed item, in one read.
      const flaggedVersions = rows
        .filter((row) => row.flag_count > 0 && row.served_version_id !== null)
        .map((row) => row.served_version_id!);
      const flags =
        flaggedVersions.length === 0
          ? []
          : await sql<{ item_version_id: string; reason: string; created_at: Date }[]>`
              select item_version_id, reason, created_at from item_flag
              where item_version_id in ${sql(flaggedVersions)}
              order by created_at, seq
            `;
      const checks = await checksFor(sql, rows.map((row) => row.id));
      const items = rows.map(
        (row): ReviewItem => ({
          id: row.item_id,
          ref: row.ref,
          type: row.type,
          source: row.source,
          licence: row.licence,
          attribution: row.attribution,
          pool: row.pool,
          latest: {
            version: row.version,
            status: row.status,
            body: row.body,
            rejectReason: row.reject_reason,
          },
          approvedVersion: row.approved_version,
          flagCount: row.flag_count,
          flags: flags
            .filter((flag) => flag.item_version_id === row.served_version_id)
            .map((flag) => ({ reason: flag.reason, at: flag.created_at })),
          withdrawn: withdrawalOf(row),
          nodes: tags
            .filter((tag) => tag.item_id === row.item_id)
            .map(({ code, type, wording }) => ({ code, type, wording })),
          checks: checks.get(row.id)!,
        }),
      );
      return { ok: true, items };
    },

    async reviewItem(sessionToken, itemId, decision) {
      const reviewer = await staff(sessionToken, "reviewer");
      if (typeof reviewer === "string") return { ok: false, reason: reviewer };
      if (typeof itemId !== "string" || !isUuid(itemId)) {
        return { ok: false, reason: "not-found" };
      }
      const untrusted: unknown = decision;
      if (
        !isRecord(untrusted) ||
        !["approve", "reject", "edit"].includes(untrusted.action as string) ||
        !Number.isInteger(untrusted.version) ||
        (untrusted.version as number) < 1
      ) {
        return { ok: false, reason: "invalid-decision" };
      }
      // An edit that names nothing to change is no edit: it must not pass
      // for an approval.
      if (
        decision.action === "edit" &&
        EDITABLE.every((field) => decision[field] === undefined)
      ) {
        return { ok: false, reason: "invalid-decision" };
      }
      let rejectReason = "";
      if (decision.action === "reject") {
        const reason = checkReason(decision.reason);
        if (reason === null) return { ok: false, reason: "reason-required" };
        rejectReason = reason;
      }
      const now = clock.now();

      // An edit is approved as it is stored, so the maths check runs on what
      // it would store before anything is written, and outside the
      // transaction: the checker is a network service. A version is never
      // rewritten, so what is read here is what the transaction finds under
      // the same version number.
      let precheck: Awaited<ReturnType<typeof mathsCheck>> | null = null;
      if (decision.action === "edit") {
        const [current] = await sql<{ type: ItemType; version: number; body: ItemBody }[]>`
          select item.type, version.version, version.body
          from content_item item
          join content_item_version version on version.item_id = item.id
          where item.id = ${itemId}
          order by version.version desc limit 1
        `;
        if (current && current.version === decision.version) {
          const problems: string[] = [];
          const body =
            decision.body === undefined
              ? current.body
              : checkBody(current.type, decision.body, problems);
          if (problems.length === 0) {
            precheck = await mathsCheck(runChecker(mathsChecker), current.type, body);
          }
        }
      }
      const written: { versionId: string | null } = { versionId: null };

      const outcome = await sql.begin(async (tx) => {
        // The lock makes two reviewers decide one after the other: the second
        // finds the version already decided.
        const [item] = await tx<{ id: string; type: ItemType }[]>`
          select id, type from content_item where id = ${itemId} for update
        `;
        if (!item) return { ok: false, reason: "not-found" } as const;
        const [latest] = await tx<VersionRow[]>`
          select * from content_item_version
          where item_id = ${itemId} order by version desc limit 1
        `;
        if (!latest) return { ok: false, reason: "not-found" } as const;
        // The reviewer vouches for what they read. If a newer version has
        // arrived since, their decision is about something else.
        if (latest.version !== decision.version) {
          return { ok: false, reason: "stale-version" } as const;
        }
        // An approved or edited item is back in circulation.
        const reinstate = () => tx`
          update content_item
          set withdrawn_at = null, withdrawn_by = null,
            withdrawn_by_email = null, withdrawn_reason = null
          where id = ${itemId}
        `;

        if (decision.action === "edit") {
          const problems: string[] = [];
          const credit = (field: "source" | "licence" | "attribution") =>
            decision[field] === undefined
              ? latest[field]
              : checkCredit(decision[field], field, problems);
          const pool: unknown =
            decision.pool === undefined ? latest.pool : decision.pool;
          if (!isPool(pool)) {
            problems.push(`pool: one of ${POOLS.join(", ")} is required.`);
          }
          const edited = {
            source: credit("source"),
            licence: credit("licence"),
            attribution: credit("attribution"),
            pool: pool as Pool,
            body:
              decision.body === undefined
                ? latest.body
                : checkBody(item.type, decision.body, problems),
          };
          if (problems.length > 0) {
            return { ok: false, reason: "invalid-item", problems } as const;
          }
          // Otherwise an "edit" would approve a pending version, or bring a
          // rejected one back, under another name.
          if (sameContent(edited, latest)) {
            return { ok: false, reason: "unchanged" } as const;
          }
          if (!hasCredits(edited)) {
            return { ok: false, reason: "missing-attribution" } as const;
          }
          if (precheck?.outcome === "failed") {
            return {
              ok: false,
              reason: "held-by-checks",
              findings: precheck.findings,
            } as const;
          }
          // An edit is approved as it is stored: with no verdict on it, it
          // is not stored. The reviewer tries again once the checker answers.
          if (precheck === null || unsettled(precheck)) {
            return { ok: false, reason: "checks-unavailable" } as const;
          }
          if (
            decision.confirmDuplicate !== true &&
            (await repeatsAnother(tx, item, edited.body))
          ) {
            return { ok: false, reason: "duplicate-unconfirmed" } as const;
          }
          await tx`
            update content_item_version set status = 'superseded'
            where item_id = ${itemId} and status = 'pending'
          `;
          // The reviewer vouches for what they wrote: the new version is
          // approved under their name, and the earlier one stays in history.
          const [stored] = await tx<{ id: string }[]>`
            insert into content_item_version (item_id, version, body, source,
              licence, attribution, pool, status, reviewed_by,
              reviewed_by_email, reviewed_at, created_at)
            values (${itemId}, ${latest.version + 1},
              ${tx.json(edited.body as postgres.JSONValue)}, ${edited.source},
              ${edited.licence}, ${edited.attribution}, ${edited.pool},
              'approved', ${reviewer.id}, ${reviewer.email}, ${now}, ${now})
            returning id
          `;
          written.versionId = stored!.id;
          // The verdict worked out above is stored with the version; the
          // rest of the checks follow the commit.
          await tx`
            insert into item_check (item_version_id, maths_outcome,
              maths_findings, terms, checked_at)
            values (${stored!.id}, ${precheck.outcome},
              ${tx.json(precheck.findings as postgres.JSONValue)}, '[]', ${now})
          `;
          await reinstate();
          return { ok: true, version: latest.version + 1, status: "approved" } as const;
        }

        if (latest.status !== "pending") {
          return { ok: false, reason: "nothing-pending" } as const;
        }
        const status = decision.action === "approve" ? "approved" : "rejected";
        if (status === "approved" && !hasCredits(latest)) {
          return { ok: false, reason: "missing-attribution" } as const;
        }
        if (decision.action === "approve") {
          const checks = (await checksFor(tx, [latest.id])).get(latest.id)!;
          if (checks.maths.outcome === "pending") {
            return { ok: false, reason: "checks-pending" } as const;
          }
          // Held until an edit fixes it or a new run of the checks passes.
          if (checks.held) {
            return {
              ok: false,
              reason: "held-by-checks",
              findings: checks.maths.findings,
            } as const;
          }
          // Nothing is deleted for being a duplicate: the reviewer keeps
          // this one knowingly, or rejects one of the two.
          if (
            checks.duplicates.some(
              (other) => other.kind === "duplicate" && !other.withdrawn,
            ) &&
            decision.confirmDuplicate !== true
          ) {
            return { ok: false, reason: "duplicate-unconfirmed" } as const;
          }
        }
        await tx`
          update content_item_version
          set status = ${status},
            reject_reason = ${status === "rejected" ? rejectReason : null},
            reviewed_by = ${reviewer.id},
            reviewed_by_email = ${reviewer.email},
            reviewed_at = ${now}
          where item_id = ${itemId} and version = ${latest.version}
        `;
        if (status === "approved") await reinstate();
        return { ok: true, version: latest.version, status } as const;
      });
      // The edited version is checked like any other. Its maths result is
      // the one worked out above.
      if (outcome.ok && written.versionId !== null) {
        await runChecks(
          { sql, clock, mathsChecker },
          [written.versionId],
          precheck ? new Map([[written.versionId, precheck]]) : undefined,
        );
      }
      return outcome;
    },

    async withdrawItem(sessionToken, itemId, reason) {
      const reviewer = await staff(sessionToken, "reviewer");
      if (typeof reviewer === "string") return { ok: false, reason: reviewer };
      if (typeof itemId !== "string" || !isUuid(itemId)) {
        return { ok: false, reason: "not-found" };
      }
      const why = checkReason(reason);
      if (why === null) return { ok: false, reason: "reason-required" };
      const outcome = await withdrawItemById(sql, {
        itemId,
        reason: why,
        actor: reviewer,
        at: clock.now(),
      });
      return outcome === "withdrawn" ? { ok: true } : { ok: false, reason: outcome };
    },

    async reinstateItem(sessionToken, itemId) {
      const reviewer = await staff(sessionToken, "reviewer");
      if (typeof reviewer === "string") return { ok: false, reason: reviewer };
      if (typeof itemId !== "string" || !isUuid(itemId)) {
        return { ok: false, reason: "not-found" };
      }
      const now = clock.now();
      return sql.begin(async (tx) => {
        // Locked first: a flag being sent waits, or is seen below.
        const [item] = await tx<{ withdrawn_at: Date | null }[]>`
          select withdrawn_at from content_item where id = ${itemId} for update
        `;
        if (!item) return { ok: false, reason: "not-found" } as const;
        if (item.withdrawn_at === null) {
          return { ok: false, reason: "not-withdrawn" } as const;
        }
        // The date is kept, and the item's last flag: the flags sent up to
        // it no longer count towards pulling the item again, even one that
        // carries the same instant.
        await tx`
          update content_item
          set withdrawn_at = null, withdrawn_by = null,
            withdrawn_by_email = null, withdrawn_reason = null,
            reinstated_at = ${now},
            reinstated_flag_seq = coalesce(
              (select max(seq) from item_flag where item_id = ${itemId}), 0
            )
          where id = ${itemId}
        `;
        return { ok: true } as const;
      });
    },

    async itemHistory(sessionToken, itemId) {
      const reviewer = await staff(sessionToken, "reviewer");
      if (typeof reviewer === "string") return { ok: false, reason: reviewer };
      if (typeof itemId !== "string" || !isUuid(itemId)) {
        return { ok: false, reason: "not-found" };
      }
      const [item] = await sql<({ ref: string; type: ItemType } & WithdrawalRow)[]>`
        select ref, type, withdrawn_at, withdrawn_by_email, withdrawn_reason
        from content_item where id = ${itemId}
      `;
      if (!item) return { ok: false, reason: "not-found" };
      const rows = await sql<VersionRow[]>`
        select * from content_item_version
        where item_id = ${itemId} order by version
      `;
      return {
        ok: true,
        ref: item.ref,
        type: item.type,
        withdrawn: withdrawalOf(item),
        versions: rows.map(
          (row): ItemVersion => ({
            version: row.version,
            status: row.status,
            body: row.body,
            source: row.source,
            licence: row.licence,
            attribution: row.attribution,
            pool: row.pool,
            rejectReason: row.reject_reason,
            reviewedBy: row.reviewed_by_email,
            reviewedAt: row.reviewed_at,
            createdAt: row.created_at,
          }),
        ),
      };
    },

    async practiceItems(sessionToken, nodeCode) {
      const account = await accountForSession(sql, clock, sessionToken);
      if (!account) return { ok: false, reason: "not-signed-in" };
      if (account.status !== "active" || !account.profile) {
        return { ok: false, reason: "not-active" };
      }
      if (!isNodeCode(nodeCode)) return { ok: false, reason: "unknown-node" };
      const followed = await versionsFollowed(sql, account.profile, clock.now());
      if (followed.length === 0) return { ok: false, reason: "unknown-node" };
      const roots = await sql<{ id: string }[]>`
        select id from node
        where programme_version_id in ${sql(followed.map((version) => version.id))}
          and code = ${nodeCode}
      `;
      if (roots.length === 0) return { ok: false, reason: "unknown-node" };
      const under = await nodesUnder(sql, roots.map((row) => row.id));
      const rows = await servedVersions(sql, { under });
      const items = rows.map((row) => practiceItemOf(row, account.id));
      return { ok: true, items };
    },

    async setNonCommercialPool(sessionToken, change) {
      const admin = await staff(sessionToken, "admin");
      if (typeof admin === "string") return { ok: false, reason: admin };
      const untrusted: unknown = change;
      const closing = isRecord(untrusted) && untrusted.enabled === false;
      const opening =
        isRecord(untrusted) &&
        untrusted.enabled === true &&
        untrusted.clearedByLawyer === true;
      // Anything short of an explicit statement leaves the pool as it is.
      if (!closing && !opening) {
        return { ok: false, reason: "clearance-required" };
      }
      await sql`
        insert into setting (key, value, updated_by, updated_by_email, updated_at)
        values (${NON_COMMERCIAL_SWITCH}, ${sql.json(opening)}, ${admin.id},
          ${admin.email}, ${clock.now()})
        on conflict (key) do update
        set value = excluded.value, updated_by = excluded.updated_by,
          updated_by_email = excluded.updated_by_email,
          updated_at = excluded.updated_at
      `;
      return { ok: true };
    },

    async nonCommercialPool(sessionToken) {
      const reviewer = await staff(sessionToken, "reviewer");
      if (typeof reviewer === "string") return { ok: false, reason: reviewer };
      return { ok: true, ...(await poolSwitch()) };
    },
  };
}
