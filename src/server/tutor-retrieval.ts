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

/**
 * THE MINIMUM RANK. A text matches a question by the meaningful words they
 * share, once both are stemmed: `shared` of them, out of the `asked` the
 * question holds. Any single shared word is not enough: "suite" alone would
 * tie every question that uses the word to the chapter on sequences.
 *
 * - Below a quarter of the question's words, the text is no match and is not
 *   shown to the model at all. Here only the words some text of the
 *   student's programmes uses are counted (`known`): "quoi", "capté" or a
 *   typo cannot match anything, and must not hide the word that names the
 *   notion.
 * - From half of them, or two words, the match is strong: a reply without a
 *   valid header may be labelled with it. Between the two the text is a
 *   candidate the model may cite, never a label the server picks.
 */
export const MIN_SHARE = 0.25;
export const STRONG_SHARE = 0.5;
export const STRONG_WORDS = 2;

/** Everything that decides what the model is shown: part of the prompt version. */
export const RETRIEVAL_PARAMETERS = {
  minShare: MIN_SHARE,
  strongShare: STRONG_SHARE,
  strongWords: STRONG_WORDS,
  maxMatchedNodes: MAX_MATCHED_NODES,
  maxCandidates: MAX_CANDIDATES,
  maxExcerpts: MAX_EXCERPTS,
  maxExcerptLength: MAX_EXCERPT_LENGTH,
  itemPool: ITEM_POOL,
} as const;

export const isMatch = (shared: number, asked: number) =>
  shared >= 1 && shared / asked >= MIN_SHARE;
export const isStrongMatch = (shared: number, asked: number) =>
  shared >= STRONG_WORDS || (shared >= 1 && shared / asked >= STRONG_SHARE);

/** A node the reply may cite: always one of the student's programmes. */
export type Candidate = CandidateNotion & {
  id: string;
  programmeId: string;
  /** Whether the server may label a reply with it when the model names none. */
  strong: boolean;
};

export type Retrieved = {
  /** The most relevant first. Empty when nothing matched. */
  candidates: Candidate[];
  excerpts: { nodes: string[]; text: string }[];
};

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
  comprends comprendre sais savoir elle elles ils`.split(/\s+/),
);

/**
 * The question as it is searched: letters, digits, and spaces only, so that
 * no character of the student's reaches the query syntax, and without the
 * words that say nothing of its subject.
 */
const searchable = (message: string) =>
  message
    .slice(0, 2000)
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .split(/\s+/)
    .filter((word) => !QUESTION_WORDS.has(plain(word)))
    .join(" ");

/** The student-facing text of an item: never an answer or an explanation. */
function excerptOf(body: unknown): string {
  const fields = body as Record<string, unknown>;
  const text = [fields.prompt, fields.title, fields.statement, fields.text].find(
    (value): value is string => typeof value === "string" && value !== "",
  );
  return (text ?? "").slice(0, MAX_EXCERPT_LENGTH);
}

/**
 * The stemmed words of the question, and the query that finds any text
 * holding one of them: the index narrows the rows, the count of shared words
 * then ranks and filters them.
 */
const asked = (sql: Sql, message: string) => sql`
  (
    select tsvector_to_array(stemmed) as words,
      (
        select to_tsquery('simple', string_agg(quote_literal(lexeme), ' | '))
        from unnest(stemmed)
      ) as any_word
    from (select to_tsvector('french', ${searchable(message)}) as stemmed) question
  )
`;

/** How many of the question's words the text holds. */
const sharedWith = (sql: Sql, column: ReturnType<Sql>) => sql`
  (
    select count(*)::int from unnest(question.words) word
    where word = any (tsvector_to_array(${column}))
  )
