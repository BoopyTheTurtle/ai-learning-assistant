import { afterEach, beforeEach, describe, expect, test } from "vitest";
import type { ProfileInput } from "../src/server/app.ts";
import { createTestApp, days, minutes, signIn, type TestApp } from "./harness.ts";

const ADMIN = "admin@example.test";
const REVIEWER = "prof@example.test";
const KEY = "maths-2019";

let t: TestApp;
let admin: string;
let reviewer: string;
let student: string;
let programmeId: string;

/** A small made-up programme the student follows through the maths spécialité. */
const programme = (changes: Record<string, unknown> = {}) => ({
  key: KEY,
  subject: "maths-specialite",
  track: "generale",
  level: "terminale",
  title: "Programme de 2019",
  boReference: "BO spécial n° 8 du 25 juillet 2019",
  nor: "MENE1921246A",
  sourceUrl: "https://example.test/2019.pdf",
  firstSchoolYear: 2020,
  lastSchoolYear: null,
  nodes: [
    {
      code: "AN",
      type: "theme",
      wording: "Analyse",
      children: [
        {
          code: "AN.1",
          type: "chapter",
          wording: "Suites",
          children: [
            { code: "AN.1.C1", type: "notion", wording: "Suites récurrentes." },
            { code: "AN.1.C2", type: "notion", wording: "Limite d’une suite." },
          ],
        },
        {
          code: "AN.2",
          type: "chapter",
          wording: "Limites des fonctions",
          children: [{ code: "AN.2.C1", type: "notion", wording: "Limite en un point." }],
        },
      ],
    },
  ],
  prerequisites: [{ node: "AN.2", requires: "AN.1.C2" }],
  ...changes,
});

async function publish(document: Record<string, unknown>): Promise<string> {
  const loaded = await t.app.loadProgramme(admin, document);
  if (!loaded.ok) throw new Error(`Load failed: ${JSON.stringify(loaded)}`);
  const signed = await t.app.signOffProgramme(reviewer, loaded.id);
  if (!signed.ok) throw new Error(`Sign-off failed: ${signed.reason}`);
  return loaded.id;
}

const profile = (changes: Partial<ProfileInput> = {}): ProfileInput => ({
  displayName: "Léa",
  birthYear: 2009,
  birthMonth: 6,
  sessionYear: 2027,
  specialities: ["maths", "physique-chimie"],
  options: [],
  consent: true,
  ...changes,
});

async function newStudent(
  email: string,
  changes: Partial<ProfileInput> = {},
): Promise<string> {
  const session = await signIn(t, email);
  const result = await t.app.completeProfile(session, profile(changes));
  if (!result.ok) throw new Error(`Profile refused: ${result.reason}`);
  return session;
}

/** That many more students, each with a pseudonym of their own. */
async function students(count: number, prefix = "eleve"): Promise<string[]> {
  const sessions: string[] = [];
  for (let index = 1; index <= count; index += 1) {
    sessions.push(
      await newStudent(`${prefix}-${index}@example.test`, {
        displayName: `Pseudo${prefix}${index}`,
      }),
    );
  }
  return sessions;
}

beforeEach(async () => {
  t = await createTestApp({ firstAdminEmail: ADMIN });
  admin = await signIn(t, ADMIN);
  reviewer = await signIn(t, REVIEWER);
  await t.app.setRole(admin, REVIEWER, "reviewer");
  programmeId = await publish(programme());
  student = await newStudent("lea@example.test");
});
afterEach(async () => {
  await t.close();
});

const credits = {
  source: "Rédaction de l’association",
  licence: "CC BY 4.0",
  attribution: "Association Terminale, 2027",
  pool: "open",
};

type Draft = Record<string, unknown> & { ref: string };

const recall = (ref: string, nodes = ["AN.1.C1"]): Draft => ({
  ref,
  nodes,
  type: "recall",
  ...credits,
  body: { prompt: `Rappel ${ref}`, answer: "Réponse." },
});

const chain = (ref: string): Draft => ({
  ref,
  nodes: ["AN.1.C1"],
  type: "chain",
  ...credits,
  body: {
    title: "Une chaîne",
    stages: [
      { kind: "worked", statement: "S", steps: [{ text: "Un", expected: "1" }] },
      {
        kind: "half",
        statement: "S",
        steps: [
          { text: "Un", expected: "1", given: true },
          { text: "Deux", expected: "2" },
        ],
      },
      { kind: "solo", statement: "S", steps: [{ text: "Trois", expected: "3" }] },
    ],
  },
});

