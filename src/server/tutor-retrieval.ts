import type { Sql } from "postgres";
import { servedVersions } from "./content.ts";
import type { CandidateNotion } from "./tutor-prompt.ts";

// The tutor's lookup: before any answer, the nodes of the student's own
// programmes and the approved items that match the question, by full-text
// search in Postgres (French configuration; see migration 0014).
//
// SEAM FOR EMBEDDINGS: `matchingNodes` and `matchingItems` each return a
// ranked list. Vector search adds a second ranked list beside each (an
// embedding of the question compared with stored embeddings) and merges the
// two before the limits apply. Nothing else in the tutor changes.

/** How many nodes the question itself may bring. */
const MAX_MATCHED_NODES = 5;
/** How many nodes the model is shown in all. */
const MAX_CANDIDATES = 8;
const MAX_EXCERPTS = 3;
const MAX_EXCERPT_LENGTH = 300;
/** Matching items read before the serving gate filters them. */
const ITEM_POOL = 12;

/** A node the reply may cite: always one of the student's programmes. */
export type Candidate = CandidateNotion & { id: string };

export type Retrieved = {
  /** The most relevant first. Empty when nothing matched. */
  candidates: Candidate[];
  excerpts: { nodes: string[]; text: string }[];
};

/**
 * The question as it is searched: letters, digits, and spaces only, so that
 * no character of the student's reaches the query syntax.
 */
const searchable = (message: string) =>
  message
    .slice(0, 2000)
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .split(/\s+/)
    .filter((word) => !QUESTION_WORDS.has(plain(word)))
    .join(" ");

const plain = (word: string) =>
  word
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase();

/**
 * Words of a question that say nothing of its subject, and that the French
 * search configuration does not drop by itself. Left in, "quelle" alone
 * would tie any question to every item that asks "quel…". Without accents.
 */
const QUESTION_WORDS = new Set(
  `quel quelle quels quelles lequel laquelle comment pourquoi quand combien
  quoi qui que ou est sont etait ont fait faire faut peut peux veux veut dois
  doit dire dit les des aux ces cet cette mon ma mes ton ta tes son sa ses
  leur leurs entre dans avec sans sur sous vers chez plus moins tres tout
  tous toute toutes bien aussi alors donc car mais merci bonjour salut svp
  stp explique expliquer moi peux tu peut on exemple question reponse
  comprends comprendre sais savoir`.split(/\s+/),
);

/** The student-facing text of an item: never an answer or an explanation. */
function excerptOf(body: unknown): string {
  const fields = body as Record<string, unknown>;
  const text = [fields.prompt, fields.title, fields.statement, fields.text].find(
    (value): value is string => typeof value === "string" && value !== "",
  );
  return (text ?? "").slice(0, MAX_EXCERPT_LENGTH);
}

/**
 * Any word of the question may match: a student does not phrase a question
 * the way the programme is worded. Null when the question holds no word.
 */
const anyWordOf = (sql: Sql, message: string) => sql`
  (
    select to_tsquery('simple', string_agg(quote_literal(lexeme), ' | '))
    from unnest(to_tsvector('french', ${searchable(message)}))
  )
`;

async function matchingNodes(sql: Sql, versions: string[], message: string) {
  const rows = await sql<{ id: string }[]>`
    select node.id
    from node, lateral (select ${anyWordOf(sql, message)} as words) query
    where node.programme_version_id in ${sql(versions)}
      and node.search @@ query.words
    -- At equal rank a notion comes before the chapter or theme that holds it.
    order by ts_rank(node.search, query.words) desc,
      (node.type in ('theme', 'chapter')), node.code
    limit ${MAX_MATCHED_NODES}
  `;
  return rows.map((row) => row.id);
}

/**
 * The approved items that match, through the serving gate: a pending or
 * rejected version, a withdrawn item, a closed pool, or a programme the
 * student does not follow never reaches the model.
 */
async function matchingItems(sql: Sql, versions: string[], message: string) {
  const matched = await sql<{ item_id: string; version_id: string }[]>`
    select version.item_id, version.id as version_id
    from content_item_version version
    join content_item item on item.id = version.item_id,
      lateral (select ${anyWordOf(sql, message)} as words) query
    where version.status = 'approved'
      and item.programme_version_id in ${sql(versions)}
      and item.withdrawn_at is null
      and version.search @@ query.words
    order by ts_rank(version.search, query.words) desc, item.ref
    limit ${ITEM_POOL}
  `;
  if (matched.length === 0) return [];
  const served = await servedVersions(sql, {
    itemIds: matched.map((row) => row.item_id),
    versions,
  });
  // Only the version students receive counts: an older approved version
  // that matched says nothing of what is served now.
  return matched
    .map((row) => served.find((entry) => entry.id === row.version_id))
    .filter((row) => row !== undefined)
    .slice(0, MAX_EXCERPTS);
}

/**
 * What the tutor is grounded on for one question. `first` names nodes to put
 * ahead of the matches: those of the exercise in hand, then those the
 * conversation has already cited. Every node returned belongs to one of the
 * given programme versions, whatever `first` holds.
 */
export async function retrieve(
  sql: Sql,
  input: { versions: string[]; message: string; first: string[] },
): Promise<Retrieved> {
  if (input.versions.length === 0) return { candidates: [], excerpts: [] };
  const [nodeIds, items] = await Promise.all([
    matchingNodes(sql, input.versions, input.message),
    matchingItems(sql, input.versions, input.message),
  ]);
  const tags =
    items.length === 0
      ? []
      : await sql<{ item_id: string; node_id: string; code: string }[]>`
          select tag.item_id, tag.node_id, node.code
          from content_item_node tag join node on node.id = tag.node_id
          where tag.item_id in ${sql(items.map((item) => item.item_id))}
          order by node.code
        `;
  const wanted = [
    ...new Set([...input.first, ...nodeIds, ...tags.map((tag) => tag.node_id)]),
  ];
  if (wanted.length === 0) return { candidates: [], excerpts: [] };

  // Each node with the nodes above it, the theme first.
  const rows = await sql<
    { origin: string; code: string; wording: string; depth: number }[]
  >`
    with recursive up as (
      select id as origin, id, parent_id, code, wording, 0 as depth
      from node
      where id in ${sql(wanted)} and programme_version_id in ${sql(input.versions)}
      union all
      select up.origin, parent.id, parent.parent_id, parent.code, parent.wording,
        up.depth + 1
      from node parent join up on up.parent_id = parent.id
    )
    select origin, code, wording, depth from up order by depth desc
  `;
  const candidates = wanted
    .map((id): Candidate | null => {
      const own = rows.find((row) => row.origin === id && row.depth === 0);
      if (!own) return null;
      return {
        id,
        code: own.code,
        wording: own.wording,
        ancestors: rows
          .filter((row) => row.origin === id && row.depth > 0)
          .map((row) => row.wording),
      };
    })
    .filter((candidate) => candidate !== null)
    .slice(0, MAX_CANDIDATES);

  return {
    candidates,
    excerpts: items.map((item) => ({
      nodes: tags.filter((tag) => tag.item_id === item.item_id).map((tag) => tag.code),
      text: excerptOf(item.body),
    })),
  };
}
