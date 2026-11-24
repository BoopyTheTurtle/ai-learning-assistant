import type { Sql, TransactionSql } from "postgres";
import { accountForSession } from "./accounts.ts";
import type {
  App,
  AppDeps,
  NodeType,
  Profile,
  Programme,
  ProgrammeNode,
  ProgrammeStatus,
} from "./app.ts";
import { isSubject } from "./catalogue.ts";
import { staffFor } from "./roles.ts";

type ProgrammeOperations = Pick<
  App,
  | "loadProgramme"
  | "listProgrammes"
  | "getProgramme"
  | "programmeMap"
  | "signOffProgramme"
  | "closeProgramme"
>;

// Limits on an uploaded document. Generous for any real programme, and small
// enough that a hostile or broken file is refused before it costs anything.
const MAX_DEPTH = 8;
const MAX_NODES = 5000;
const MAX_WORDING = 20_000;
const MAX_FIELD = 500;
const MAX_PAGE = 10_000;

const isSchoolYear = (value: unknown): value is number =>
  Number.isInteger(value) && (value as number) >= 1990 && (value as number) <= 2100;

const LEVELS = ["premiere", "terminale"];
const TRACKS = ["generale"];

/** What a node code may be: letters, digits, dots, underscores, hyphens. */
export const isNodeCode = (value: unknown): value is string =>
  typeof value === "string" && /^[A-Za-z0-9._-]{1,64}$/.test(value);

/** A prerequisite on a node of another loaded programme: `key#code`. */
const isExternal = (code: string) => code.includes("#");

class UnknownPrerequisite extends Error {}

export const NODE_TYPES: readonly NodeType[] = [
  "theme",
  "chapter",
  "introduction",
  "notion",
  "expected-skill",
  "demonstration",
  "algorithm-example",
  "extension",
  "repere",
  "author",
];

/** The marker a transcriber leaves where the source could not be read. */
const UNREADABLE = "[[ILLISIBLE]]";

/** A school year is named by the calendar year it starts in, in September. */
function schoolYearOf(now: Date): number {
  return now.getUTCMonth() >= 8
    ? now.getUTCFullYear()
    : now.getUTCFullYear() - 1;
}

function statusOf(
  version: {
    signed_off_at: Date | null;
    first_school_year: number;
    last_school_year: number | null;
  },
  now: Date,
): ProgrammeStatus {
  if (version.signed_off_at === null) return "draft";
  const year = schoolYearOf(now);
  if (year < version.first_school_year) return "scheduled";
  if (version.last_school_year !== null && year > version.last_school_year) {
    return "retired";
  }
  return "in-force";
}

type Document = {
  key: string;
  subject: string;
  track: string;
  level: string;
  title: string;
  boReference: string;
  nor: string;
  sourceUrl: string;
  firstSchoolYear: number;
  lastSchoolYear: number | null;
  nodes: ProgrammeNode[];
  prerequisites: { node: string; requires: string }[];
};

export const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * Checks an untrusted programme document. Returns the document, or the list
 * of problems found, each naming the field or node code at fault.
 */