/** Imports one item, leaves it pending, and returns its id. */
async function imported(draft: Draft): Promise<string> {
  const result = await t.app.importItems(admin, { programme: KEY, items: [draft] });
  if (!result.ok) throw new Error(`Import failed: ${JSON.stringify(result)}`);
  const list = await t.app.listItems(reviewer, { programmeId });
  if (!list.ok) throw new Error(`List failed: ${list.reason}`);
  const found = list.items.find((entry) => entry.ref === draft.ref);
  if (!found) throw new Error(`Item ${draft.ref} was not imported`);
  return found.id;
}

/** Imports one item, has the reviewer approve it, and returns its id. */
async function approved(draft: Draft): Promise<string> {
  const id = await imported(draft);
  const result = await t.app.reviewItem(reviewer, id, { action: "approve", version: 1 });
  if (!result.ok) throw new Error(`Approval failed: ${JSON.stringify(result)}`);
  return id;
}

/** The student is served the item: an attempt is opened on it. */
async function served(itemId: string, session = student): Promise<string> {
  const started = await t.app.startAttempt(session, itemId);
  if (!started.ok) throw new Error(`Start failed: ${started.reason}`);
  return started.attemptId;
}

/** The student is served the item and answers it, so that it can be served again. */
async function answered(itemId: string, session = student): Promise<void> {
  const attemptId = await served(itemId, session);
  await t.app.stateConfidence(session, attemptId, 3);
  const graded = await t.app.submitAnswer(session, attemptId, { knewIt: true });
  if (!graded.ok) throw new Error(`Answer refused: ${graded.reason}`);
}

/** Each of the students is served the item and flags it. */
async function flaggedBy(itemId: string, sessions: string[], reason = "La réponse est fausse.") {
  for (const session of sessions) {
    await served(itemId, session);
    expect(await t.app.flagItem(session, itemId, reason)).toEqual({ ok: true });
  }
}

async function flagsOf(itemId: string) {
  const result = await t.app.itemFlags(reviewer, itemId);
  if (!result.ok) throw new Error(result.reason);
  return result.versions;
}

async function listed(filter: { withdrawn?: boolean; flagged?: boolean } = {}) {
  const result = await t.app.listItems(reviewer, { programmeId, ...filter });
  if (!result.ok) throw new Error(result.reason);
  return result.items;
}

const isServed = async (itemId: string, session: string) =>
  (await t.app.startAttempt(session, itemId)).ok;

