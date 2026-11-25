import { afterEach, describe, expect, test } from "vitest";
import type { ProfileInput } from "../src/server/app.ts";
import { createTestApp, days, minutes, signIn, tokenIn, type TestApp } from "./harness.ts";
import { ADMIN, REVIEWER, tutorKit } from "./tutor-kit.ts";

// The retention job, driven by the fake clock. It starts on 18 January 2027
// at 09:00 in Paris; 2027 has 365 days.

let t: TestApp;

afterEach(async () => {
  await t.close();
});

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

const LEA = "lea@example.test";

/** A student who signs up now. */
async function newStudent(email = LEA, changes: Partial<ProfileInput> = {}) {
  const session = await signIn(t, email);
  const result = await t.app.completeProfile(session, profile(changes));
  if (!result.ok) throw new Error(`Profile refused: ${result.reason}`);
  return session;
}

/** Runs the job, which must not be held off by another run. */
async function run() {
  const report = await t.jobs.runRetention();
  if (!report.ran) throw new Error("The job did not run");
  return report;
}

const warnings = () => t.emails.filter((message) => message.subject.includes("sera supprimé"));

/** The account behind the address now, as a fresh sign-in finds it. */
async function accountOf(email: string) {
  return (await t.app.currentAccount(await signIn(t, email)))!;
}

