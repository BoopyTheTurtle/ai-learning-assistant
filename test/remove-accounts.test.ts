import { afterEach, expect, test } from "vitest";
import { createTestApp, signIn, type TestApp } from "./harness.ts";

// The operator's one-off removal of named student accounts: the testers'
// accounts on the eve of the alpha. Staff accounts are never removed here.

const ADMIN = "admin@example.test";
let t: TestApp;

afterEach(async () => {
  await t.close();
});

test("the named student accounts are removed, and their addresses start again from nothing", async () => {
  t = await createTestApp();
  const tester = await signIn(t, "testeuse@example.test");
  await signIn(t, "autre@example.test");

  expect(
    await t.jobs.removeStudentAccounts([" Testeuse@Example.test", "autre@example.test"]),
  ).toEqual({ removed: 2, notFound: [], staff: [], invalid: [], failed: [] });

  // The old session no longer opens anything; a new sign-in opens a new account.
  expect(await t.app.currentAccount(tester)).toBeNull();
  const again = await signIn(t, "testeuse@example.test");
  expect((await t.app.currentAccount(again))?.status).toBe("needs-profile");
});

test("reviewers and admins are named back and kept", async () => {
  t = await createTestApp({ firstAdminEmail: ADMIN });
  const admin = await signIn(t, ADMIN);
  await signIn(t, "prof@example.test");
  await t.app.setRole(admin, "prof@example.test", "reviewer");

  expect(await t.jobs.removeStudentAccounts([ADMIN, "prof@example.test"])).toEqual({
    removed: 0,
    notFound: [],
    staff: [ADMIN, "prof@example.test"],
    invalid: [],
    failed: [],
  });
  expect(await t.app.currentAccount(admin)).toMatchObject({ role: "admin" });
  const prof = await signIn(t, "prof@example.test");
  expect(await t.app.currentAccount(prof)).toMatchObject({ role: "reviewer" });
});

test("an address with no account, or that is no address, is named back", async () => {
  t = await createTestApp();

  expect(await t.jobs.removeStudentAccounts(["personne@example.test", "pas une adresse"])).toEqual({
    removed: 0,
    notFound: ["personne@example.test"],
    staff: [],
    invalid: ["pas une adresse"],
    failed: [],
  });
});