describe("flagging an item", () => {
  test("a student who was served an item flags it with a short reason, which the reviewer reads", async () => {
    const itemId = await approved(recall("r1"));
    const attemptId = await served(itemId);
    t.advance(minutes(2));

    const result = await t.app.flagItem(student, itemId, "  La réponse contredit le cours.  ");

    expect(result).toEqual({ ok: true });
    expect(await flagsOf(itemId)).toEqual([
      {
        version: 1,
        count: 1,
        flags: [
          { reason: "La réponse contredit le cours.", at: new Date("2027-01-18T08:02:00Z") },
        ],
      },
    ]);
    // The student sees that their report is in.
    const seen = await t.app.attempt(student, attemptId);
    expect(seen.ok && seen.attempt.flagged).toBe(true);
  });

  test("an attempt on an item the student has not flagged says so", async () => {
    const itemId = await approved(recall("r1"));
    const attemptId = await served(itemId);
    const [other] = await students(1);
    await flaggedBy(itemId, [other!]);

    const seen = await t.app.attempt(student, attemptId);

    expect(seen.ok && seen.attempt.flagged).toBe(false);
  });

  test("a student who was never served the item cannot flag it", async () => {
    const itemId = await approved(recall("r1"));

    expect(await t.app.flagItem(student, itemId, "Je ne l’ai jamais vue.")).toEqual({
      ok: false,
      reason: "not-found",
    });
    expect(await flagsOf(itemId)).toEqual([]);
  });

  test("working on a chain is being served it: the chain can be flagged", async () => {
    const itemId = await approved(chain("c1"));
    const started = await t.app.startChain(student, itemId);
    if (!started.ok) throw new Error(started.reason);
    const before = await t.app.chain(student, started.chainAttemptId);
    expect(before.ok && before.chain.flagged).toBe(false);

    expect(await t.app.flagItem(student, itemId, "L’étape 2 est fausse.")).toEqual({
      ok: true,
    });

    expect(await flagsOf(itemId)).toMatchObject([
      { version: 1, count: 1, flags: [{ reason: "L’étape 2 est fausse." }] },
    ]);
    const after = await t.app.chain(student, started.chainAttemptId);
    expect(after.ok && after.chain.flagged).toBe(true);
  });

  test("a student flags a version once", async () => {
    const itemId = await approved(recall("r1"));
    await served(itemId);
    await t.app.flagItem(student, itemId, "Première remarque.");

    expect(await t.app.flagItem(student, itemId, "Seconde remarque.")).toEqual({
      ok: false,
      reason: "already-flagged",
    });
    expect(await flagsOf(itemId)).toMatchObject([
      { version: 1, count: 1, flags: [{ reason: "Première remarque." }] },
    ]);
  });

  test("two flags sent at once by one student leave one", async () => {
    const itemId = await approved(recall("r1"));
    await served(itemId);

    const results = await Promise.all([
      t.app.flagItem(student, itemId, "Première remarque."),
      t.app.flagItem(student, itemId, "Seconde remarque."),
    ]);

    expect(results.filter((result) => result.ok)).toHaveLength(1);
    expect(results.filter((result) => !result.ok)).toEqual([
      { ok: false, reason: "already-flagged" },
    ]);
    expect(await flagsOf(itemId)).toMatchObject([{ count: 1 }]);
  });

  test.each([
    ["abc", "abc"],
    ["  abc  ", "abc"],
    ["é".repeat(500), "é".repeat(500)],
    [` ${"x".repeat(500)} `, "x".repeat(500)],
  ])("the reason %j is kept, trimmed", async (reason, kept) => {
    const itemId = await approved(recall("r1"));
    await served(itemId);

    expect(await t.app.flagItem(student, itemId, reason)).toEqual({ ok: true });
    expect((await flagsOf(itemId))[0]!.flags[0]!.reason).toBe(kept);
  });

  test.each([
    // Control characters and the characters that reorder text are dropped.
    ["a\u0000bc", "abc"],
    ["Faux\u202e : voir la correction\u202c.", "Faux : voir la correction."],
    ["\u2066La réponse\u2069 est\u200f fausse\u0007\u001b.", "La réponse est fausse."],
    // A line break or a tab becomes a space.
    ["Ligne une\nligne deux\tfin", "Ligne une ligne deux fin"],
  ])("the reason %j is stored as %j", async (reason, kept) => {
    const itemId = await approved(recall("r1"));
    await served(itemId);

    expect(await t.app.flagItem(student, itemId, reason)).toEqual({ ok: true });
    expect((await flagsOf(itemId))[0]!.flags[0]!.reason).toBe(kept);
  });

  test("a student flags ten items a day at most", async () => {
    const drafts = Array.from({ length: 11 }, (_, index) =>
      recall(`lot-${String(index + 1).padStart(2, "0")}`),
    );
    const batch = await t.app.importItems(admin, { programme: KEY, items: drafts });
    expect(batch).toMatchObject({ ok: true });
    const ids = (await listed()).map((item) => item.id);
    for (const id of ids) {
      await t.app.reviewItem(reviewer, id, { action: "approve", version: 1 });
      await served(id);
    }
    for (const id of ids.slice(0, 10)) {
      expect(await t.app.flagItem(student, id, "Une remarque.")).toEqual({ ok: true });
    }

    expect(await t.app.flagItem(student, ids[10]!, "Une de trop.")).toEqual({
      ok: false,
      reason: "too-many-flags",
    });
    expect(await flagsOf(ids[10]!)).toEqual([]);
    // Another student has a count of their own.
    const [other] = await students(1);
    await served(ids[10]!, other!);
    expect(await t.app.flagItem(other!, ids[10]!, "Une remarque.")).toEqual({ ok: true });

    // 18 January at 23:30 in Paris: still the same day. Half an hour later, a new one.
    t.advance(minutes(14 * 60 + 30));
    expect(await t.app.flagItem(student, ids[10]!, "Une de trop.")).toMatchObject({
      reason: "too-many-flags",
    });
    t.advance(minutes(31));
    expect(await t.app.flagItem(student, ids[10]!, "Le lendemain.")).toEqual({ ok: true });
  });

  test.each([[""], ["  "], ["ab"], [" ab "], ["x".repeat(501)], ["\u0000\u202e\u0007ab"], [12], [null], [undefined]])(
    "the reason %j is refused",
    async (reason) => {
      const itemId = await approved(recall("r1"));
      await served(itemId);

      expect(await t.app.flagItem(student, itemId, reason as string)).toEqual({
        ok: false,
        reason: "invalid-reason",
      });
      expect(await flagsOf(itemId)).toEqual([]);
    },
  );

  test("an unknown or malformed item is not flagged", async () => {
    for (const id of ["00000000-0000-4000-8000-000000000000", "nope", "", 12, null]) {
      expect(await t.app.flagItem(student, id as string, "Une remarque.")).toEqual({
        ok: false,
        reason: "not-found",
      });
    }
  });

  test("only an active student flags", async () => {
    const itemId = await approved(recall("r1"));
    await served(itemId);
    const newcomer = await signIn(t, "nouveau@example.test");

    for (const [session, reason] of [
      [undefined, "not-signed-in"],
      ["not-a-session", "not-signed-in"],
      [newcomer, "not-active"],
      [reviewer, "not-active"],
      [admin, "not-active"],
    ] as const) {
      expect(await t.app.flagItem(session, itemId, "Une remarque.")).toEqual({
        ok: false,
        reason,
      });
    }
    expect(await flagsOf(itemId)).toEqual([]);
  });

  test("an item withdrawn by a reviewer is no longer flagged", async () => {
    const itemId = await approved(recall("r1"));
    await served(itemId);
    await t.app.withdrawItem(reviewer, itemId, "Erreur dans l’énoncé");

    expect(await t.app.flagItem(student, itemId, "Une remarque.")).toEqual({
      ok: false,
      reason: "not-found",
    });
    expect(await flagsOf(itemId)).toEqual([]);
  });

  test("an item in the non-commercial pool is no longer flagged once the pool is closed", async () => {
    const itemId = await approved({ ...recall("r1"), pool: "non-commercial" });
    await t.app.setNonCommercialPool(admin, { enabled: true, clearedByLawyer: true });
    await served(itemId);
    await t.app.setNonCommercialPool(admin, { enabled: false });

    expect(await t.app.flagItem(student, itemId, "Une remarque.")).toEqual({
      ok: false,
      reason: "not-found",
    });
    expect(await flagsOf(itemId)).toEqual([]);
  });

  test("an item of a programme the student no longer follows is no longer flagged", async () => {
    const itemId = await approved(recall("r1"));
    await served(itemId);
    const changed = await t.app.changeStudyChoices(student, {
      specialities: ["physique-chimie", "svt"],
      options: [],
    });
    expect(changed).toEqual({ ok: true });

    expect(await t.app.flagItem(student, itemId, "Une remarque.")).toEqual({
      ok: false,
      reason: "not-found",
    });
    expect(await flagsOf(itemId)).toEqual([]);
  });

  test("an item whose node is now locked is no longer flagged", async () => {
    // AN.2 waits for AN.1.C2. With no question there, the chapter is open.
    const itemId = await approved(recall("r1", ["AN.2.C1"]));
    await served(itemId);
    // A question arrives on the prerequisite: the chapter now waits for it.
    await approved(recall("pre", ["AN.1.C2"]));

    expect(await t.app.flagItem(student, itemId, "Une remarque.")).toEqual({
      ok: false,
      reason: "not-found",
    });
  });
});

