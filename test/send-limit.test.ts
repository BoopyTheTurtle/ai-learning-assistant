import { afterEach, beforeEach, describe, expect, test } from "vitest";
import type { ProfileInput } from "../src/server/app.ts";
import { createTestApp, days, minutes, signIn, tokenIn, type TestApp } from "./harness.ts";

// The limits on the emails the app sends. The fake clock starts on 18
// January 2027 at 08:00 UTC: a 15-minute, an hourly, and a daily window all
// begin at that instant or before it, and the day ends at 00:00 UTC.

let t: TestApp;
beforeEach(async () => {
  t = await createTestApp();
});
afterEach(async () => {
  await t.close();
});

const LEA = "lea@example.test";
const sentTo = (address: string) => t.emails.filter((message) => message.to === address).length;

describe("sign-in links", () => {
  test("three links per address in 15 minutes: the fourth looks the same and sends nothing", async () => {
    for (let i = 0; i < 3; i += 1) {
      expect(await t.app.requestSignInLink(LEA)).toEqual({ ok: true });
    }
    const third = t.emails.at(-1)!;

    expect(await t.app.requestSignInLink(LEA)).toEqual({ ok: true });
    expect(sentTo(LEA)).toBe(3);
    // The links already sent still work.
    expect((await t.app.signInWithLink(tokenIn(third))).ok).toBe(true);

    t.advance(minutes(15) - 1);
    expect(await t.app.requestSignInLink(LEA)).toEqual({ ok: true });
    expect(sentTo(LEA)).toBe(3);

    t.advance(1);
    expect(await t.app.requestSignInLink(LEA)).toEqual({ ok: true });
    expect(sentTo(LEA)).toBe(4);
  });

  test("the limit is per address: another address is not held back", async () => {
    for (let i = 0; i < 4; i += 1) await t.app.requestSignInLink(LEA);

    await t.app.requestSignInLink("tom@example.test");

    expect(sentTo(LEA)).toBe(3);
    expect(sentTo("tom@example.test")).toBe(1);
  });

  test("ten links per address in a day, the day ending at midnight UTC", async () => {
    // Three in each of the windows from 08:00, 08:15, and 08:30, one from 08:45.
    for (let window = 0; window < 3; window += 1) {
      for (let i = 0; i < 3; i += 1) await t.app.requestSignInLink(LEA);
      t.advance(minutes(15));
    }
    await t.app.requestSignInLink(LEA);
    expect(sentTo(LEA)).toBe(10);

    expect(await t.app.requestSignInLink(LEA)).toEqual({ ok: true });
    t.advance(minutes(15));
    expect(await t.app.requestSignInLink(LEA)).toEqual({ ok: true });
    expect(sentTo(LEA)).toBe(10);

    // Now 09:00 UTC: midnight is 15 hours away.
    t.advance(minutes(15 * 60) - 1);
    await t.app.requestSignInLink(LEA);
    expect(sentTo(LEA)).toBe(10);
    t.advance(1);
    await t.app.requestSignInLink(LEA);
    expect(sentTo(LEA)).toBe(11);
  });

  test("past 300 links in an hour, for any addresses, a request is refused", async () => {
    for (let i = 0; i < 300; i += 1) {
      expect(await t.app.requestSignInLink(`eleve-${i}@example.test`)).toEqual({ ok: true });
    }

    expect(await t.app.requestSignInLink(LEA)).toEqual({
      ok: false,
      reason: "too-many-requests",
    });
    expect(sentTo(LEA)).toBe(0);

    t.advance(minutes(60) - 1);
    expect(await t.app.requestSignInLink(LEA)).toMatchObject({ ok: false });
    t.advance(1);
    expect(await t.app.requestSignInLink(LEA)).toEqual({ ok: true });
    expect(sentTo(LEA)).toBe(1);
  });
});

// Born in June 2012: 14 on the fake clock's date.
const under15 = (parentEmail: string): ProfileInput => ({
  displayName: "Tom",
  birthYear: 2012,
  birthMonth: 6,
  sessionYear: 2027,
  specialities: ["maths", "physique-chimie"],
  options: [],
  consent: true,
  parentEmail,
});

