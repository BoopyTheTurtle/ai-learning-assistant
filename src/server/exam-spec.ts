import type { Sql } from "postgres";
import type { App, AppDeps, ExamSpec } from "./app.ts";
import { isSubject } from "./catalogue.ts";
import { isNodeCode, isRecord } from "./programme.ts";
import { staffFor } from "./roles.ts";

type ExamSpecOperations = Pick<App, "saveExamSpecs" | "listExamSpecs">;

// Limits on an uploaded document: generous for any real exam, and small
// enough that a broken file is refused before it costs anything.
const MAX_SPECS = 200;
const MAX_SUBJECT = 100;
const MAX_FIELD = 500;
const MAX_NOTES = 2000;
const MIN_COEFFICIENT = 0.5;
const MAX_COEFFICIENT = 100;
/** Ten hours: longer than any written paper. */
const MAX_DURATION_MINUTES = 600;
const MAX_EXAMINABLE = 5000;
const FIRST_SESSION = 2020;
const LAST_SESSION = 2100;

const FIELDS = [
  "sessionYear",
  "subject",
  "coefficient",
  "writtenExamDate",
  "durationMinutes",
  "format",
  "calculatorRule",
  "notes",
  "examinable",
];

type SpecRow = {
  id: string;
  session_year: number;
  subject: string;
  coefficient: number;
  /** `YYYY-MM-DD`. */
  written_exam_date: string | null;
  duration_minutes: number;
  format: string;
  calculator_rule: string;
  notes: string;
};

/** The columns of a spec, with the date and the coefficient as JSON has them. */
const specColumns = (sql: Sql) => sql`
  exam_spec.id, exam_spec.session_year, exam_spec.subject,
  exam_spec.coefficient::float8 as coefficient,
  to_char(exam_spec.written_exam_date, 'YYYY-MM-DD') as written_exam_date,
  exam_spec.duration_minutes, exam_spec.format, exam_spec.calculator_rule,
  exam_spec.notes
`;

/** Whether the text is a calendar date written `YYYY-MM-DD`. */
function isIsoDate(text: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return false;
  const date = new Date(`${text}T00:00:00Z`);
  // 30 February parses to a date in March: it does not read back the same.
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(text);
}

export type SessionExam = {
  coefficient: number;
  /** `YYYY-MM-DD`, or null while it is unknown. */
  writtenExamDate: string | null;
  /** The ids of the nodes the exam may bear on; empty for the whole programme. */
  examinable: string[];
};

/**
 * Server-internal. What the exam spec of one session says of each of the
 * given subjects. A subject without a spec is absent.
 */
export async function examsOfSession(
  sql: Sql,
  sessionYear: number,
  subjects: string[],
): Promise<Map<string, SessionExam>> {
  if (subjects.length === 0) return new Map();
  const rows = await sql<(SpecRow & { examinable: string[] })[]>`
    select ${specColumns(sql)},
      array(
        select listed.node_id from exam_spec_node listed
        where listed.exam_spec_id = exam_spec.id
      ) as examinable
    from exam_spec
    where session_year = ${sessionYear} and subject in ${sql(subjects)}
  `;
  return new Map(
    rows.map((row) => [
      row.subject,
      {
        coefficient: row.coefficient,
        writtenExamDate: row.written_exam_date,
        examinable: row.examinable,
      },
    ]),
  );
}

/** What a programme key looks like. */
const KEY = /^[a-z0-9]+(-[a-z0-9]+)*$/;

/** Raised inside the saving transaction, to undo it and report why. */
class Refused extends Error {
  problems: string[];
  constructor(problems: string[]) {
    super("Exam specs refused");
    this.problems = problems;
  }
}

/** The `examinable` field of a spec, or null with the problem noted. */
function checkExaminable(
  value: unknown,
  at: string,
  problems: string[],
): ExamSpec["examinable"] {
  // Null is what the list of specs gives back for the whole programme.
  if (value === undefined || value === null) return null;
  if (!isRecord(value)) {
    problems.push(`${at}: an object with a programme and its nodes is required.`);
    return null;
  }
  const { programme, nodes } = value;
  if (
    typeof programme !== "string" ||
    programme.length > MAX_FIELD ||
    !KEY.test(programme)
  ) {
    problems.push(`${at}.programme: the key of a programme is required.`);
    return null;
  }
  if (
    !Array.isArray(nodes) ||
    nodes.length === 0 ||
    nodes.length > MAX_EXAMINABLE ||
    !nodes.every(isNodeCode) ||
    new Set(nodes).size !== nodes.length
  ) {
    problems.push(
      `${at}.nodes: a list of distinct node codes is required; leave examinable out when the whole programme is examinable.`,
    );
    return null;
  }
  return { programme, nodes: nodes as string[] };
}