function checkDocument(input: unknown): Document | string[] {
  if (!isRecord(input)) return ["The document must be a JSON object."];
  const problems: string[] = [];

  const text = (field: string): string => {
    const value = input[field];
    if (
      typeof value === "string" &&
      value.trim() !== "" &&
      value.length <= MAX_FIELD &&
      !value.includes("\u0000")
    ) {
      return value.trim();
    }
    problems.push(`${field}: a non-empty text of reasonable length is required.`);
    return "";
  };
  const head = {
    key: text("key"),
    subject: text("subject"),
    track: text("track"),
    level: text("level"),
    title: text("title"),
    boReference: text("boReference"),
    nor: text("nor"),
    sourceUrl: text("sourceUrl"),
  };

  if (head.subject && !isSubject(head.subject)) {
    problems.push(
      "subject: a known subject is required, such as maths-specialite or philosophie.",
    );
  }
  if (head.level && !LEVELS.includes(head.level)) {
    problems.push(`level: one of ${LEVELS.join(", ")} is required.`);
  }
  if (head.track && !TRACKS.includes(head.track)) {
    problems.push(`track: one of ${TRACKS.join(", ")} is required.`);
  }
  if (head.key && !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(head.key)) {
    problems.push("key: use lower-case letters, digits, and hyphens only.");
  }
  if (head.sourceUrl && !/^https:\/\/\S+$/.test(head.sourceUrl)) {
    problems.push("sourceUrl: an https address is required.");
  }

  const first = input.firstSchoolYear;
  const last = input.lastSchoolYear ?? null;
  if (!isSchoolYear(first)) {
    problems.push("firstSchoolYear: a school year is required, e.g. 2020.");
  }
  if (last !== null && !isSchoolYear(last)) {
    problems.push("lastSchoolYear: a school year or null is required.");
  } else if (last !== null && isSchoolYear(first) && last < first) {
    problems.push("lastSchoolYear: it cannot come before firstSchoolYear.");
  }

  const codes = new Set<string>();
  const checkNodes = (
    value: unknown,
    where: string,
    depth: number,
  ): ProgrammeNode[] => {
    if (!Array.isArray(value)) {
      problems.push(`${where}: a list of nodes is required.`);
      return [];
    }
    if (depth > MAX_DEPTH) {
      problems.push(`${where}: the tree is nested too deep.`);
      return [];
    }
    return value.map((raw, index): ProgrammeNode => {
      if (
        !isRecord(raw) ||
        typeof raw.code !== "string" ||
        !isNodeCode(raw.code)
      ) {
        problems.push(
          `${where}[${index}]: a node needs a code of letters, digits, dots, and hyphens.`,
        );
        return { code: "", type: "theme", wording: "", page: null, transcribed: false, children: [] };
      }
      const code = raw.code;
      if (codes.has(code)) problems.push(`${code}: this code appears twice.`);
      codes.add(code);
      if (!NODE_TYPES.includes(raw.type as NodeType)) {
        problems.push(`${code}: unknown node type "${String(raw.type)}".`);
      }
      if (typeof raw.wording !== "string" || raw.wording.trim() === "") {
        problems.push(`${code}: the wording is empty.`);
      } else if (
        raw.wording.length > MAX_WORDING ||
        raw.wording.includes("\u0000")
      ) {
        problems.push(`${code}: the wording is too long or holds a null character.`);
      }
      const page = raw.page ?? null;
      if (
        page !== null &&
        !(Number.isInteger(page) && (page as number) >= 1 && (page as number) <= MAX_PAGE)
      ) {
        problems.push(`${code}: the page must be a page number.`);
      }
      if (raw.transcribed !== undefined && typeof raw.transcribed !== "boolean") {
        problems.push(`${code}: transcribed must be true or false.`);
      }
      return {
        code,
        type: raw.type as NodeType,
        wording: String(raw.wording ?? ""),
        page: page as number | null,
        transcribed: raw.transcribed === true,
        children:
          raw.children === undefined
            ? []
            : checkNodes(raw.children, `${code}.children`, depth + 1),
      };
    });
  };
  const nodes = checkNodes(input.nodes, "nodes", 1);
  if (Array.isArray(input.nodes) && nodes.length === 0) {
    problems.push("nodes: the programme has no nodes.");
  }
  if (codes.size > MAX_NODES) {
    problems.push(`nodes: more than ${MAX_NODES} nodes.`);
  }

  const prerequisites: Document["prerequisites"] = [];
  const rawLinks = input.prerequisites ?? [];
  if (!Array.isArray(rawLinks)) {
    problems.push("prerequisites: a list is required.");
  } else {
    for (const link of rawLinks) {
      if (
        !isRecord(link) ||
        typeof link.node !== "string" ||
        typeof link.requires !== "string"
      ) {
        problems.push("prerequisites: each link needs `node` and `requires`.");
        continue;
      }
      if (!codes.has(link.node)) {
        problems.push(`prerequisites: unknown node ${link.node}.`);
      }
      if (!isExternal(link.requires) && !codes.has(link.requires)) {
        problems.push(`prerequisites: unknown node ${link.requires}.`);
      }
      if (link.node === link.requires) {
        problems.push(`prerequisites: ${link.node} cannot require itself.`);
      }
      prerequisites.push({ node: link.node, requires: link.requires });
    }
  }

  if (hasCycle(prerequisites)) {
    problems.push("prerequisites: the links form a cycle.");
  }

  if (problems.length > 0) return problems;
  return {
    ...head,
    firstSchoolYear: first as number,
    lastSchoolYear: last as number | null,
    nodes,
    prerequisites,
  };
}