/**
 * Has the two students flag another item at the same moment, so that the
 * database connections two flags need at once are open: the two flags a
 * test then sends together truly meet.
 */
async function flaggingTogetherBefore(first: string, second: string) {
  const warmUp = await approved(recall("echauffement", ["AN.1.C2"]));
  await served(warmUp, first);
  await served(warmUp, second);
  await Promise.all([
    t.app.flagItem(first, warmUp, "Pour voir."),
    t.app.flagItem(second, warmUp, "Pour voir."),
  ]);
}

describe("three flags pull the item", () => {
  test("two flags leave the item in circulation; the third, from a third student, pulls it, and a fourth student is not served it", async () => {
    const itemId = await approved(recall("r1"));
    const [a, b, c, d] = await students(4);
    await flaggedBy(itemId, [a!, b!]);
    expect(await isServed(itemId, d!)).toBe(true);
    expect((await listed({ withdrawn: true })).map((item) => item.id)).toEqual([]);
    t.advance(minutes(5));

    await flaggedBy(itemId, [c!]);

    expect(await t.app.startAttempt(student, itemId)).toEqual({
      ok: false,
      reason: "not-found",
    });
    const practice = await t.app.practiceItems(student, "AN.1");
    expect(practice.ok && practice.items).toEqual([]);
    // Nor can the student who had it open go on with it.
    expect(await t.app.flagItem(d!, itemId, "Moi aussi.")).toEqual({
      ok: false,
      reason: "not-found",
    });
    const history = await t.app.itemHistory(reviewer, itemId);
    expect(history.ok && history.withdrawn).toEqual({
      by: null,
      at: new Date("2027-01-18T08:05:00Z"),
      reason: "Retiré automatiquement après trois signalements d'élèves sur cette version.",
    });
  });

  test("the reviewer finds the pulled item with its flag count and the texts of the flags", async () => {
    const itemId = await approved(recall("r1"));
    await approved(recall("r2"));
    const [a, b, c] = await students(3);
    await flaggedBy(itemId, [a!], "La réponse est fausse.");
    t.advance(minutes(1));
    await flaggedBy(itemId, [b!], "L’énoncé est ambigu.");
    t.advance(minutes(1));
    await flaggedBy(itemId, [c!], "Faute de frappe.");

    expect(await listed({ withdrawn: true })).toMatchObject([
      { id: itemId, flagCount: 3, withdrawn: { by: null } },
    ]);
    expect((await listed({ flagged: true })).map((item) => item.id)).toEqual([itemId]);
    expect((await listed({ flagged: false })).map((item) => item.ref)).toEqual(["r2"]);
    expect((await listed()).map((item) => [item.ref, item.flagCount])).toEqual([
      ["r1", 3],
      ["r2", 0],
    ]);
    expect(await flagsOf(itemId)).toEqual([
      {
        version: 1,
        count: 3,
        flags: [
          { reason: "La réponse est fausse.", at: new Date("2027-01-18T08:00:00Z") },
          { reason: "L’énoncé est ambigu.", at: new Date("2027-01-18T08:01:00Z") },
          { reason: "Faute de frappe.", at: new Date("2027-01-18T08:02:00Z") },
        ],
      },
    ]);
  });

  test("what staff read of the flags names no student: neither address nor pseudonym", async () => {
    const itemId = await approved(recall("r1"));
    const sessions = await students(3);
    await flaggedBy(itemId, sessions);

    const read = JSON.stringify([
      await t.app.itemFlags(reviewer, itemId),
      await t.app.itemFlags(admin, itemId),
      await t.app.listItems(reviewer, { programmeId }),
      await t.app.itemHistory(reviewer, itemId),
      await t.app.flagStats(reviewer),
    ]);

    expect(read).toContain("La réponse est fausse.");
    expect(read).not.toMatch(/eleve-\d@example\.test/);
    expect(read).not.toContain("Pseudoeleve");
    expect(Object.keys((await flagsOf(itemId))[0]!.flags[0]!).sort()).toEqual(["at", "reason"]);
  });

  test("of two third flags sent at once, one pulls the item and the other finds it gone", async () => {
    const itemId = await approved(recall("r1"));
    const [a, b, c, d] = await students(4);
    await flaggedBy(itemId, [a!, b!]);
    await served(itemId, c!);
    await served(itemId, d!);
    await flaggingTogetherBefore(c!, d!);

    const results = await Promise.all([
      t.app.flagItem(c!, itemId, "Troisième."),
      t.app.flagItem(d!, itemId, "Troisième aussi."),
    ]);

    expect(results.filter((result) => result.ok)).toHaveLength(1);
    expect(results.filter((result) => !result.ok)).toEqual([
      { ok: false, reason: "not-found" },
    ]);
    expect(await flagsOf(itemId)).toMatchObject([{ version: 1, count: 3 }]);
    expect(await listed({ withdrawn: true })).toMatchObject([{ id: itemId, flagCount: 3 }]);
  });

  test("a second and a third flag sent at once still pull the item", async () => {
    const itemId = await approved(recall("r1"));
    const [a, b, c] = await students(3);
    await flaggedBy(itemId, [a!]);
    await served(itemId, b!);
    await served(itemId, c!);
    await flaggingTogetherBefore(b!, c!);

    const results = await Promise.all([
      t.app.flagItem(b!, itemId, "Deuxième."),
      t.app.flagItem(c!, itemId, "Troisième."),
    ]);

    expect(results).toEqual([{ ok: true }, { ok: true }]);
    expect(await listed({ withdrawn: true })).toMatchObject([{ id: itemId, flagCount: 3 }]);
  });

  test("a flag is on the version the student was served, and the count of a new version starts from nothing", async () => {
    const itemId = await approved(recall("r1"));
    const [a, b] = await students(2);
    // Léa saw version 1 too, and says nothing yet.
    await answered(itemId);
    // Two flags on version 1.
    for (const session of [a!, b!]) {
      await answered(itemId, session);
      expect(await t.app.flagItem(session, itemId, "Sur la version 1.")).toEqual({ ok: true });
    }
    // The reviewer corrects the item: version 2 is served from now on.
    const edited = await t.app.reviewItem(reviewer, itemId, {
      action: "edit",
      version: 1,
      body: { prompt: "Rappel corrigé", answer: "Réponse." },
    });
    expect(edited).toMatchObject({ ok: true, version: 2 });

    // A student who has not seen version 2 has nothing new to flag.
    expect(await t.app.flagItem(a!, itemId, "Encore.")).toEqual({
      ok: false,
      reason: "already-flagged",
    });
    // Léa's flag is on the version she saw: a third flag on version 1, which
    // is no longer served, pulls nothing.
    expect(await t.app.flagItem(student, itemId, "Sur la version 1, en retard.")).toEqual({
      ok: true,
    });
    expect(await flagsOf(itemId)).toMatchObject([{ version: 1, count: 3 }]);
    expect(await listed()).toMatchObject([{ id: itemId, flagCount: 0, withdrawn: null }]);
    // Served version 2, the same student may flag it: the count starts again.
    await served(itemId, a!);
    expect(await t.app.flagItem(a!, itemId, "Sur la version 2.")).toEqual({ ok: true });

    expect(await isServed(itemId, student)).toBe(true);
    expect(await flagsOf(itemId)).toMatchObject([
      { version: 2, count: 1, flags: [{ reason: "Sur la version 2." }] },
      { version: 1, count: 3 },
    ]);
    expect(await listed()).toMatchObject([{ id: itemId, flagCount: 1, withdrawn: null }]);

    // Two more students on version 2 pull it.
    const [c, d] = await students(2, "autre");
    await flaggedBy(itemId, [c!, d!]);
    expect(await listed({ withdrawn: true })).toMatchObject([{ id: itemId, flagCount: 3 }]);
  });
});