/**
 * Checks an untrusted document of exam specs. Returns the specs, or the list
 * of problems found, each naming the spec and the field at fault.
 */
function checkDocument(
  input: unknown,
): { specs: ExamSpec[] } | { problems: string[] } {
  if (!isRecord(input) || !Array.isArray(input.specs)) {
    return { problems: ["The document must be a JSON object with a list `specs`."] };
  }
  if (input.specs.length === 0) return { problems: ["specs: the list is empty."] };
  if (input.specs.length > MAX_SPECS) {
    return { problems: [`specs: more than ${MAX_SPECS} specs.`] };
  }
  const problems: string[] = [];
  const specs: ExamSpec[] = [];
  const seen = new Set<string>();
  for (const [index, raw] of input.specs.entries()) {
    const at = `specs[${index}]`;
    if (!isRecord(raw)) {
      problems.push(`${at}: an object is required.`);
      continue;
    }
    // A misspelt field would otherwise pass for one left out.
    for (const key of Object.keys(raw)) {
      if (!FIELDS.includes(key)) {
        problems.push(`${at}.${key.slice(0, 50)}: unknown field.`);
      }
    }
    const text = (field: string, max: number, optional = false): string => {
      const value = raw[field];
      if (optional && value === undefined) return "";
      if (
        typeof value === "string" &&
        (optional || value.trim() !== "") &&
        value.length <= max &&
        !value.includes("\u0000")
      ) {
        return value.trim();
      }
      problems.push(
        `${at}.${field}: a ${optional ? "" : "non-empty "}text of at most ${max} characters is required.`,
      );
      return "";
    };
    const whole = (field: string, min: number, max: number): number => {
      const value = raw[field];
      if (Number.isInteger(value) && (value as number) >= min && (value as number) <= max) {
        return value as number;
      }
      problems.push(`${at}.${field}: a whole number from ${min} to ${max} is required.`);
      return min;
    };

    const before = problems.length;
    const sessionYear = whole("sessionYear", FIRST_SESSION, LAST_SESSION);
    const yearKnown = problems.length === before;
    const subject = text("subject", MAX_SUBJECT);
    if (subject !== "" && !isSubject(subject)) {
      problems.push(
        `${at}.subject: a known subject is required, such as maths-specialite or philosophie.`,
      );
    }
    const coefficient = raw.coefficient;
    if (
      typeof coefficient !== "number" ||
      !Number.isFinite(coefficient) ||
      coefficient < MIN_COEFFICIENT ||
      coefficient > MAX_COEFFICIENT ||
      // The column keeps two decimals; a finer value would be rounded.
      Number(coefficient.toFixed(2)) !== coefficient
    ) {
      problems.push(
        `${at}.coefficient: a number from ${MIN_COEFFICIENT} to ${MAX_COEFFICIENT}, with at most two decimals, is required.`,
      );
    }
    const date = raw.writtenExamDate;
    if (date !== null && (typeof date !== "string" || !isIsoDate(date))) {
      problems.push(
        `${at}.writtenExamDate: a date written YYYY-MM-DD is required, or null while it is unknown.`,
      );
    } else if (
      typeof date === "string" &&
      yearKnown &&
      !date.startsWith(`${sessionYear}-`)
    ) {
      problems.push(`${at}.writtenExamDate: the date must fall in the session year.`);
    }
    const key = `${sessionYear} ${subject}`;
    if (yearKnown && subject !== "") {
      if (seen.has(key)) {
        problems.push(`${at}: a second spec for session ${sessionYear}, ${subject}.`);
      }
      seen.add(key);
    }
    specs.push({
      sessionYear,
      subject,
      coefficient: coefficient as number,
      writtenExamDate: date as string | null,
      durationMinutes: whole("durationMinutes", 1, MAX_DURATION_MINUTES),
      format: text("format", MAX_FIELD),
      calculatorRule: text("calculatorRule", MAX_FIELD),
      notes: text("notes", MAX_NOTES, true),
      examinable: checkExaminable(raw.examinable, `${at}.examinable`, problems),
    });
  }
  return problems.length > 0 ? { problems } : { specs };
}