/** Midnight UTC after the fake clock's start: 16 hours on. */
const toNextDay = () => t.advance(minutes(16 * 60));

describe("emails to a parent", () => {
  test("three a day per account", async () => {
    const tom = await signIn(t, "tom@example.test");
    expect(await t.app.completeProfile(tom, under15("p1@example.test"))).toMatchObject({ ok: true });
    expect(await t.app.changeParentEmail(tom, "p2@example.test")).toEqual({ ok: true });
    expect(await t.app.changeParentEmail(tom, "p3@example.test")).toEqual({ ok: true });

    expect(await t.app.changeParentEmail(tom, "p4@example.test")).toEqual({
      ok: false,
      reason: "too-many-requests",
    });
    expect(sentTo("p4@example.test")).toBe(0);

    toNextDay();
    expect(await t.app.changeParentEmail(tom, "p4@example.test")).toEqual({ ok: true });
    expect(sentTo("p4@example.test")).toBe(1);
  });

  test("five in all while the parent has not answered", async () => {
    const tom = await signIn(t, "tom@example.test");
    await t.app.completeProfile(tom, under15("p1@example.test"));
    await t.app.changeParentEmail(tom, "p2@example.test");
    await t.app.changeParentEmail(tom, "p3@example.test");
    toNextDay();
    expect(await t.app.changeParentEmail(tom, "p4@example.test")).toEqual({ ok: true });
    expect(await t.app.changeParentEmail(tom, "p5@example.test")).toEqual({ ok: true });

    expect(await t.app.changeParentEmail(tom, "p6@example.test")).toEqual({
      ok: false,
      reason: "too-many-requests",
    });
    toNextDay();
    expect(await t.app.changeParentEmail(tom, "p6@example.test")).toEqual({
      ok: false,
      reason: "too-many-requests",
    });
    expect(sentTo("p6@example.test")).toBe(0);
  });

  test("three a day to one parent address, across accounts, its +tag aside", async () => {
    for (const student of ["a", "b", "c"]) {
      const session = await signIn(t, `${student}@example.test`);
      expect(await t.app.completeProfile(session, under15("parent@example.test"))).toEqual({
        ok: true,
        status: "awaiting-parent",
      });
    }

    const fourth = await signIn(t, "d@example.test");
    expect(await t.app.completeProfile(fourth, under15("parent+d@example.test"))).toEqual({
      ok: false,
      reason: "too-many-requests",
    });
    // Nothing of the profile was written.
    expect((await t.app.currentAccount(fourth))?.status).toBe("needs-profile");
    expect(sentTo("parent+d@example.test")).toBe(0);
  });

  test("past 100 a day for all accounts, another is refused", async () => {
    // 33 accounts send three each, to addresses of their own: 99 emails.
    for (let i = 0; i < 33; i += 1) {
      const session = await signIn(t, `eleve-${i}@example.test`);
      await t.app.completeProfile(session, under15(`p${i}-a@example.test`));
      await t.app.changeParentEmail(session, `p${i}-b@example.test`);
      await t.app.changeParentEmail(session, `p${i}-c@example.test`);
    }
    expect(t.emails.filter((message) => message.to.startsWith("p"))).toHaveLength(99);

    const last = await signIn(t, "dernier@example.test");
    expect(await t.app.completeProfile(last, under15("q-a@example.test"))).toMatchObject({
      ok: true,
    });
    expect(await t.app.changeParentEmail(last, "q-b@example.test")).toEqual({
      ok: false,
      reason: "too-many-requests",
    });
  });
});

describe("the retention job", () => {
  test("removes the counts of windows that began more than 2 days ago", async () => {
    // Three counts: the 15-minute and hourly windows from 08:00, the day from 00:00.
    await t.app.requestSignInLink(LEA);

    t.advance(days(2));
    expect(await t.jobs.runRetention()).toMatchObject({ sendLimitsRemoved: 1 });
    t.advance(1);
    expect(await t.jobs.runRetention()).toMatchObject({ sendLimitsRemoved: 2 });
    expect(await t.jobs.runRetention()).toMatchObject({ sendLimitsRemoved: 0 });
  });
});