describe("accounts idle for 12 months", () => {
  test("a warning goes out 30 days before the 12-month mark, once", async () => {
    t = await createTestApp();
    await newStudent();

    // Day 335, one minute short.
    t.advance(days(335) - minutes(1));
    expect(await run()).toMatchObject({ warned: 0, deleted: 0 });
    expect(warnings()).toEqual([]);

    t.advance(minutes(1));
    expect(await run()).toMatchObject({ warned: 1, warningsFailed: 0, deleted: 0 });
    expect(warnings()).toHaveLength(1);
    const [warning] = warnings();
    expect(warning!.to).toBe(LEA);
    // Twelve months after the last sign-in: 18 January 2028.
    expect(warning!.text).toContain("18 janvier 2028");
    expect(warning!.text).toContain("https://app.test/sign-in");
    expect(warning!.text).toMatch(/\bton compte\b/);
    expect(warning!.subject).toBe("Ton compte École Online sera supprimé dans 30 jours");
    expect(warning!.text).toContain("Tu ne t'es pas connecté à École Online");

    t.advance(days(1));
    expect(await run()).toMatchObject({ warned: 0, deleted: 0 });
    expect(warnings()).toHaveLength(1);
  });

  test("at 12 months the account is deleted if it stayed idle, and the address signs up as a new account", async () => {
    t = await createTestApp();
    const old = (await t.app.currentAccount(await newStudent()))!;
    t.advance(days(335));
    await run();

    // Day 365, one minute short.
    t.advance(days(30) - minutes(1));
    expect(await run()).toMatchObject({ warned: 0, deleted: 0 });
    t.advance(minutes(1));
    expect(await run()).toMatchObject({ warned: 0, deleted: 1 });
    expect(await run()).toMatchObject({ warned: 0, deleted: 0 });

    const account = await accountOf(LEA);
    expect(account).toMatchObject({ status: "needs-profile", profile: null });
    expect(account.id).not.toBe(old.id);
    expect(warnings()).toHaveLength(1);
  });

  test("signing in after the warning cancels the deletion; a later idle year gets a new warning", async () => {
    t = await createTestApp();
    const old = (await t.app.currentAccount(await newStudent()))!;
    t.advance(days(335));
    expect(await run()).toMatchObject({ warned: 1 });

    // Day 340: the student comes back.
    t.advance(days(5));
    expect(await accountOf(LEA)).toMatchObject({ id: old.id, status: "active" });

    // Day 365 and long after: nothing is deleted, and no warning is due.
    t.advance(days(25));
    expect(await run()).toMatchObject({ warned: 0, deleted: 0 });
    t.advance(days(100));
    expect(await run()).toMatchObject({ warned: 0, deleted: 0 });

    // 335 days after the day-340 sign-in: day 675.
    t.advance(days(210) - minutes(1));
    expect(await run()).toMatchObject({ warned: 0, deleted: 0 });
    t.advance(minutes(1));
    expect(await run()).toMatchObject({ warned: 1, deleted: 0 });
    expect(warnings()).toHaveLength(2);
    t.advance(days(30));
    expect(await run()).toMatchObject({ warned: 0, deleted: 1 });
  });

  test("an account is never deleted without a warning sent 30 days earlier, even when the job did not run for months", async () => {
    t = await createTestApp();
    const old = (await t.app.currentAccount(await newStudent()))!;

    // The first run comes on day 400: a warning, and no deletion.
    t.advance(days(400));
    expect(await run()).toMatchObject({ warned: 1, deleted: 0 });
    // The date given is 30 days from the warning: 23 March 2028.
    expect(warnings()[0]!.text).toContain("23 mars 2028");

    t.advance(days(30) - minutes(1));
    expect(await run()).toMatchObject({ warned: 0, deleted: 0 });
    t.advance(minutes(1));
    expect(await run()).toMatchObject({ warned: 0, deleted: 1 });
    expect((await accountOf(LEA)).id).not.toBe(old.id);
  });

  test("a warning that could not be sent is not recorded as sent", async () => {
    t = await createTestApp();
    const old = (await t.app.currentAccount(await newStudent()))!;
    t.failEmailTo(LEA);

    t.advance(days(335));
    expect(await run()).toMatchObject({ warned: 0, warningsFailed: 1 });
    // Day 365: no warning was sent, so nothing is deleted.
    t.advance(days(30));
    expect(await run()).toMatchObject({ warned: 0, warningsFailed: 1, deleted: 0 });

    // The mailbox works again: the warning goes out, and 30 days start.
    t.deliverEmailTo(LEA);
    expect(await run()).toMatchObject({ warned: 1, warningsFailed: 0, deleted: 0 });
    t.advance(days(30) - minutes(1));
    expect(await run()).toMatchObject({ deleted: 0 });
    expect(await accountOf(LEA)).toMatchObject({ id: old.id, status: "active" });
  });

  test("using a session counts as activity, like signing in", async () => {
    t = await createTestApp();
    const session = await newStudent();

    // Day 20: the session, still valid, is used.
    t.advance(days(20));
    expect((await t.app.currentAccount(session))?.status).toBe("active");

    // Day 335 passes without a warning: it is due on day 355.
    t.advance(days(315));
    expect(await run()).toMatchObject({ warned: 0 });
    t.advance(days(20) - minutes(1));
    expect(await run()).toMatchObject({ warned: 0 });
    t.advance(minutes(1));
    expect(await run()).toMatchObject({ warned: 1 });
  });

  test("reviewers and admins are neither warned nor deleted", async () => {
    t = await createTestApp({ firstAdminEmail: ADMIN });
    const admin = await signIn(t, ADMIN);
    await signIn(t, REVIEWER);
    await t.app.setRole(admin, REVIEWER, "reviewer");

    t.advance(days(800));
    expect(await run()).toMatchObject({ warned: 0, deleted: 0, stuckDeleted: 0 });
    t.advance(days(60));
    expect(await run()).toMatchObject({ warned: 0, deleted: 0, stuckDeleted: 0 });

    expect((await accountOf(ADMIN)).role).toBe("admin");
    expect((await accountOf(REVIEWER)).role).toBe("reviewer");
    expect(warnings()).toEqual([]);
  });

  test("two runs at once send one warning and delete once", async () => {
    t = await createTestApp();
    await newStudent();
    t.advance(days(335));

    const first = await Promise.all([t.jobs.runRetention(), t.jobs.runRetention()]);

    expect(warnings()).toHaveLength(1);
    const warned = first.map((report) => (report.ran ? report.warned : 0));
    expect(warned.reduce((sum, count) => sum + count, 0)).toBe(1);

    t.advance(days(30));
    const second = await Promise.all([t.jobs.runRetention(), t.jobs.runRetention()]);
    const deleted = second.map((report) => (report.ran ? report.deleted : 0));
    expect(deleted.reduce((sum, count) => sum + count, 0)).toBe(1);
  });
});