export function examSpecOperations({ sql, clock }: AppDeps): ExamSpecOperations {
  return {
    async saveExamSpecs(sessionToken, input) {
      const admin = await staffFor({ sql, clock }, sessionToken, "admin");
      if (typeof admin === "string") return { ok: false, reason: admin };
      const document = checkDocument(input);
      if ("problems" in document) {
        return { ok: false, reason: "invalid-document", problems: document.problems };
      }
      const { specs } = document;
      // Together or not at all.
      const saving = sql.begin(async (tx) => {
        const problems: string[] = [];
        for (const [index, spec] of specs.entries()) {
          const [saved] = await tx<{ id: string }[]>`
            insert into exam_spec (session_year, subject, coefficient,
              written_exam_date, duration_minutes, format, calculator_rule,
              notes)
            values (${spec.sessionYear}, ${spec.subject}, ${spec.coefficient},
              ${spec.writtenExamDate}, ${spec.durationMinutes}, ${spec.format},
              ${spec.calculatorRule}, ${spec.notes})
            on conflict (session_year, subject) do update
            set coefficient = excluded.coefficient,
              written_exam_date = excluded.written_exam_date,
              duration_minutes = excluded.duration_minutes,
              format = excluded.format,
              calculator_rule = excluded.calculator_rule,
              notes = excluded.notes
            returning id
          `;
          await tx`delete from exam_spec_node where exam_spec_id = ${saved!.id}`;
          if (!spec.examinable) continue;
          const at = `specs[${index}].examinable`;
          const { programme, nodes } = spec.examinable;
          // Locked, so that the text is not replaced while its nodes are listed.
          const [version] = await tx<
            { id: string; subject: string; signed_off_at: Date | null }[]
          >`
            select id, subject, signed_off_at from programme_version
            where key = ${programme} for share
          `;
          // A draft can still be replaced, which would empty the list.
          if (!version || version.signed_off_at === null) {
            problems.push(`${at}.programme: ${programme} is not a signed-off programme.`);
            continue;
          }
          if (version.subject !== spec.subject) {
            problems.push(
              `${at}.programme: ${programme} is not a programme of ${spec.subject}.`,
            );
            continue;
          }
          const found = await tx<{ id: string; code: string }[]>`
            select id, code from node
            where programme_version_id = ${version.id} and code in ${tx(nodes)}
          `;
          const known = new Set(found.map((node) => node.code));
          const unknown = nodes.filter((code) => !known.has(code));
          if (unknown.length > 0) {
            problems.push(
              `${at}.nodes: ${unknown.slice(0, 10).join(", ")} not found in ${programme}.`,
            );
            continue;
          }
          await tx`
            insert into exam_spec_node ${tx(
              found.map((node) => ({ exam_spec_id: saved!.id, node_id: node.id })),
            )}
          `;
        }
        // The throw undoes every spec of the document.
        if (problems.length > 0) throw new Refused(problems);
        return { ok: true, saved: specs.length } as const;
      });
      return saving.catch((error: unknown) => {
        if (!(error instanceof Refused)) throw error;
        return {
          ok: false,
          reason: "invalid-document",
          problems: error.problems,
        } as const;
      });
    },

    async listExamSpecs(sessionToken) {
      const staff = await staffFor({ sql, clock }, sessionToken, "reviewer");
      if (typeof staff === "string") return { ok: false, reason: staff };
      const rows = await sql<SpecRow[]>`
        select ${specColumns(sql)} from exam_spec
        order by session_year, subject
      `;
      const listed = await sql<
        { exam_spec_id: string; programme: string; code: string }[]
      >`
        select listed.exam_spec_id, version.key as programme, node.code
        from exam_spec_node listed
        join node on node.id = listed.node_id
        join programme_version version on version.id = node.programme_version_id
        order by node.code
      `;
      const examinable = new Map<string, NonNullable<ExamSpec["examinable"]>>();
      for (const row of listed) {
        const entry = examinable.get(row.exam_spec_id) ?? {
          programme: row.programme,
          nodes: [],
        };
        entry.nodes.push(row.code);
        examinable.set(row.exam_spec_id, entry);
      }
      return {
        ok: true,
        specs: rows.map(
          (row): ExamSpec => ({
            sessionYear: row.session_year,
            subject: row.subject,
            coefficient: row.coefficient,
            writtenExamDate: row.written_exam_date,
            durationMinutes: row.duration_minutes,
            format: row.format,
            calculatorRule: row.calculator_rule,
            notes: row.notes,
            examinable: examinable.get(row.id) ?? null,
          }),
        ),
      };
    },
  };
}
