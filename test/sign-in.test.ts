import { afterEach, beforeEach, expect, test } from "vitest";
import { createTestApp, days, minutes, tokenIn, type TestApp } from "./harness.ts";

let t: TestApp;
beforeEach(async () => {
  t = await createTestApp();
});
afterEach(async () => {
  await t.close();
});

test("requesting a sign-in link sends one email to that address", async () => {
  await t.app.requestSignInLink("lea@example.test");

  expect(t.emails).toHaveLength(1);
  expect(t.emails[0]!.to).toBe("lea@example.test");
  expect(t.emails[0]!.text).toContain("https://app.test/sign-in/verify?token=");
});

async function signIn(email: string): Promise<string> {
  await t.app.requestSignInLink(email);
  const result = await t.app.signInWithLink(tokenIn(t.emails.at(-1)!));
  if (!result.ok) throw new Error(`Sign-in failed: ${result.reason}`);
  return result.sessionToken;
}

test("a valid link signs the student in and creates the account on first use", async () => {
  const session = await signIn("lea@example.test");

  const account = await t.app.currentAccount(session);
  expect(account?.email).toBe("lea@example.test");
});

test("a link works once; a second use is refused", async () => {
  await t.app.requestSignInLink("lea@example.test");
  const token = tokenIn(t.emails[0]!);

  expect((await t.app.signInWithLink(token)).ok).toBe(true);
  expect(await t.app.signInWithLink(token)).toEqual({
    ok: false,
    reason: "used",
  });
});

test("a link expires after 15 minutes", async () => {
  await t.app.requestSignInLink("lea@example.test");
  t.advance(minutes(16));

  expect(await t.app.signInWithLink(tokenIn(t.emails[0]!))).toEqual({
    ok: false,
    reason: "expired",
  });
});

test("a link that was never issued is refused", async () => {
  expect(await t.app.signInWithLink("not-a-real-token")).toEqual({
    ok: false,
    reason: "invalid",
  });
});

test("signing out ends the session", async () => {
  const session = await signIn("lea@example.test");

  await t.app.signOut(session);

  expect(await t.app.currentAccount(session)).toBeNull();
});

test("a session ends after 30 days", async () => {
  const session = await signIn("lea@example.test");
  t.advance(days(31));

  expect(await t.app.currentAccount(session)).toBeNull();
});

test("signing in again reaches the same account, whatever the case of the address", async () => {
  const first = await t.app.currentAccount(await signIn("lea@example.test"));
  const second = await t.app.currentAccount(await signIn(" Lea@Example.test "));

  expect(second?.id).toBe(first?.id);
});

test("a malformed address is refused and nothing is sent", async () => {
  await expect(t.app.requestSignInLink("not-an-email")).resolves.toEqual({
    ok: false,
    reason: "invalid-email",
  });
  expect(t.emails).toHaveLength(0);
});

test("no session token means no account", async () => {
  expect(await t.app.currentAccount(undefined)).toBeNull();
  expect(await t.app.currentAccount("made-up")).toBeNull();
});
