import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { signIn, tokenIn } from "./harness.ts";
import { drafts, tutorKit, type TutorKit } from "./tutor-kit.ts";

let k: TutorKit;

beforeEach(async () => {
  k = await tutorKit();
});
afterEach(async () => {
  await k.t.close();
});

const question = { message: "Que veut dire qu’une suite converge ?" };
const second = (n: number) => n * 1000;
const hours = (n: number) => n * 60 * 60_000;
const days = (n: number) => n * 24 * 60 * 60_000;

/** A reply whose call costs exactly this many millionths of a euro. */
function costing(microEur: number) {
  // On the fast tier an output token costs 0.50 millionths of a euro.
  k.t.tutorModel.script("explanation", {
    text: "NOTION: AN.1.C1\nUne réponse.",
    usage: { outputTokens: microEur * 2 },
  });
}

/** Spends exactly this much through one tutor message of the student. */
async function spend(microEur: number, session = k.student) {
  costing(microEur);
  await k.reply(session, question);
}

async function budget() {
  const read = await k.t.app.usageSettings(k.admin);
  if (!read.ok) throw new Error(read.reason);
  return read;
}

/** The status of an account that signs in for the first time now. */
async function statusOfNewAccount(email: string) {
  const session = await signIn(k.t, email);
  const account = await k.t.app.currentAccount(session);
  return { session, status: account!.status };
}

const setCeiling = async (euros: number | null) => {
  const set = await k.t.app.setUsageSettings(k.admin, { monthlyCeilingEuros: euros });
  expect(set).toEqual({ ok: true });
};

describe("the settings an admin tunes", () => {
  test("the defaults: 30 tutor messages a day, 3 long-answer feedbacks and 2 Grand oral simulations a week", async () => {
    const fresh = await tutorKit({ ceilingEuros: null });

    expect(await fresh.t.app.usageSettings(fresh.admin)).toEqual({
      ok: true,
      limits: {
        tutorMessagesPerDay: 30,
        essayFeedbackPerWeek: 3,
        grandOralPerWeek: 2,
        monthlyCeilingEuros: null,
      },
      spend: {
        month: "2027-01",
        spentMicroEur: 0,
        ceilingMicroEur: null,
        share: null,
        tutor: "off",
        waitlisting: false,
      },
    });
  });

  test("an admin changes the caps and the ceiling, each on its own, and reads them back", async () => {
    expect(
      await k.t.app.setUsageSettings(k.admin, { tutorMessagesPerDay: 12, grandOralPerWeek: 0 }),
    ).toEqual({ ok: true });
    expect(
      await k.t.app.setUsageSettings(k.admin, { essayFeedbackPerWeek: 5, monthlyCeilingEuros: 49.5 }),
    ).toEqual({ ok: true });

    const read = await budget();
    expect(read.limits).toEqual({
      tutorMessagesPerDay: 12,
      essayFeedbackPerWeek: 5,
      grandOralPerWeek: 0,
      monthlyCeilingEuros: 49.5,
    });
    expect(read.spend).toMatchObject({ ceilingMicroEur: 49_500_000, tutor: "on" });
  });

  test.each([
    ["a cap of 0 messages", { tutorMessagesPerDay: 0 }, "invalid-tutor-cap"],
    ["a cap of 201 messages", { tutorMessagesPerDay: 201 }, "invalid-tutor-cap"],
    ["a fractional cap", { tutorMessagesPerDay: 2.5 }, "invalid-tutor-cap"],
    ["a cap that is text", { tutorMessagesPerDay: "30" }, "invalid-tutor-cap"],
    ["a negative essay cap", { essayFeedbackPerWeek: -1 }, "invalid-essay-cap"],
    ["an essay cap of 51", { essayFeedbackPerWeek: 51 }, "invalid-essay-cap"],
    ["a fractional Grand oral cap", { grandOralPerWeek: 1.5 }, "invalid-grand-oral-cap"],
    ["a ceiling of zero", { monthlyCeilingEuros: 0 }, "invalid-ceiling"],
    ["a negative ceiling", { monthlyCeilingEuros: -5 }, "invalid-ceiling"],
    ["a ceiling with three decimals", { monthlyCeilingEuros: 10.005 }, "invalid-ceiling"],
    ["a ceiling above 100 000 euros", { monthlyCeilingEuros: 100_000.01 }, "invalid-ceiling"],
    ["a ceiling that is not a number", { monthlyCeilingEuros: Number.NaN }, "invalid-ceiling"],
    ["a ceiling that is text", { monthlyCeilingEuros: "50" }, "invalid-ceiling"],
    ["no change at all", {}, "nothing-to-change"],
    ["something that is not a change", null, "nothing-to-change"],
  ])("%s is refused and nothing changes", async (_name, change, reason) => {
    const before = await budget();

    expect(await k.t.app.setUsageSettings(k.admin, change as never)).toEqual({
      ok: false,
      reason,
    });

    expect((await budget()).limits).toEqual(before.limits);
  });

  test("a change with one bad field changes nothing", async () => {
    const before = await budget();

    expect(
      await k.t.app.setUsageSettings(k.admin, { tutorMessagesPerDay: 10, monthlyCeilingEuros: -1 }),
    ).toEqual({ ok: false, reason: "invalid-ceiling" });

    expect((await budget()).limits).toEqual(before.limits);
  });

  test("only an admin reads or changes the settings", async () => {
    for (const session of [undefined, k.student, k.reviewer]) {
      const reason = session === undefined ? "not-signed-in" : "forbidden";
      expect(await k.t.app.usageSettings(session)).toEqual({ ok: false, reason });
      expect(await k.t.app.setUsageSettings(session, { tutorMessagesPerDay: 5 })).toEqual({
        ok: false,
        reason,
      });
    }
  });
});

