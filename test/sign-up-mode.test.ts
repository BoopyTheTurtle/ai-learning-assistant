import { afterEach, expect, test } from "vitest";
import { createTestApp, signIn, type TestApp } from "./harness.ts";

// Sign-up by invitation, for the closed alpha. The harness opens sign-up
// for the other test files; these ones start from the real default.

const ADMIN = "admin@example.test";
let t: TestApp;

afterEach(async () => {
  await t.close();
});

const statusOf = async (email: string) =>
  (await t.app.currentAccount(await signIn(t, email)))!.status;

test("by default sign-up is by invitation: a new account waits, the first admin does not", async () => {
  t = await createTestApp({ firstAdminEmail: ADMIN, signUp: "invite" });
  const admin = await signIn(t, ADMIN);

  expect(await t.app.currentAccount(admin)).toMatchObject({ role: "admin", status: "active" });
  expect(await t.app.signUpMode(admin)).toEqual({ ok: true, mode: "invite" });
  expect(await statusOf("lea@example.test")).toBe("waitlisted");
});

test("an invited student is admitted from the waitlist, is emailed, and signs up", async () => {
  t = await createTestApp({ firstAdminEmail: ADMIN, signUp: "invite" });
  const admin = await signIn(t, ADMIN);
  expect(await statusOf("lea@example.test")).toBe("waitlisted");

  expect(await t.app.admitWaitlisted(admin, { email: "lea@example.test" })).toEqual({
    ok: true,
    admitted: 1,
    notEmailed: [],
  });

  expect(t.emails.at(-1)).toMatchObject({ to: "lea@example.test", subject: "Ta place est ouverte" });
  expect(await statusOf("lea@example.test")).toBe("needs-profile");
});

test("once an admin opens sign-up, new accounts no longer wait; those waiting still do", async () => {
  t = await createTestApp({ firstAdminEmail: ADMIN, signUp: "invite" });
  const admin = await signIn(t, ADMIN);
  expect(await statusOf("avant@example.test")).toBe("waitlisted");

  expect(await t.app.setSignUpMode(admin, "open")).toEqual({ ok: true });

  expect(await t.app.signUpMode(admin)).toEqual({ ok: true, mode: "open" });
  expect(await statusOf("apres@example.test")).toBe("needs-profile");
  expect(await statusOf("avant@example.test")).toBe("waitlisted");

  expect(await t.app.setSignUpMode(admin, "invite")).toEqual({ ok: true });
  expect(await statusOf("encore@example.test")).toBe("waitlisted");
  // An account that existed is never put on the list.
  expect(await statusOf("apres@example.test")).toBe("needs-profile");
});

test.each([["closed"], [""], [null], [1]])("the mode %j is refused", async (mode) => {
  t = await createTestApp({ firstAdminEmail: ADMIN, signUp: "invite" });
  const admin = await signIn(t, ADMIN);

  expect(await t.app.setSignUpMode(admin, mode)).toEqual({
    ok: false,
    reason: "invalid-sign-up-mode",
  });
  expect(await t.app.signUpMode(admin)).toEqual({ ok: true, mode: "invite" });
});

test("only an admin reads or changes the mode", async () => {
  t = await createTestApp({ firstAdminEmail: ADMIN });
  const student = await signIn(t, "lea@example.test");

  for (const session of [undefined, student]) {
    const reason = session === undefined ? "not-signed-in" : "forbidden";
    expect(await t.app.signUpMode(session)).toEqual({ ok: false, reason });
    expect(await t.app.setSignUpMode(session, "open")).toEqual({ ok: false, reason });
  }
});

test("while sign-up is by invitation, search engines are asked to keep out", async () => {
  t = await createTestApp({ firstAdminEmail: ADMIN, signUp: "invite" });

  // Anyone may ask, signed in or not: the layout asks on every page.
  expect(await t.app.searchIndexing()).toEqual({ indexable: false });
});

test("once an admin opens sign-up, search engines may index the site, until it closes again", async () => {
  t = await createTestApp({ firstAdminEmail: ADMIN, signUp: "invite" });
  const admin = await signIn(t, ADMIN);

  await t.app.setSignUpMode(admin, "open");
  expect(await t.app.searchIndexing()).toEqual({ indexable: true });

  await t.app.setSignUpMode(admin, "invite");
  expect(await t.app.searchIndexing()).toEqual({ indexable: false });
});