`;

type Match = { id: string; shared: number; asked: number };

async function matchingNodes(sql: Sql, versions: string[], message: string) {
  const rows = await sql<(Match & { known: number })[]>`
    select node.id, cardinality(question.words) as asked, vocabulary.known,
      ${sharedWith(sql, sql`node.search`)} as shared
    from node, ${asked(sql, message)} question,
      lateral (
        select count(*)::int as known from unnest(question.words) word
        where exists (
          select 1 from node other
          where other.programme_version_id in ${sql(versions)}
            and other.type <> 'introduction'
            and word = any (tsvector_to_array(other.search))
        )
      ) vocabulary
    where node.programme_version_id in ${sql(versions)}
      -- An introduction frames a chapter in long prose that shares words
      -- with any question; it is not a notion a reply can be tied to.
      and node.type <> 'introduction'
      and node.search @@ question.any_word
    -- The most words shared first; at equal count a notion comes before the
    -- chapter or theme that holds it.
    order by shared desc, (node.type in ('theme', 'chapter')), node.code
    limit ${MAX_MATCHED_NODES * 4}
  `;
  // A candidate by the words the programme knows; strong, below, by all of
  // the question's words.
  return rows.filter((row) => isMatch(row.shared, row.known)).slice(0, MAX_MATCHED_NODES);
}

/**
 * The approved items that match, through the serving gate: a pending or
 * rejected version, a withdrawn item, a closed pool, or a programme the
 * student does not follow never reaches the model.
 */
async function matchingItems(sql: Sql, versions: string[], message: string) {
  const rows = await sql<(Match & { item_id: string })[]>`
    select version.id, version.item_id, cardinality(question.words) as asked,
      ${sharedWith(sql, sql`version.search`)} as shared
    from content_item_version version
    join content_item item on item.id = version.item_id,
      ${asked(sql, message)} question
    where version.status = 'approved'
      and item.programme_version_id in ${sql(versions)}
      and item.withdrawn_at is null
      and version.search @@ question.any_word
    order by shared desc, item.ref
    limit ${ITEM_POOL}
  `;
  const matched = rows.filter((row) => isMatch(row.shared, row.asked));
  if (matched.length === 0) return [];
  const served = await servedVersions(sql, {
    itemIds: matched.map((row) => row.item_id),
    versions,
  });
  // Only the version students receive counts: an older approved version
  // that matched says nothing of what is served now.
  return matched
    .map((row) => served.find((entry) => entry.id === row.id))
    .filter((row) => row !== undefined)
    .slice(0, MAX_EXCERPTS);
}

/**
 * What the tutor is grounded on for one question. `first` names nodes to put
 * ahead of the matches: those of the exercise in hand, then those the
 * conversation has already cited. They are strong by what they are: the
 * exchange is about them. Every node returned belongs to one of the given
 * programme versions, whatever `first` holds.
 */
export async function retrieve(
  sql: Sql,
  input: { versions: string[]; message: string; first: string[] },
): Promise<Retrieved> {
  if (input.versions.length === 0) return { candidates: [], excerpts: [] };
  const [nodes, items] = await Promise.all([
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
  const strong = new Set([
    ...input.first,
    ...nodes.filter((row) => isStrongMatch(row.shared, row.asked)).map((row) => row.id),
  ]);
  const wanted = [
    ...new Set([
      ...input.first,
      ...nodes.map((row) => row.id),
      ...tags.map((tag) => tag.node_id),
    ]),
  ];
  if (wanted.length === 0) return { candidates: [], excerpts: [] };

  // Each node with the nodes above it, the theme first.
  const rows = await sql<
    { origin: string; programme: string; code: string; wording: string; depth: number }[]
  >`
    with recursive up as (
      select id as origin, programme_version_id as programme, id, parent_id, code,
        wording, 0 as depth
      from node
      where id in ${sql(wanted)} and programme_version_id in ${sql(input.versions)}
      union all
      select up.origin, up.programme, parent.id, parent.parent_id, parent.code,
        parent.wording, up.depth + 1
      from node parent join up on up.parent_id = parent.id
    )
    select origin, programme, code, wording, depth from up order by depth desc
  `;
  const candidates = wanted
    .map((id): Candidate | null => {
      const own = rows.find((row) => row.origin === id && row.depth === 0);
      if (!own) return null;
      return {
        id,
        programmeId: own.programme,
        strong: strong.has(id),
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