describe("the daily cap on tutor messages", () => {
  test("each reply says how many messages remain, and so does the allowance", async () => {
    expect(await k.t.app.tutorAllowance(k.student)).toEqual({
      ok: true,
      perDay: 30,
      remaining: 30,
      tutor: "on",
    });

    const first = await k.reply(k.student, question);
    const next = await k.reply(k.student, question);

    expect(first.remaining).toBe(29);
    expect(next.remaining).toBe(28);
    expect(await k.t.app.tutorAllowance(k.student)).toMatchObject({ remaining: 28 });
  });

  test("the 30th message of a day is answered and the 31st is refused before any model call", async () => {
    for (let sent = 1; sent <= 29; sent += 1) await k.reply(k.student, question);

    const thirtieth = await k.reply(k.student, question);
    expect(thirtieth.remaining).toBe(0);
    const calls = k.t.tutorModel.calls.length;

    expect(await k.ask(k.student, question)).toEqual({ ok: false, reason: "daily-cap" });
    expect(k.t.tutorModel.calls).toHaveLength(calls);
    expect(await k.t.app.tutorAllowance(k.student)).toMatchObject({ remaining: 0 });
    // Another student has their own count.
    const other = await k.newStudent("noe@example.test");
    expect((await k.reply(other, question)).remaining).toBe(29);
  });

  test("the count starts again at midnight in Paris, by the server clock", async () => {
    await k.t.app.setUsageSettings(k.admin, { tutorMessagesPerDay: 2 });
    // The clock starts at 09:00 in Paris on 18 January.
    await k.reply(k.student, question);
    await k.reply(k.student, question);
    expect(await k.ask(k.student, question)).toEqual({ ok: false, reason: "daily-cap" });

    // 23:59:59 in Paris, the same day.
    k.t.advance(hours(15) - second(1));
    expect(await k.ask(k.student, question)).toEqual({ ok: false, reason: "daily-cap" });

    // Midnight.
    k.t.advance(second(1));
    expect((await k.reply(k.student, question)).remaining).toBe(1);
  });

  test("a new cap applies at once, to the messages already sent today", async () => {
    await k.reply(k.student, question);
    await k.reply(k.student, question);

    await k.t.app.setUsageSettings(k.admin, { tutorMessagesPerDay: 2 });

    expect(await k.ask(k.student, question)).toEqual({ ok: false, reason: "daily-cap" });
    expect(await k.t.app.tutorAllowance(k.student)).toMatchObject({ perDay: 2, remaining: 0 });
  });

  test("a message the tutor could not answer is not counted", async () => {
    k.t.tutorModel.script("explanation", { fail: "unavailable" });

    await k.ask(k.student, question);

    expect(await k.t.app.tutorAllowance(k.student)).toMatchObject({ remaining: 30 });
  });

  test("a refused message is not counted: an invalid one, or one about someone else’s exercise", async () => {
    await k.ask(k.student, { message: "" });
    await k.ask(k.student, { message: "Bonjour", attemptId: "nope" });

    expect(await k.t.app.tutorAllowance(k.student)).toMatchObject({ remaining: 30 });
  });

  test("a message that only gets the request for an attempt is not counted, and the server’s checks never count for a message", async () => {
    const { attemptId } = await k.attemptOn(drafts.maths);
    k.t.tutorModel.script("attempt-check", "AIDE");
    const asked = await k.reply(k.student, { message: "Aide-moi.", attemptId });
    expect(asked.remaining).toBe(30);
    expect(await k.t.app.tutorAllowance(k.student)).toMatchObject({ remaining: 30 });

    // A real attempt: two checks and one reply, one message.
    const helped = await k.reply(k.student, { message: "Je divise par n.", attemptId });
    expect(helped.remaining).toBe(29);
  });

  test("two messages sent at once cannot both be the last one allowed", async () => {
    await k.t.app.setUsageSettings(k.admin, { tutorMessagesPerDay: 1 });

    const both = await Promise.all([k.ask(k.student, question), k.ask(k.student, question)]);

    expect(both.filter((asked) => asked.ok)).toHaveLength(1);
    // The other is refused by the same statement: the first holds the turn.
    expect(both.filter((asked) => !asked.ok)).toEqual([{ ok: false, reason: "busy" }]);
    expect(await k.ask(k.student, question)).toEqual({ ok: false, reason: "daily-cap" });
  });

  test("only an active student reads an allowance", async () => {
    expect(await k.t.app.tutorAllowance(undefined)).toEqual({ ok: false, reason: "not-signed-in" });
    expect(await k.t.app.tutorAllowance(k.reviewer)).toEqual({ ok: false, reason: "not-active" });
  });
});

