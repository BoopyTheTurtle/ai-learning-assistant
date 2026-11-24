import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { createTestApp, signIn, type TestApp } from "./harness.ts";
import { profile } from "./tutor-kit.ts";

const ADMIN = "admin@example.test";

let t: TestApp;
let lea: string;

beforeEach(async () => {
  t = await createTestApp({ firstAdminEmail: ADMIN });
  lea = await signIn(t, "lea@example.test");
  const created = await t.app.completeProfile(lea, profile());
  if (!created.ok) throw new Error(`Profile refused: ${created.reason}`);
});
afterEach(async () => {
  await t.close();
});

describe("the dyslexia-friendly display", () => {
  test("is off until the student turns it on, and follows them to another device", async () => {
    expect(await t.app.displayPreference(lea)).toEqual({ dyslexiaFriendly: false });

    expect(await t.app.setDisplayPreference(lea, { dyslexiaFriendly: true })).toEqual({
      ok: true,
    });

    expect(await t.app.displayPreference(lea)).toEqual({ dyslexiaFriendly: true });
    // Another device: another session of the same account.
    const phone = await signIn(t, "lea@example.test");
    expect(await t.app.displayPreference(phone)).toEqual({ dyslexiaFriendly: true });

    expect(await t.app.setDisplayPreference(phone, { dyslexiaFriendly: false })).toEqual({
      ok: true,
    });
    expect(await t.app.displayPreference(lea)).toEqual({ dyslexiaFriendly: false });
  });

  test("is each account's own", async () => {
    const sam = await signIn(t, "sam@example.test");
    await t.app.completeProfile(sam, profile({ displayName: "Sam" }));

    await t.app.setDisplayPreference(lea, { dyslexiaFriendly: true });

    expect(await t.app.displayPreference(sam)).toEqual({ dyslexiaFriendly: false });
  });

  test("a visitor who is not signed in gets the default display", async () => {
    await t.app.setDisplayPreference(lea, { dyslexiaFriendly: true });

    expect(await t.app.displayPreference(undefined)).toEqual({ dyslexiaFriendly: false });
    expect(await t.app.displayPreference("not-a-session")).toEqual({
      dyslexiaFriendly: false,
    });
    await t.app.signOut(lea);
    expect(await t.app.displayPreference(lea)).toEqual({ dyslexiaFriendly: false });
  });

  test.each([
    ["nothing", undefined],
    ["null", null],
    ["a text", "true"],
    ["an empty object", {}],
    ["a text for the value", { dyslexiaFriendly: "true" }],
    ["a number for the value", { dyslexiaFriendly: 1 }],
    ["a list", [true]],
  ])("anything but true or false is refused, and changes nothing: %s", async (_name, input) => {
    await t.app.setDisplayPreference(lea, { dyslexiaFriendly: true });

    expect(await t.app.setDisplayPreference(lea, input)).toEqual({
      ok: false,
      reason: "invalid-preference",
    });

    expect(await t.app.displayPreference(lea)).toEqual({ dyslexiaFriendly: true });
  });

  test("only a signed-in, active account sets it", async () => {
    expect(await t.app.setDisplayPreference(undefined, { dyslexiaFriendly: true })).toEqual({
      ok: false,
      reason: "not-signed-in",
    });
    expect(
      await t.app.setDisplayPreference("not-a-session", { dyslexiaFriendly: true }),
    ).toEqual({ ok: false, reason: "not-signed-in" });
    // Signed in, without a profile yet.
    const newcomer = await signIn(t, "nouveau@example.test");
    expect(await t.app.setDisplayPreference(newcomer, { dyslexiaFriendly: true })).toEqual({
      ok: false,
      reason: "not-active",
    });
    // Under 15, waiting for a parent: nothing is recorded before the consent.
    const young = await signIn(t, "jeune@example.test");
    await t.app.completeProfile(
      young,
      profile({ birthYear: 2013, parentEmail: "parent@example.test" }),
    );
    expect(await t.app.setDisplayPreference(young, { dyslexiaFriendly: true })).toEqual({
      ok: false,
      reason: "not-active",
    });
    expect(await t.app.displayPreference(young)).toEqual({ dyslexiaFriendly: false });
  });

  test("a reviewer or an admin may use it too", async () => {
    const admin = await signIn(t, ADMIN);

    expect(await t.app.setDisplayPreference(admin, { dyslexiaFriendly: true })).toEqual({
      ok: true,
    });

    expect(await t.app.displayPreference(admin)).toEqual({ dyslexiaFriendly: true });
  });

  test("the export of my data holds it", async () => {
    const before = await t.app.exportMyData(lea);
    if (!before.ok) throw new Error(before.reason);
    expect(before.data.display).toEqual({ dyslexiaFriendly: false });

    await t.app.setDisplayPreference(lea, { dyslexiaFriendly: true });

    const after = await t.app.exportMyData(lea);
    if (!after.ok) throw new Error(after.reason);
    expect(after.data.display).toEqual({ dyslexiaFriendly: true });
  });
});