describe("accounts that never finished signing up", () => {
  test("an account with no profile, left for 30 days, is deleted, without a warning", async () => {
    t = await createTestApp();
    const old = await accountOf("nouveau@example.test");

    t.advance(days(30) - minutes(1));
    expect(await run()).toMatchObject({ stuckDeleted: 0 });

    t.advance(minutes(1));
    expect(await run()).toMatchObject({ stuckDeleted: 1, deleted: 0, warned: 0 });
    expect(await run()).toMatchObject({ stuckDeleted: 0 });
    expect((await accountOf("nouveau@example.test")).id).not.toBe(old.id);
    expect(warnings()).toEqual([]);
  });

  test("signing in to finish the sign-up restarts the 30 days", async () => {
    t = await createTestApp();
    const old = await accountOf("nouveau@example.test");

    // Day 31: the job has not run yet, and the student comes back.
    t.advance(days(31));
    expect((await accountOf("nouveau@example.test")).id).toBe(old.id);
    expect(await run()).toMatchObject({ stuckDeleted: 0 });

    // Thirty days after that sign-in, still without a profile.
    t.advance(days(30) - minutes(1));
    expect(await run()).toMatchObject({ stuckDeleted: 0 });
    t.advance(minutes(1));
    expect(await run()).toMatchObject({ stuckDeleted: 1 });
    expect((await accountOf("nouveau@example.test")).id).not.toBe(old.id);
  });

  test("the parent is told that the link and the account lapse after 30 days", async () => {
    t = await createTestApp();
    const tom = await newStudent("tom@example.test", {
      birthYear: 2012,
      birthMonth: 6,
      parentEmail: "faux@example.test",
    });
    expect(t.emails.at(-1)!.text).toContain("30 jours");

    await t.app.changeParentEmail(tom, "parent@example.test");
    expect(t.emails.at(-1)).toMatchObject({ to: "parent@example.test" });
    expect(t.emails.at(-1)!.text).toContain("30 jours");
  });

  test("an account whose profile is given in time is kept", async () => {
    t = await createTestApp();
    const session = await signIn(t, LEA);
    t.advance(days(29));
    await t.app.completeProfile(session, profile());

    t.advance(days(40));
    expect(await run()).toMatchObject({ stuckDeleted: 0, deleted: 0 });
    expect(await accountOf(LEA)).toMatchObject({ status: "active" });
  });

  test("an under-15 account with no parental confirmation after 30 days is deleted", async () => {
    t = await createTestApp();
    await newStudent("tom@example.test", {
      birthYear: 2012,
      birthMonth: 6,
      parentEmail: "parent@example.test",
    });
    const toParent = t.emails.at(-1)!;

    t.advance(days(30) - minutes(1));
    expect(await run()).toMatchObject({ stuckDeleted: 0 });
    t.advance(minutes(1));
    expect(await run()).toMatchObject({ stuckDeleted: 1 });

    // The parent's link leads nowhere, and the address starts afresh.
    expect(await t.app.confirmParentalConsent(tokenIn(toParent))).toEqual({
      ok: false,
      reason: "invalid",
    });
    expect(await accountOf("tom@example.test")).toMatchObject({
      status: "needs-profile",
      profile: null,
    });
    expect(warnings()).toEqual([]);
  });

  test("once the parent has confirmed, the account is kept", async () => {
    t = await createTestApp();
    await newStudent("tom@example.test", {
      birthYear: 2012,
      birthMonth: 6,
      parentEmail: "parent@example.test",
    });
    t.advance(days(10));
    await t.app.confirmParentalConsent(tokenIn(t.emails.at(-1)!));

    t.advance(days(50));
    expect(await run()).toMatchObject({ stuckDeleted: 0, deleted: 0 });
    expect(await accountOf("tom@example.test")).toMatchObject({ status: "active" });
  });

  test("correcting the parent's address does not restart the 30 days, which count from the profile", async () => {
    t = await createTestApp();
    const tom = await newStudent("tom@example.test", {
      birthYear: 2012,
      birthMonth: 6,
      parentEmail: "faux@example.test",
    });
    t.advance(days(20));
    expect(await t.app.changeParentEmail(tom, "parent@example.test")).toEqual({ ok: true });

    // Day 30 since the profile; the new link was sent on day 20.
    t.advance(days(10) - minutes(1));
    expect(await run()).toMatchObject({ stuckDeleted: 0 });
    t.advance(minutes(1));
    expect(await run()).toMatchObject({ stuckDeleted: 1 });
  });

  test("once an unconfirmed student turns 15 the account opens, and the parent's address goes", async () => {
    t = await createTestApp();
    // Born in January 2012: 15 this month, and so alone from 1 February.
    const tom = await newStudent("tom@example.test", {
      birthYear: 2012,
      birthMonth: 1,
      parentEmail: "parent@example.test",
    });
    const toParent = t.emails.at(-1)!;

    // 31 January, 08:00 UTC.
    t.advance(days(13));
    expect(await run()).toMatchObject({ parentAddressesCleared: 0, stuckDeleted: 0 });
    const before = await t.app.exportMyData(tom);
    expect(before.ok && before.data.parent).toMatchObject({ email: "parent@example.test" });

    // 1 February.
    t.advance(days(1));
    expect(await run()).toMatchObject({ parentAddressesCleared: 1, stuckDeleted: 0 });
    expect(await run()).toMatchObject({ parentAddressesCleared: 0 });

    const after = await t.app.exportMyData(tom);
    expect(after.ok && after.data.parent).toBeNull();
    expect(await t.app.currentAccount(tom)).toMatchObject({ status: "active" });
    expect(await t.app.confirmParentalConsent(tokenIn(toParent))).toEqual({
      ok: false,
      reason: "invalid",
    });
    // Kept past the 30 days of an unfinished sign-up.
    t.advance(days(30));
    expect(await run()).toMatchObject({ stuckDeleted: 0 });
  });

  test("an account on the waitlist is kept while it waits, and has 30 days once admitted", async () => {
    const k = await tutorKit();
    t = k.t;
    // The month's spend reaches 80% of a one-cent ceiling.
    await t.app.setUsageSettings(k.admin, { monthlyCeilingEuros: 0.01 });
    t.tutorModel.script("explanation", {
      text: "NOTION: AN.1.C1\nUne réponse.",
      usage: { outputTokens: 16_000 },
    });
    await k.reply(k.student, { message: "Que veut dire qu’une suite converge ?" });
    const waiting = await accountOf("attente@example.test");
    expect(waiting.status).toBe("waitlisted");

    t.advance(days(45));
    expect(await run()).toMatchObject({ stuckDeleted: 0 });
    expect(await accountOf("attente@example.test")).toMatchObject({
      id: waiting.id,
      status: "waitlisted",
    });

    const admin = await signIn(t, ADMIN);
    expect(await t.app.admitWaitlisted(admin, { email: "attente@example.test" })).toMatchObject({
      ok: true,
      admitted: 1,
    });
    t.advance(days(30) - minutes(1));
    expect(await run()).toMatchObject({ stuckDeleted: 0 });
    t.advance(minutes(1));
    expect(await run()).toMatchObject({ stuckDeleted: 1 });
  });
});