describe("back in circulation", () => {
  /** An item pulled by three flags on its version 1. */
  async function pulled(): Promise<string> {
    const itemId = await approved(recall("r1"));
    await flaggedBy(itemId, await students(3));
    expect(await isServed(itemId, student)).toBe(false);
    return itemId;
  }

  test("an edit puts the item back in circulation on a new version, whose count starts from nothing", async () => {
    const itemId = await pulled();

    const edited = await t.app.reviewItem(reviewer, itemId, {
      action: "edit",
      version: 1,
      body: { prompt: "Rappel corrigé", answer: "Réponse." },
    });

    expect(edited).toMatchObject({ ok: true, version: 2 });
    expect(await isServed(itemId, student)).toBe(true);
    expect(await listed()).toMatchObject([
      { id: itemId, approvedVersion: 2, flagCount: 0, withdrawn: null },
    ]);
    expect((await listed({ flagged: true })).map((item) => item.id)).toEqual([]);
    // The flags of version 1 stay on record.
    expect(await flagsOf(itemId)).toMatchObject([{ version: 1, count: 3 }]);
  });

  test("approving a new imported version puts the item back in circulation too", async () => {
    const itemId = await pulled();
    await t.app.importItems(admin, {
      programme: KEY,
      items: [{ ...recall("r1"), body: { prompt: "Rappel réécrit", answer: "Réponse." } }],
    });
    // Still pulled while the new version waits for its review.
    expect(await isServed(itemId, student)).toBe(false);

    const approvedAgain = await t.app.reviewItem(reviewer, itemId, {
      action: "approve",
      version: 2,
    });

    expect(approvedAgain).toMatchObject({ ok: true, version: 2 });
    expect(await isServed(itemId, student)).toBe(true);
    expect(await listed()).toMatchObject([{ id: itemId, flagCount: 0, withdrawn: null }]);
  });

  test("an item withdrawn by a reviewer with one flag, then reinstated, needs three fresh flags to be pulled", async () => {
    const itemId = await approved(recall("r1"));
    const [a, b, c, d] = await students(4);
    await flaggedBy(itemId, [a!]);
    t.advance(minutes(1));
    await t.app.withdrawItem(reviewer, itemId, "À vérifier");
    t.advance(minutes(1));
    expect(await t.app.reinstateItem(reviewer, itemId)).toEqual({ ok: true });
    t.advance(minutes(1));

    // Three flags in all, two since the reviewer put it back: it stays.
    await flaggedBy(itemId, [b!, c!]);
    expect(await listed()).toMatchObject([{ id: itemId, flagCount: 3, withdrawn: null }]);
    expect(await isServed(itemId, student)).toBe(true);

    // The third fresh flag pulls it.
    await flaggedBy(itemId, [d!]);
    expect(await listed({ withdrawn: true })).toMatchObject([
      { id: itemId, flagCount: 4, withdrawn: { by: null } },
    ]);
  });

  test("flags sent at the very instant of the reinstatement, before it, do not count again", async () => {
    const itemId = await pulled();

    // The clock has not moved since the three flags.
    expect(await t.app.reinstateItem(reviewer, itemId)).toEqual({ ok: true });

    const [d, e, f] = await students(3, "autre");
    await flaggedBy(itemId, [d!, e!]);
    expect(await isServed(itemId, student)).toBe(true);
    await flaggedBy(itemId, [f!]);
    expect(await listed({ withdrawn: true })).toMatchObject([{ id: itemId, flagCount: 6 }]);
  });

  test("flags sent at the same instant are listed in the order they were sent", async () => {
    const one = await approved(recall("r1"));
    const two = await approved(recall("r2"));
    const [a, b, c] = await students(3);
    const reasons = ["Premier signalement.", "Deuxième signalement.", "Troisième signalement."];
    for (const itemId of [one, two]) {
      for (const [index, session] of [a!, b!, c!].entries()) {
        await flaggedBy(itemId, [session], reasons[index]);
      }
    }

    for (const itemId of [one, two]) {
      const [version] = await flagsOf(itemId);
      expect(version!.flags.map((flag) => flag.reason)).toEqual(reasons);
    }
    const queue = await t.app.flagQueue(reviewer);
    expect(queue.ok && queue.items.map((item) => item.flags.map((flag) => flag.reason))).toEqual([
      reasons,
      reasons,
    ]);
    const items = await listed({ withdrawn: true });
    expect(items.map((item) => item.flags.map((flag) => flag.reason))).toEqual([
      reasons,
      reasons,
    ]);
  });

  test("a pulled item comes back on the same version only when a reviewer reinstates it; its flags stay visible and one more flag does not pull it again", async () => {
    const itemId = await pulled();
    t.advance(minutes(30));
    expect(await isServed(itemId, student)).toBe(false);

    expect(await t.app.reinstateItem(reviewer, itemId)).toEqual({ ok: true });

    expect(await listed()).toMatchObject([
      { id: itemId, approvedVersion: 1, flagCount: 3, withdrawn: null },
    ]);
    expect(await flagsOf(itemId)).toMatchObject([{ version: 1, count: 3 }]);
    // Served again; a fourth and a fifth flag leave it in circulation.
    const [d, e, f] = await students(3, "autre");
    await flaggedBy(itemId, [d!, e!]);
    expect(await isServed(itemId, student)).toBe(true);
    expect(await listed()).toMatchObject([{ flagCount: 5, withdrawn: null }]);
    // Three new flags since the reviewer's decision pull it again.
    await flaggedBy(itemId, [f!]);
    expect(await listed({ withdrawn: true })).toMatchObject([{ id: itemId, flagCount: 6 }]);
  });
});