describe("the monthly spend ceiling", () => {
  // The ceiling of these tests is 0.01 euro: 10 000 millionths.
  beforeEach(async () => {
    await setCeiling(0.01);
  });

  test("with no ceiling set the tutor is off for everyone, and nothing else is", async () => {
    await setCeiling(null);

    expect(await k.ask(k.student, question)).toEqual({ ok: false, reason: "tutor-off" });
    expect(k.t.tutorModel.calls).toEqual([]);
    expect(await k.t.app.tutorAllowance(k.student)).toMatchObject({ tutor: "off" });
    // A new account is not put on a waitlist for a tutor that costs nothing.
    expect((await statusOfNewAccount("nouveau@example.test")).status).toBe("needs-profile");
    const { attemptId } = await k.attemptOn(drafts.maths);
    expect((await k.t.app.attempt(k.student, attemptId)).ok).toBe(true);
  });

  test("spend for the month is the sum of what the gateway metered, the server’s own checks included", async () => {
    await spend(1500);
    // A check of an attempt: 1000 input tokens at 0.10 on the fast tier, 100.
    const { attemptId } = await k.attemptOn(drafts.maths);
    k.t.tutorModel.script("attempt-check", { text: "AIDE", usage: { inputTokens: 1000 } });
    await k.reply(k.student, { message: "Aide-moi.", attemptId });
    // A call that failed after costing something: 40 output tokens, 20.
    k.t.tutorModel.script("explanation", { fail: "unavailable", usage: { outputTokens: 40 } });
    await k.ask(k.student, question);

    expect((await budget()).spend).toEqual({
      month: "2027-01",
      spentMicroEur: 1620,
      ceilingMicroEur: 10_000,
      share: 0.162,
      tutor: "on",
      waitlisting: false,
    });
  });

  test("at 79.9% of the ceiling a new sign-up gets an account as usual", async () => {
    await spend(7990);

    expect((await budget()).spend).toMatchObject({ share: 0.799, waitlisting: false });
    expect((await statusOfNewAccount("nouveau@example.test")).status).toBe("needs-profile");
  });

  test("at 80% of the ceiling a new sign-up joins the waitlist, and accounts that existed are unaffected", async () => {
    await spend(7990);
    const before = await statusOfNewAccount("avant@example.test");
    await spend(10);

    expect((await budget()).spend).toMatchObject({
      spentMicroEur: 8000,
      share: 0.8,
      waitlisting: true,
      tutor: "on",
    });
    expect((await statusOfNewAccount("apres@example.test")).status).toBe("waitlisted");
    // The account opened just before, and the student, carry on.
    expect((await k.t.app.currentAccount(before.session))!.status).toBe("needs-profile");
    expect((await k.t.app.completeProfile(before.session, k.profile())).ok).toBe(true);
    expect((await k.reply(k.student, question)).reply.role).toBe("tutor");
    // Signing in again does not put an existing account on the list.
    const again = await signIn(k.t, "lea@example.test");
    expect((await k.t.app.currentAccount(again))!.status).toBe("active");
  });

  test("at 99.9% of the ceiling the tutor still answers", async () => {
    await spend(9990);

    expect((await budget()).spend).toMatchObject({ share: 0.999, tutor: "on" });
    expect((await k.reply(k.student, question)).reply.role).toBe("tutor");
  });

  test("at 100% of the ceiling tutor chat is paused for everyone, before any model call", async () => {
    const other = await k.newStudent("noe@example.test");
    await spend(9990);
    await spend(10);
    const calls = k.t.tutorModel.calls.length;

    expect((await budget()).spend).toMatchObject({ spentMicroEur: 10_000, share: 1, tutor: "paused" });
    expect(await k.ask(k.student, question)).toEqual({ ok: false, reason: "tutor-paused" });
    expect(await k.ask(other, question)).toEqual({ ok: false, reason: "tutor-paused" });
    expect(await k.t.app.tutorAllowance(k.student)).toMatchObject({ tutor: "paused" });
    expect(k.t.tutorModel.calls).toHaveLength(calls);
  });

  test("while tutor chat is paused, quizzes, reviews, chains, and Today keep working", async () => {
    const itemId = await k.approved(drafts.maths);
    const chainId = await k.approved(drafts.chain);
    await spend(10_000);
    expect(await k.ask(k.student, question)).toEqual({ ok: false, reason: "tutor-paused" });

    // Today composes a session and serves its first question.
    const today = await k.t.app.startToday(k.student);
    expect(today.ok).toBe(true);
    const session = await k.t.app.today(k.student);
    expect(session.ok && session.session.current?.item.id).toBe(itemId);
    // A quiz question is answered and graded.
    const attemptId = (session.ok && session.session.current?.id) as string;
    expect(await k.t.app.stateConfidence(k.student, attemptId, 3)).toMatchObject({ ok: true });
    expect(await k.t.app.submitAnswer(k.student, attemptId, { text: "2" })).toMatchObject({
      ok: true,
      correct: true,
    });
    // The review schedule and the map follow.
    const schedule = await k.t.app.mySchedule(k.student);
    expect(schedule.ok && schedule.items.map((item) => item.itemId)).toEqual([itemId]);
    expect((await k.t.app.dueItems(k.student)).ok).toBe(true);
    const progress = await k.t.app.progress(k.student);
    expect(progress.ok && progress.subjects[0]!.nodes["AN.1.C1"]!.state).toBe("shaky");
    // A chain starts and takes a proposal.
    const chain = await k.t.app.startChain(k.student, chainId);
    if (!chain.ok) throw new Error(chain.reason);
    expect((await k.t.app.advanceChain(k.student, chain.chainAttemptId)).ok).toBe(true);
    expect(await k.t.app.proposeStep(k.student, chain.chainAttemptId, "11")).toMatchObject({
      ok: true,
      accepted: true,
    });
  });

  test("a new month in Paris starts the spend again: the tutor resumes and sign-ups are admitted as usual", async () => {
    await spend(10_000);
    expect(await k.ask(k.student, question)).toEqual({ ok: false, reason: "tutor-paused" });
    expect((await statusOfNewAccount("janvier@example.test")).status).toBe("waitlisted");

    // From 09:00 on 18 January to 23:59:59 on 31 January, Paris time.
    k.t.advance(days(13) + hours(15) - second(1));
    expect(await k.ask(k.student, question)).toEqual({ ok: false, reason: "tutor-paused" });

    // Midnight on 1 February.
    k.t.advance(second(1));
    expect((await budget()).spend).toMatchObject({
      month: "2027-02",
      spentMicroEur: 0,
      tutor: "on",
      waitlisting: false,
    });
    expect((await k.reply(k.student, question)).reply.role).toBe("tutor");
    expect((await statusOfNewAccount("fevrier@example.test")).status).toBe("needs-profile");
    // The account waitlisted in January still waits for an admin.
    const january = await signIn(k.t, "janvier@example.test");
    expect((await k.t.app.currentAccount(january))!.status).toBe("waitlisted");
  });

  test("raising the ceiling resumes the tutor without a deploy", async () => {
    await spend(10_000);
    expect(await k.ask(k.student, question)).toEqual({ ok: false, reason: "tutor-paused" });

    await setCeiling(1);

    expect((await k.reply(k.student, question)).reply.role).toBe("tutor");
  });
});