describe("sign-in links and sessions that have expired", () => {
  test("a link is removed a day after it expired, used or not, and a session once it has expired", async () => {
    t = await createTestApp();
    // One link used to sign in, one never followed: both expire in 15 minutes.
    await newStudent();
    await t.app.requestSignInLink("jamais@example.test");
    const unused = t.emails.at(-1)!;

    t.advance(days(1) + minutes(14));
    expect(await run()).toMatchObject({ linksRemoved: 0, sessionsRemoved: 0 });
    t.advance(minutes(1));
    expect(await run()).toMatchObject({ linksRemoved: 2, sessionsRemoved: 0 });
    expect(await run()).toMatchObject({ linksRemoved: 0 });
    // Gone, not merely expired.
    expect(await t.app.signInWithLink(tokenIn(unused))).toEqual({ ok: false, reason: "invalid" });

    // The session of the sign-in lasts 30 days.
    t.advance(days(29) - minutes(16));
    expect(await run()).toMatchObject({ sessionsRemoved: 0 });
    t.advance(minutes(1));
    expect(await run()).toMatchObject({ sessionsRemoved: 1, failed: 0 });
    expect(await run()).toMatchObject({ sessionsRemoved: 0 });
  });
});

describe("tutor conversations after 90 days", () => {
  const question = { message: "Que veut dire qu’une suite converge ?" };

  test("a reply to a conversation purged at that instant gives a result, not an exception", async () => {
    const k = await tutorKit();
    t = k.t;
    const first = await k.reply(k.student, question);
    t.advance(days(90));
    const student = await signIn(t, LEA);

    // The model is answering when the job removes the old messages and the
    // conversation they leave empty.
    const release = t.tutorModel.hold("explanation");
    const asked = await t.app.askTutor(student, {
      message: "Et une suite qui diverge ?",
      conversationId: first.conversationId,
    });
    if (!asked.ok) throw new Error(asked.reason);
    while (!t.tutorModel.calls.some((call) => call.purpose === "explanation" &&
      call.messages.at(-1)!.content.includes("diverge"))) {
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    expect(await run()).toMatchObject({ messagesRemoved: 2, conversationsRemoved: 1 });
    release();

    expect(await asked.done).toEqual({ ok: false, reason: "tutor-unavailable" });
    // The message was not counted against the day.
    expect(await t.app.tutorAllowance(student)).toMatchObject({ remaining: 30 });
  });

  test("the messages are removed 90 days after they were written, and the empty conversation with them", async () => {
    const k = await tutorKit();
    t = k.t;
    const exchange = await k.reply(k.student, question);

    t.advance(days(90) - minutes(1));
    expect(await run()).toMatchObject({ messagesRemoved: 0, conversationsRemoved: 0 });
    let student = await signIn(t, LEA);
    const kept = await t.app.tutorConversation(student, { id: exchange.conversationId });
    if (!kept.ok) throw new Error(kept.reason);
    expect(kept.conversation.messages).toHaveLength(2);

    t.advance(minutes(1));
    expect(await run()).toMatchObject({ messagesRemoved: 2, conversationsRemoved: 1 });
    student = await signIn(t, LEA);
    expect(await t.app.tutorConversation(student, { id: exchange.conversationId })).toEqual({
      ok: false,
      reason: "not-found",
    });
    const exported = await t.app.exportMyData(student);
    if (!exported.ok) throw new Error(exported.reason);
    expect(exported.data.tutorConversations).toEqual([]);
    // A second run finds nothing more to remove.
    expect(await run()).toMatchObject({
      messagesRemoved: 0,
      conversationsRemoved: 0,
      outputsRemoved: 0,
    });
  });

  test("a conversation that goes on loses its old messages and keeps the recent ones", async () => {
    const k = await tutorKit();
    t = k.t;
    const first = await k.reply(k.student, question);

    // Day 50: the student continues the same conversation.
    t.advance(days(50));
    let student = await signIn(t, LEA);
    const second = await k.reply(student, {
      message: "Et une suite qui diverge ?",
      conversationId: first.conversationId,
    });
    expect(second.conversationId).toBe(first.conversationId);

    // Day 90: the first exchange goes, the second stays.
    t.advance(days(40));
    expect(await run()).toMatchObject({ messagesRemoved: 2, conversationsRemoved: 0 });
    student = await signIn(t, LEA);
    const kept = await t.app.tutorConversation(student, { id: first.conversationId });
    if (!kept.ok) throw new Error(kept.reason);
    expect(kept.conversation.messages.map((message) => message.id)).toEqual([
      expect.any(String),
      second.reply.id,
    ]);
    expect(kept.conversation.messages[0]).toMatchObject({
      role: "student",
      content: "Et une suite qui diverge ?",
    });

    // Day 140: 90 days after the second exchange.
    t.advance(days(50));
    expect(await run()).toMatchObject({ messagesRemoved: 2, conversationsRemoved: 1 });
  });

  test("the reports, the distress flags, and the model's outputs go with the messages; the cost stays", async () => {
    const k = await tutorKit();
    t = k.t;
    const exchange = await k.reply(k.student, question);
    await t.app.flagTutorReply(k.student, exchange.reply.id, {
      kind: "harmful",
      reason: "Réponse blessante.",
    });
    await k.reply(k.student, { message: "Je n’en peux plus, j’ai envie de mourir." });
    const before = await t.app.modelCalls(k.admin);
    const queued = await t.app.tutorFlagQueue(k.reviewer);
    const flagged = await t.app.distressEvents(k.reviewer);
    if (!before.ok || !queued.ok || !flagged.ok) throw new Error("refused");
    expect(queued.flags).toHaveLength(1);
    expect(flagged.events).toHaveLength(1);
    expect(before.calls.some((call) => call.output !== null)).toBe(true);

    t.advance(days(90));
    const report = await run();

    expect(report).toMatchObject({ messagesRemoved: 4, conversationsRemoved: 2 });
    expect(report.outputsRemoved).toBe(before.calls.filter((call) => call.output !== null).length);
    const admin = await signIn(t, ADMIN);
    const reviewer = await signIn(t, REVIEWER);
    expect(await t.app.tutorFlagQueue(reviewer)).toEqual({ ok: true, flags: [] });
    expect(await t.app.distressEvents(reviewer)).toEqual({ ok: true, events: [] });
    const after = await t.app.modelCalls(admin);
    if (!after.ok) throw new Error(after.reason);
    expect(after.calls).toHaveLength(before.calls.length);
    expect(after.calls.every((call) => call.output === null)).toBe(true);
    expect(after.calls.map((call) => call.costMicroEur)).toEqual(
      before.calls.map((call) => call.costMicroEur),
    );
    // The account itself is untouched: it is only 90 days idle.
    expect(report).toMatchObject({ warned: 0, deleted: 0 });
  });
});
