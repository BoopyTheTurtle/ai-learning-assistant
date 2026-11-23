import { afterEach, beforeEach, expect, test } from "vitest";
import { createTestApp, minutes, signIn, type TestApp } from "./harness.ts";

const ADMIN = "admin@example.test";

let t: TestApp;
let admin: string;
beforeEach(async () => {
  t = await createTestApp({ firstAdminEmail: ADMIN });
  admin = await signIn(t, ADMIN);
});
afterEach(async () => {
  await t.close();
});

const roleOf = async (session: string) =>
  (await t.app.currentAccount(session))?.role;

test("every account is a student by default", async () => {
  expect(await roleOf(await signIn(t, "lea@example.test"))).toBe("student");
});

test("the first admin comes from configuration", async () => {
  expect(await roleOf(admin)).toBe("admin");
});

test("an admin grants and revokes the reviewer role by email", async () => {
  const teacher = await signIn(t, "prof@example.test");

  expect(await t.app.setRole(admin, " Prof@Example.test", "reviewer")).toEqual({
    ok: true,
  });
  expect(await roleOf(teacher)).toBe("reviewer");

  await t.app.setRole(admin, "prof@example.test", "student");
  expect(await roleOf(teacher)).toBe("student");
});

test("staff use the app without a student profile", async () => {
  const teacher = await signIn(t, "prof@example.test");
  expect((await t.app.currentAccount(teacher))?.status).toBe("needs-profile");

  await t.app.setRole(admin, "prof@example.test", "reviewer");

  expect((await t.app.currentAccount(teacher))?.status).toBe("active");
  expect((await t.app.currentAccount(admin))?.status).toBe("active");
});

test("only an admin may manage roles", async () => {
  const student = await signIn(t, "lea@example.test");
  const reviewer = await signIn(t, "prof@example.test");
  await t.app.setRole(admin, "prof@example.test", "reviewer");

  for (const session of [student, reviewer]) {
    expect(await t.app.setRole(session, "lea@example.test", "admin")).toEqual({
      ok: false,
      reason: "forbidden",
    });
    expect(await t.app.listStaff(session)).toEqual({
      ok: false,
      reason: "forbidden",
    });
    expect(await t.app.roleHistory(session)).toEqual({
      ok: false,
      reason: "forbidden",
    });
  }
  expect(await t.app.setRole(undefined, "lea@example.test", "admin")).toEqual({
    ok: false,
    reason: "not-signed-in",
  });
  expect(await roleOf(student)).toBe("student");
});

test("a role goes only to an existing account and must be a known role", async () => {
  expect(await t.app.setRole(admin, "nobody@example.test", "reviewer")).toEqual(
    { ok: false, reason: "unknown-account" },
  );
  await signIn(t, "prof@example.test");
  expect(await t.app.setRole(admin, "prof@example.test", "wizard")).toEqual({
    ok: false,
    reason: "invalid-role",
  });
});

test("the last admin cannot be demoted", async () => {
  expect(await t.app.setRole(admin, ADMIN, "student")).toEqual({
    ok: false,
    reason: "last-admin",
  });

  await signIn(t, "second@example.test");
  await t.app.setRole(admin, "second@example.test", "admin");
  expect(await t.app.setRole(admin, ADMIN, "student")).toEqual({ ok: true });
});

test("the staff list shows reviewers and admins, not students", async () => {
  await signIn(t, "lea@example.test");
  await signIn(t, "prof@example.test");
  await t.app.setRole(admin, "prof@example.test", "reviewer");

  expect(await t.app.listStaff(admin)).toEqual({
    ok: true,
    staff: [
      { email: ADMIN, role: "admin" },
      { email: "prof@example.test", role: "reviewer" },
    ],
  });
});

test("role changes are recorded with who made them and when", async () => {
  await signIn(t, "prof@example.test");
  const seededAt = new Date("2027-01-18T08:00:00Z");
  t.advance(minutes(5));
  await t.app.setRole(admin, "prof@example.test", "reviewer");

  expect(await t.app.roleHistory(admin)).toEqual({
    ok: true,
    changes: [
      {
        email: "prof@example.test",
        role: "reviewer",
        source: "admin",
        changedBy: ADMIN,
        at: new Date(seededAt.getTime() + minutes(5)),
      },
      {
        email: ADMIN,
        role: "admin",
        source: "configuration",
        changedBy: null,
        at: seededAt,
      },
    ],
  });
});

test("the configured address is not promoted again once an admin exists", async () => {
  await signIn(t, "second@example.test");
  await t.app.setRole(admin, "second@example.test", "admin");
  await t.app.setRole(admin, ADMIN, "student");

  expect(await roleOf(await signIn(t, ADMIN))).toBe("student");
});

test("granting a role the account already holds records nothing", async () => {
  await signIn(t, "prof@example.test");
  await t.app.setRole(admin, "prof@example.test", "reviewer");
  await t.app.setRole(admin, "prof@example.test", "reviewer");

  const history = await t.app.roleHistory(admin);
  expect(history.ok && history.changes).toHaveLength(2);
});

test("an admin demoted in the meantime can no longer grant roles", async () => {
  const second = await signIn(t, "second@example.test");
  await t.app.setRole(admin, "second@example.test", "admin");
  await t.app.setRole(second, ADMIN, "student");

  expect(await t.app.setRole(admin, "second@example.test", "student")).toEqual({
    ok: false,
    reason: "forbidden",
  });
});

test("staff without a student profile cannot write study choices", async () => {
  expect(
    await t.app.changeStudyChoices(admin, {
      specialities: ["maths", "ses"],
      options: [],
    }),
  ).toEqual({ ok: false, reason: "not-active" });
});