describe("what staff may read", () => {
  test("the flags of an item are for reviewers and admins", async () => {
    const itemId = await approved(recall("r1"));
    await served(itemId);
    await t.app.flagItem(student, itemId, "Une remarque.");

    expect(await t.app.itemFlags(undefined, itemId)).toEqual({
      ok: false,
      reason: "not-signed-in",
    });
    expect(await t.app.itemFlags(student, itemId)).toEqual({ ok: false, reason: "forbidden" });
    expect(await t.app.flagStats(undefined)).toEqual({ ok: false, reason: "not-signed-in" });
    expect(await t.app.flagStats(student)).toEqual({ ok: false, reason: "forbidden" });
    expect(await t.app.itemFlags(admin, itemId)).toMatchObject({ ok: true });
    for (const id of ["00000000-0000-4000-8000-000000000000", "nope", ""]) {
      expect(await t.app.itemFlags(reviewer, id)).toEqual({ ok: false, reason: "not-found" });
    }
  });

  test("an item without a flag has an empty list", async () => {
    const itemId = await approved(recall("r1"));

    expect(await t.app.itemFlags(reviewer, itemId)).toEqual({ ok: true, versions: [] });
  });

  test("the share of served items that are flagged counts distinct items with a graded answer, over a period when one is named", async () => {
    expect(await t.app.flagStats(reviewer)).toEqual({
      ok: true,
      itemsServed: 0,
      itemsFlagged: 0,
      share: null,
    });
    const first = await approved(recall("r1"));
    const second = await approved(recall("r2"));
    const third = await approved(recall("r3"));
    // Approved and never served: not counted.
    await approved(recall("r4"));
    const [other] = await students(1);
    // Two items answered, one of them by two students. A third is only
    // opened: no graded answer, so it does not count as served.
    await answered(first);
    await answered(first, other!);
    await answered(second);
    await served(third);

    expect(await t.app.flagStats(reviewer)).toEqual({
      ok: true,
      itemsServed: 2,
      itemsFlagged: 0,
      share: 0,
    });

    // Two flags on the same item make one flagged item; a flag on the item
    // that was only opened is outside the count.
    await t.app.flagItem(student, first, "Une remarque.");
    await t.app.flagItem(other!, first, "Une autre remarque.");
    expect(await t.app.flagItem(student, third, "Sans y répondre.")).toEqual({ ok: true });

    expect(await t.app.flagStats(admin)).toEqual({
      ok: true,
      itemsServed: 2,
      itemsFlagged: 1,
      share: 0.5,
    });

    // The next day: one item answered, none flagged, then one flagged.
    t.advance(days(1));
    const since = new Date("2027-01-19T00:00:00Z");
    await answered(second, other!);
    expect(await t.app.flagStats(reviewer, { since })).toEqual({
      ok: true,
      itemsServed: 1,
      itemsFlagged: 0,
      share: 0,
    });
    await t.app.flagItem(other!, second, "Une remarque.");
    expect(await t.app.flagStats(reviewer, { since })).toEqual({
      ok: true,
      itemsServed: 1,
      itemsFlagged: 1,
      share: 1,
    });
    // Over all time: two items answered, both flagged.
    expect(await t.app.flagStats(reviewer)).toMatchObject({ itemsServed: 2, itemsFlagged: 2 });

    for (const bad of [new Date("nope"), "2027-01-19", 12]) {
      expect(await t.app.flagStats(reviewer, { since: bad as Date })).toEqual({
        ok: false,
        reason: "invalid-since",
      });
    }
  });
});