/** Whether following `requires` links from some node leads back to it. */
function hasCycle(links: { node: string; requires: string }[]): boolean {
  const requires = new Map<string, string[]>();
  for (const link of links) {
    requires.set(link.node, [...(requires.get(link.node) ?? []), link.requires]);
  }
  const done = new Set<string>();
  const open = new Set<string>();
  const visit = (code: string): boolean => {
    if (open.has(code)) return true;
    if (done.has(code)) return false;
    open.add(code);
    const cyclic = (requires.get(code) ?? []).some(visit);
    open.delete(code);
    done.add(code);
    return cyclic;
  };
  return [...requires.keys()].some(visit);
}

/** The programme subjects a student follows, from their declared choices. */
function subjectsOf(profile: Profile): string[] {
  return [
    ...profile.specialities.map((code) => `${code}-specialite`),
    ...profile.options,
  ];
}

/** One version with its tree and its prerequisite links. */
async function readProgramme(
  sql: Sql,
  version: VersionRow,
  now: Date,
): Promise<Programme> {
  const rows = await sql<
    {
      id: string;
      parent_id: string | null;
      type: NodeType;
      code: string;
      wording: string;
      page: number | null;
      transcribed: boolean;
    }[]
  >`
    select id, parent_id, type, code, wording, page, transcribed
    from node where programme_version_id = ${version.id}
    order by position
  `;
  const byId = new Map<string, ProgrammeNode>();
  for (const row of rows) {
    byId.set(row.id, {
      code: row.code,
      type: row.type,
      wording: row.wording,
      page: row.page,
      transcribed: row.transcribed,
      children: [],
    });
  }
  const roots: ProgrammeNode[] = [];
  for (const row of rows) {
    const siblings = row.parent_id ? byId.get(row.parent_id)!.children : roots;
    siblings.push(byId.get(row.id)!);
  }

  const prerequisites = await sql<Programme["prerequisites"]>`
    select node.code as node,
      case
        when required.programme_version_id = node.programme_version_id
          then required.code
        else other.key || '#' || required.code
      end as requires,
      required.wording as "requiresWording",
      other.level as "requiresLevel"
    from prerequisite
    join node on node.id = prerequisite.node_id
    join node required on required.id = prerequisite.requires_node_id
    join programme_version other on other.id = required.programme_version_id
    where node.programme_version_id = ${version.id}
    order by 1, 2
  `;

  return {
    id: version.id,
    key: version.key,
    subject: version.subject,
    track: version.track,
    level: version.level,
    title: version.title,
    boReference: version.bo_reference,
    nor: version.nor,
    sourceUrl: version.source_url,
    firstSchoolYear: version.first_school_year,
    lastSchoolYear: version.last_school_year,
    status: statusOf(version, now),
    signedOffBy: version.signed_off_by_email,
    signedOffAt: version.signed_off_at,
    nodes: roots,
    prerequisites: [...prerequisites],
  };
}

async function insertNodes(
  tx: TransactionSql,
  versionId: string,
  nodes: ProgrammeNode[],
  parentId: string | null,
  ids: Map<string, string>,
): Promise<void> {
  for (const [position, node] of nodes.entries()) {
    const [row] = await tx<{ id: string }[]>`
      insert into node (programme_version_id, parent_id, type, code, wording,
        position, page, transcribed)
      values (${versionId}, ${parentId}, ${node.type}, ${node.code},
        ${node.wording}, ${position}, ${node.page}, ${node.transcribed})
      returning id
    `;
    ids.set(node.code, row!.id);
    await insertNodes(tx, versionId, node.children, row!.id, ids);
  }
}

/**
 * The programme versions a student follows: one signed-off Terminale text per
 * subject, chosen by bac session and declared choices.
 */
export async function versionsFollowed(
  sql: Sql,
  profile: Profile,
  now: Date,
): Promise<VersionRow[]> {
  const subjects = subjectsOf(profile);
  if (subjects.length === 0) return [];
  // A student is in Terminale during the school year before the session.
  // Until that year starts, they see the text in force today.
  const year = Math.min(profile.sessionYear - 1, schoolYearOf(now));
  const versions = await sql<VersionRow[]>`
    select * from programme_version
    where signed_off_at is not null
      and level = 'terminale'
      and subject in ${sql(subjects)}
      and first_school_year <= ${year}
      and (last_school_year is null or last_school_year >= ${year})
    order by subject, first_school_year desc, key
  `;
  // Should two texts overlap, the more recent one wins.
  return versions.filter(
    (version, index) =>
      versions.findIndex((other) => other.subject === version.subject) === index,
  );
}

