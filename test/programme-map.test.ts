import { afterEach, beforeEach, expect, test } from "vitest";
import type { ProfileInput } from "../src/server/app.ts";
import { createTestApp, days, signIn, type TestApp } from "./harness.ts";

const ADMIN = "admin@example.test";

let t: TestApp;
let admin: string;
let reviewer: string;
beforeEach(async () => {
  // The fake clock starts on 18 January 2027, in school year 2026.
  t = await createTestApp({ firstAdminEmail: ADMIN });
  admin = await signIn(t, ADMIN);
  reviewer = await signIn(t, "prof@example.test");
  await t.app.setRole(admin, "prof@example.test", "reviewer");
});
afterEach(async () => {
  await t.close();
});

const mathsProgramme = (changes: Record<string, unknown> = {}) => ({
  key: "maths-2019",
  subject: "maths-specialite",
  track: "generale",
  level: "terminale",
  title: "Programme de 2019",
  boReference: "BO spécial n° 8 du 25 juillet 2019",
  nor: "MENE1921246A",
  sourceUrl: "https://example.test/2019.pdf",
  firstSchoolYear: 2020,
  lastSchoolYear: 2026,
  nodes: [
    {
      code: "AN",
      type: "theme",
      wording: "Analyse",
      children: [
        { code: "AN.1", type: "chapter", wording: "Suites" },
        { code: "AN.2", type: "chapter", wording: "Limites des fonctions" },
      ],
    },
  ],
  prerequisites: [{ node: "AN.2", requires: "AN.1" }],
  ...changes,
});

const programmeOf2026 = () =>
  mathsProgramme({
    key: "maths-2026",
    title: "Programme de 2026",
    boReference: "BO n° 14 du 2 avril 2026",
    firstSchoolYear: 2027,
    lastSchoolYear: null,
  });

async function publish(document: Record<string, unknown>): Promise<void> {
  const loaded = await t.app.loadProgramme(admin, document);
  if (!loaded.ok) throw new Error(`Load failed: ${JSON.stringify(loaded)}`);
  const signed = await t.app.signOffProgramme(reviewer, loaded.id);
  if (!signed.ok) throw new Error(`Sign-off failed: ${signed.reason}`);
}

async function student(
  email: string,
  changes: Partial<ProfileInput> = {},
): Promise<string> {
  const session = await signIn(t, email);
  const result = await t.app.completeProfile(session, {
    displayName: "Léa",
    birthYear: 2009,
    birthMonth: 6,
    sessionYear: 2027,
    specialities: ["maths", "physique-chimie"],
    options: [],
    consent: true,
    ...changes,
  });
  if (!result.ok) throw new Error(`Profile refused: ${result.reason}`);
  return session;
}

async function titles(session: string): Promise<string[]> {
  const map = await t.app.programmeMap(session);
  if (!map.ok) throw new Error(`No map: ${map.reason}`);
  return map.subjects.map((subject) => subject.title);
}

test("a session 2027 student with the maths spécialité sees the 2019 programme", async () => {
  await publish(mathsProgramme());
  await publish(programmeOf2026());

  const map = await t.app.programmeMap(await student("lea@example.test"));

  expect(map.ok && map.subjects).toHaveLength(1);
  expect(map.ok && map.subjects[0]).toMatchObject({
    subject: "maths-specialite",
    title: "Programme de 2019",
    boReference: "BO spécial n° 8 du 25 juillet 2019",
  });
});

test("the map carries the official tree and each node's prerequisites", async () => {
  await publish(mathsProgramme());

  const map = await t.app.programmeMap(await student("lea@example.test"));
  if (!map.ok) throw new Error(map.reason);
  const [maths] = map.subjects;

  expect(maths!.nodes[0]!.wording).toBe("Analyse");
  expect(maths!.nodes[0]!.children.map((node) => node.wording)).toEqual([
    "Suites",
    "Limites des fonctions",
  ]);
  expect(maths!.prerequisites).toEqual([
    {
      node: "AN.2",
      requires: "AN.1",
      requiresWording: "Suites",
      requiresLevel: "terminale",
    },
  ]);
});

test("a student without the maths spécialité does not see it", async () => {
  await publish(mathsProgramme());

  const session = await student("sam@example.test", {
    specialities: ["ses", "hggsp"],
  });

  expect(await titles(session)).toEqual([]);
});

test("a draft never appears on a student's map", async () => {
  await t.app.loadProgramme(admin, mathsProgramme());

  expect(await titles(await student("lea@example.test"))).toEqual([]);
});

test("a session 2028 student switches to the 2026 programme in September 2027", async () => {
  await publish(mathsProgramme());
  await publish(programmeOf2026());
  await student("lea@example.test"); // session 2027
  await student("noe@example.test", { sessionYear: 2028 });

  // January 2027: the 2026 text is scheduled; both see the text in force.
  expect(await titles(await signIn(t, "noe@example.test"))).toEqual([
    "Programme de 2019",
  ]);

  t.advance(days(240)); // mid-September 2027

  expect(await titles(await signIn(t, "noe@example.test"))).toEqual([
    "Programme de 2026",
  ]);
  expect(await titles(await signIn(t, "lea@example.test"))).toEqual([
    "Programme de 2019",
  ]);
});

test("the map is for active students only", async () => {
  await publish(mathsProgramme());

  const noProfile = await signIn(t, "new@example.test");
  expect(await t.app.programmeMap(noProfile)).toEqual({
    ok: false,
    reason: "not-active",
  });

  const locked = await signIn(t, "tom@example.test");
  await t.app.completeProfile(locked, {
    displayName: "Tom",
    birthYear: 2012,
    birthMonth: 6,
    sessionYear: 2027,
    specialities: ["maths", "ses"],
    options: [],
    consent: true,
    parentEmail: "parent@example.test",
  });
  expect(await t.app.programmeMap(locked)).toEqual({
    ok: false,
    reason: "not-active",
  });

  expect(await t.app.programmeMap(undefined)).toEqual({
    ok: false,
    reason: "not-signed-in",
  });
});

test("an option's programme appears for the students who take it", async () => {
  await publish(
    mathsProgramme({
      key: "maths-expertes-2019",
      subject: "maths-expertes",
      title: "Mathématiques expertes",
      lastSchoolYear: null,
    }),
  );

  expect(
    await titles(
      await student("lea@example.test", { options: ["maths-expertes"] }),
    ),
  ).toEqual(["Mathématiques expertes"]);
  expect(await titles(await student("sam@example.test"))).toEqual([]);
});