describe("the reviewer's queue of pulled items", () => {
  test("the items pulled by their flags are listed across programmes with the texts of the flags; a reinstated item leaves the queue", async () => {
    const otherProgramme = await publish(
      programme({
        key: "physique-2019",
        subject: "physique-chimie-specialite",
        title: "Physique-chimie de 2019",
        nodes: [{ code: "ME", type: "theme", wording: "Mouvement" }],
        prerequisites: [],
      }),
    );
    const imported = await t.app.importItems(admin, {
      programme: "physique-2019",
      items: [recall("p1", ["ME"])],
    });
    expect(imported).toMatchObject({ ok: true });
    const physics = await t.app.listItems(reviewer, { programmeId: otherProgramme });
    const physicsItem = (physics as { items: { id: string }[] }).items[0]!.id;
    await t.app.reviewItem(reviewer, physicsItem, { action: "approve", version: 1 });
    const mathsItem = await approved(recall("r1"));
    const byHand = await approved(recall("r2"));
    const [a, b, c] = await students(3);
    expect(await t.app.flagQueue(reviewer)).toEqual({ ok: true, items: [] });

    await flaggedBy(mathsItem, [a!, b!, c!], "La réponse est fausse.");
    t.advance(minutes(1));
    await flaggedBy(physicsItem, [a!, b!, c!], "Unité oubliée.");
    // Flagged once and withdrawn by a reviewer: not a pull to process.
    await flaggedBy(byHand, [a!]);
    await t.app.withdrawItem(reviewer, byHand, "Doublon");

    expect(await t.app.flagQueue(reviewer)).toEqual({
      ok: true,
      items: [
        {
          itemId: mathsItem,
          ref: "r1",
          type: "recall",
          programmeId,
          programmeTitle: "Programme de 2019",
          version: 1,
          pulledAt: new Date("2027-01-18T08:00:00Z"),
          flags: [1, 2, 3].map(() => ({
            reason: "La réponse est fausse.",
            at: new Date("2027-01-18T08:00:00Z"),
          })),
        },
        {
          itemId: physicsItem,
          ref: "p1",
          type: "recall",
          programmeId: otherProgramme,
          programmeTitle: "Physique-chimie de 2019",
          version: 1,
          pulledAt: new Date("2027-01-18T08:01:00Z"),
          flags: [1, 2, 3].map(() => ({
            reason: "Unité oubliée.",
            at: new Date("2027-01-18T08:01:00Z"),
          })),
        },
      ],
    });
    expect(JSON.stringify(await t.app.flagQueue(admin))).not.toMatch(/eleve-|Pseudo/);

    await t.app.reinstateItem(reviewer, mathsItem);
    const queue = await t.app.flagQueue(reviewer);
    expect(queue.ok && queue.items.map((item) => item.itemId)).toEqual([physicsItem]);

    expect(await t.app.flagQueue(undefined)).toEqual({ ok: false, reason: "not-signed-in" });
    expect(await t.app.flagQueue(student)).toEqual({ ok: false, reason: "forbidden" });
  });

  test("the list of items carries the texts of the flags on the version served", async () => {
    const itemId = await approved(recall("r1"));
    await approved(recall("r2"));
    const [a, b] = await students(2);
    await flaggedBy(itemId, [a!], "La réponse est fausse.");
    t.advance(minutes(1));
    await flaggedBy(itemId, [b!], "L’énoncé est ambigu.");

    expect((await listed()).map((item) => [item.ref, item.flags])).toEqual([
      [
        "r1",
        [
          { reason: "La réponse est fausse.", at: new Date("2027-01-18T08:00:00Z") },
          { reason: "L’énoncé est ambigu.", at: new Date("2027-01-18T08:01:00Z") },
        ],
      ],
      ["r2", []],
    ]);
  });
});