describe("the waitlist", () => {
  /** An account opened once the month's spend has reached 80% of the ceiling. */
  async function waitlisted(email: string) {
    const opened = await statusOfNewAccount(email);
    expect(opened.status).toBe("waitlisted");
    return opened.session;
  }

  beforeEach(async () => {
    await setCeiling(0.01);
    await spend(8000);
  });

  test("a waitlisted account can do nothing but wait: no profile, no programme, no practice, no tutor", async () => {
    const session = await waitlisted("attente@example.test");

    expect(await k.t.app.completeProfile(session, k.profile())).toEqual({
      ok: false,
      reason: "waitlisted",
    });
    expect(await k.t.app.programmeMap(session)).toEqual({ ok: false, reason: "not-active" });
    expect(await k.t.app.practiceNodes(session)).toEqual({ ok: false, reason: "not-active" });
    expect(await k.t.app.startToday(session)).toEqual({ ok: false, reason: "not-active" });
    expect(await k.ask(session, question)).toEqual({ ok: false, reason: "not-active" });
    expect(await k.t.app.tutorAllowance(session)).toEqual({ ok: false, reason: "not-active" });
    expect((await k.t.app.currentAccount(session))!.status).toBe("waitlisted");
  });

  test("an admin reads the waitlist, oldest first, and admits one student, who is told by email and can then sign up", async () => {
    const first = await waitlisted("un@example.test");
    k.t.advance(second(60));
    await waitlisted("deux@example.test");

    const list = await k.t.app.waitlist(k.admin);
    expect(list).toEqual({
      ok: true,
      accounts: [
        { email: "un@example.test", since: new Date("2027-01-18T08:00:00Z") },
        { email: "deux@example.test", since: new Date("2027-01-18T08:01:00Z") },
      ],
    });

    const sent = k.t.emails.length;
    expect(await k.t.app.admitWaitlisted(k.admin, { email: " Un@Example.test " })).toEqual({
      ok: true,
      admitted: 1,
      notEmailed: [],
    });

    expect((await k.t.app.currentAccount(first))!.status).toBe("needs-profile");
    expect(k.t.emails.slice(sent)).toEqual([
      {
        to: "un@example.test",
        subject: "Ta place est ouverte",
        text: expect.stringContaining("https://app.test"),
      },
    ]);
    expect((await k.t.app.completeProfile(first, k.profile())).ok).toBe(true);
    expect((await k.reply(first, question)).reply.role).toBe("tutor");
    const after = await k.t.app.waitlist(k.admin);
    expect(after.ok && after.accounts.map((account) => account.email)).toEqual(["deux@example.test"]);
  });

  test("an admin admits everyone at once", async () => {
    const one = await waitlisted("un@example.test");
    const two = await waitlisted("deux@example.test");
    const sent = k.t.emails.length;

    expect(await k.t.app.admitWaitlisted(k.admin, { all: true })).toEqual({
      ok: true,
      admitted: 2,
      notEmailed: [],
    });

    expect((await k.t.app.currentAccount(one))!.status).toBe("needs-profile");
    expect((await k.t.app.currentAccount(two))!.status).toBe("needs-profile");
    expect(k.t.emails.slice(sent).map((message) => message.to).sort()).toEqual([
      "deux@example.test",
      "un@example.test",
    ]);
    expect(await k.t.app.waitlist(k.admin)).toEqual({ ok: true, accounts: [] });
    // Nobody is left: admitting again admits no one and sends nothing.
    expect(await k.t.app.admitWaitlisted(k.admin, { all: true })).toEqual({
      ok: true,
      admitted: 0,
      notEmailed: [],
    });
    expect(k.t.emails).toHaveLength(sent + 2);
  });

  test("an email that cannot be sent stops nothing: everyone is admitted, the others are told, and the admin learns who was not", async () => {
    const one = await waitlisted("un@example.test");
    const two = await waitlisted("deux@example.test");
    const three = await waitlisted("trois@example.test");
    k.t.failEmailTo("deux@example.test");
    const sent = k.t.emails.length;

    const admitted = await k.t.app.admitWaitlisted(k.admin, { all: true });

    expect(admitted).toEqual({ ok: true, admitted: 3, notEmailed: ["deux@example.test"] });
    for (const session of [one, two, three]) {
      expect((await k.t.app.currentAccount(session))!.status).toBe("needs-profile");
    }
    expect(k.t.emails.slice(sent).map((message) => message.to).sort()).toEqual([
      "trois@example.test",
      "un@example.test",
    ]);
    expect(await k.t.app.waitlist(k.admin)).toEqual({ ok: true, accounts: [] });
  });

  test("admitting one student whose email cannot be sent still admits them, and says so", async () => {
    const session = await waitlisted("un@example.test");
    k.t.failEmailTo("un@example.test");

    expect(await k.t.app.admitWaitlisted(k.admin, { email: "un@example.test" })).toEqual({
      ok: true,
      admitted: 1,
      notEmailed: ["un@example.test"],
    });
    expect((await k.t.app.currentAccount(session))!.status).toBe("needs-profile");
  });

  test("a waitlisted account cannot read a programme, and neither can an account without a profile or one that awaits a parent", async () => {
    const waiting = await waitlisted("attente@example.test");
    await k.t.app.admitWaitlisted(k.admin, { email: "attente@example.test" });
    const admittedNoProfile = waiting;
    const stillWaiting = await waitlisted("encore@example.test");
    // Under 15: locked until a parent confirms.
    const underAge = await waitlisted("jeune@example.test");
    await k.t.app.admitWaitlisted(k.admin, { email: "jeune@example.test" });
    await k.t.app.completeProfile(
      underAge,
      k.profile({ birthYear: 2013, parentEmail: "parent@example.test" }),
    );

    for (const session of [stillWaiting, admittedNoProfile, underAge]) {
      expect(await k.t.app.getProgramme(session, k.programmeId)).toEqual({
        ok: false,
        reason: "not-active",
      });
    }
    // An active student and the staff read it as before.
    expect((await k.t.app.getProgramme(k.student, k.programmeId)).ok).toBe(true);
    expect((await k.t.app.getProgramme(k.reviewer, k.programmeId)).ok).toBe(true);
    expect((await k.t.app.getProgramme(k.admin, k.programmeId)).ok).toBe(true);
    expect(await k.t.app.getProgramme(undefined, k.programmeId)).toEqual({
      ok: false,
      reason: "not-signed-in",
    });
  });

  test("admitting an address that is not on the list is refused", async () => {
    await waitlisted("un@example.test");
    await k.t.app.admitWaitlisted(k.admin, { email: "un@example.test" });

    for (const email of ["un@example.test", "lea@example.test", "inconnu@example.test", "pas une adresse"]) {
      expect(await k.t.app.admitWaitlisted(k.admin, { email })).toEqual({
        ok: false,
        reason: "not-found",
      });
    }
    expect(await k.t.app.admitWaitlisted(k.admin, {} as never)).toEqual({
      ok: false,
      reason: "not-found",
    });
    expect(await k.t.app.admitWaitlisted(k.admin, null as never)).toEqual({
      ok: false,
      reason: "not-found",
    });
  });

  test("only an admin reads the waitlist or admits from it", async () => {
    const session = await waitlisted("un@example.test");

    for (const caller of [undefined, k.student, k.reviewer, session]) {
      const reason = caller === undefined ? "not-signed-in" : "forbidden";
      expect(await k.t.app.waitlist(caller)).toEqual({ ok: false, reason });
      expect(await k.t.app.admitWaitlisted(caller, { all: true })).toEqual({ ok: false, reason });
    }
    expect((await k.t.app.currentAccount(session))!.status).toBe("waitlisted");
  });

  test("a waitlisted account that an admin makes a reviewer is active: staff do not wait", async () => {
    const session = await waitlisted("relecteur@example.test");

    await k.t.app.setRole(k.admin, "relecteur@example.test", "reviewer");

    expect((await k.t.app.currentAccount(session))!.status).toBe("active");
    const list = await k.t.app.waitlist(k.admin);
    expect(list.ok && list.accounts).toEqual([]);
  });

  test("the link of an admission email is the site, not a sign-in token", async () => {
    await waitlisted("un@example.test");
    await k.t.app.admitWaitlisted(k.admin, { email: "un@example.test" });

    expect(() => tokenIn(k.t.emails.at(-1)!)).toThrow("The link carries no token");
  });
});