export type VersionRow = {
  id: string;
  key: string;
  subject: string;
  track: string;
  level: string;
  title: string;
  bo_reference: string;
  nor: string;
  source_url: string;
  first_school_year: number;
  last_school_year: number | null;
  loaded_by: string | null;
  signed_off_at: Date | null;
  signed_off_by_email: string | null;
};

export function programmeOperations({
  sql,
  clock,
}: AppDeps): ProgrammeOperations {
  return {
    async loadProgramme(sessionToken, input) {
      const admin = await staffFor({ sql, clock }, sessionToken, "admin");
      if (typeof admin === "string") return { ok: false, reason: admin };
      const document = checkDocument(input);
      if (Array.isArray(document)) {
        return { ok: false, reason: "invalid-document", problems: document };
      }

      const loaded = sql.begin(async (tx) => {
        // Serialises loads of one key, including the first, when no row exists.
        await tx`select pg_advisory_xact_lock(hashtext(${document.key}))`;
        const [existing] = await tx<{ signed_off_at: Date | null }[]>`
          select signed_off_at from programme_version
          where key = ${document.key} for update
        `;
        // A signed-off text is the reference from then on; it never changes.
        if (existing?.signed_off_at) {
          return { ok: false, reason: "already-signed-off" } as const;
        }
        await tx`delete from programme_version where key = ${document.key}`;
        const [version] = await tx<{ id: string }[]>`
          insert into programme_version (key, subject, track, level, title,
            bo_reference, nor, source_url, first_school_year, last_school_year,
            loaded_by, loaded_at)
          values (${document.key}, ${document.subject}, ${document.track},
            ${document.level}, ${document.title}, ${document.boReference},
            ${document.nor}, ${document.sourceUrl}, ${document.firstSchoolYear},
            ${document.lastSchoolYear}, ${admin.id}, ${clock.now()})
          returning id
        `;
        const ids = new Map<string, string>();
        await insertNodes(tx, version!.id, document.nodes, null, ids);
        for (const link of document.prerequisites) {
          let requiredId = ids.get(link.requires);
          if (isExternal(link.requires)) {
            const [key, code] = link.requires.split("#", 2);
            const [required] = await tx<{ id: string }[]>`
              select node.id from node
              join programme_version version
                on version.id = node.programme_version_id
              where version.key = ${key ?? ""} and node.code = ${code ?? ""}
            `;
            if (!required) throw new UnknownPrerequisite(link.requires);
            requiredId = required.id;
          }
          await tx`
            insert into prerequisite (node_id, requires_node_id)
            values (${ids.get(link.node)!}, ${requiredId!})
            on conflict do nothing
          `;
        }
        return { ok: true, id: version!.id } as const;
      });
      // The throw rolls the whole load back.
      return loaded.catch((error: unknown) => {
        if (!(error instanceof UnknownPrerequisite)) throw error;
        return {
          ok: false,
          reason: "invalid-document",
          problems: [
            `prerequisites: ${error.message} is not a node of a loaded programme.`,
          ],
        } as const;
      });
    },

    async listProgrammes(sessionToken) {
      const staff = await staffFor({ sql, clock }, sessionToken, "reviewer");
      if (typeof staff === "string") return { ok: false, reason: staff };
      const now = clock.now();
      const rows = await sql<
        (VersionRow & { node_count: number; transcribed_count: number })[]
      >`
        select version.*,
          count(node.id)::int as node_count,
          count(node.id) filter (where node.transcribed)::int as transcribed_count
        from programme_version version
        left join node on node.programme_version_id = version.id
        group by version.id
        order by version.subject, version.first_school_year, version.key
      `;
      return {
        ok: true,
        programmes: rows.map((row) => ({
          id: row.id,
          key: row.key,
          title: row.title,
          status: statusOf(row, now),
          nodeCount: row.node_count,
          transcribedCount: row.transcribed_count,
        })),
      };
    },

    async getProgramme(sessionToken, id) {
      const account = await accountForSession(sql, clock, sessionToken);
      if (!account) return { ok: false, reason: "not-signed-in" };
      // Staff are active without a profile. A student must be active and
      // have one: a waitlisted or locked account reads no programme.
      if (
        account.role === "student" &&
        (account.status !== "active" || !account.profile)
      ) {
        return { ok: false, reason: "not-active" };
      }
      if (!isUuid(id)) return { ok: false, reason: "not-found" };

      const [version] = await sql<VersionRow[]>`
        select * from programme_version version where version.id = ${id}
      `;
      if (!version) return { ok: false, reason: "not-found" };
      // A draft exists only for the staff who check it.
      if (version.signed_off_at === null && account.role === "student") {
        return { ok: false, reason: "not-found" };
      }
      return { ok: true, programme: await readProgramme(sql, version, clock.now()) };
    },

    async programmeMap(sessionToken) {
      const account = await accountForSession(sql, clock, sessionToken);
      if (!account) return { ok: false, reason: "not-signed-in" };
      if (account.status !== "active" || !account.profile) {
        return { ok: false, reason: "not-active" };
      }
      const now = clock.now();
      const subjects: Programme[] = [];
      for (const version of await versionsFollowed(sql, account.profile, now)) {
        subjects.push(await readProgramme(sql, version, now));
      }
      return { ok: true, subjects };
    },

    async signOffProgramme(sessionToken, id) {
      const reviewer = await staffFor({ sql, clock }, sessionToken, "reviewer");
      if (typeof reviewer === "string") return { ok: false, reason: reviewer };
      if (!isUuid(id)) return { ok: false, reason: "not-found" };
      const now = clock.now();

      return sql.begin(async (tx) => {
        const [version] = await tx<VersionRow[]>`
          select * from programme_version where id = ${id} for update
        `;
        if (!version) return { ok: false, reason: "not-found" } as const;
        if (version.signed_off_at) {
          return { ok: false, reason: "already-signed-off" } as const;
        }
        // A signed-off text may lean only on signed-off texts, or a draft's
        // wording would reach students through the link.
        const [onDraft] = await tx`
          select 1 from prerequisite
          join node on node.id = prerequisite.node_id
          join node required on required.id = prerequisite.requires_node_id
          join programme_version other
            on other.id = required.programme_version_id
          where node.programme_version_id = ${id}
            and other.id <> ${id}
            and other.signed_off_at is null
          limit 1
        `;
        if (onDraft) {
          return { ok: false, reason: "prerequisite-on-draft" } as const;
        }
        // The check must come from a second pair of eyes.
        if (version.loaded_by === reviewer.id) {
          return { ok: false, reason: "loaded-by-you" } as const;
        }
        const [unreadable] = await tx`
          select 1 from node
          where programme_version_id = ${id}
            and position(${UNREADABLE} in wording) > 0
          limit 1
        `;
        if (unreadable) {
          return { ok: false, reason: "unreadable-wording" } as const;
        }
        await tx`
          update programme_version
          set signed_off_by = ${reviewer.id},
            signed_off_by_email = ${reviewer.email},
            signed_off_at = ${now}
          where id = ${id}
        `;
        const status = statusOf({ ...version, signed_off_at: now }, now);
        return { ok: true, status: status as Exclude<ProgrammeStatus, "draft"> } as const;
      });
    },

    async closeProgramme(sessionToken, id, lastSchoolYear) {
      const admin = await staffFor({ sql, clock }, sessionToken, "admin");
      if (typeof admin === "string") return { ok: false, reason: admin };
      if (!isUuid(id)) return { ok: false, reason: "not-found" };
      if (!isSchoolYear(lastSchoolYear)) {
        return { ok: false, reason: "invalid-year" };
      }
      const [version] = await sql<{ first_school_year: number }[]>`
        select first_school_year from programme_version where id = ${id}
      `;
      if (!version) return { ok: false, reason: "not-found" };
      if (lastSchoolYear < version.first_school_year) {
        return { ok: false, reason: "invalid-year" };
      }
      await sql`
        update programme_version set last_school_year = ${lastSchoolYear}
        where id = ${id}
      `;
      return { ok: true };
    },
  };
}

export const isUuid = (value: string) =>
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
