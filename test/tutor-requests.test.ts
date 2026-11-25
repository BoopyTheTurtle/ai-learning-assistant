import { afterEach, beforeEach, expect, test } from "vitest";
import { drafts, tutorKit, type TutorKit } from "./tutor-kit.ts";

// What bounds the requests that reach the model, whatever becomes of the
// message: three times the day's messages, one request at a time, and no
// detailed feedback given back for a request cut short.

let k: TutorKit;

beforeEach(async () => {
  k = await tutorKit();
});
afterEach(async () => {
  await k.t.close();
});

const question = { message: "Que veut dire qu’une suite converge ?" };

/** Resolves once the model has been asked this many times. */
async function callsReach(count: number) {
  while (k.t.tutorModel.calls.length < count) {
    await new Promise((resolve) => setImmediate(resolve));
  }
}

test("90 messages a day may reach the model even when none is counted; the 91st is refused before any call", async () => {
  const { attemptId } = await k.attemptOn(drafts.maths);
  // No attempt and nothing asked, so no help: each message is given back,
  // after two checks. (A request for help would now get a hint, and count.)
  k.t.tutorModel.always("attempt-check", "AUTRE");
  for (let sent = 1; sent <= 90; sent += 1) {
    const asked = await k.reply(k.student, { message: "Bon.", attemptId });
    // 30 messages left while 30 requests or more remain of the 90; then
    // as many as requests remain: 29 after the 61st, none after the 90th.
    expect(asked.remaining).toBe(sent <= 60 ? 30 : 90 - sent);
  }
  const calls = k.t.tutorModel.calls.length;
  expect(calls).toBe(180);

  expect(await k.ask(k.student, { message: "Bon.", attemptId })).toEqual({
    ok: false,
    reason: "daily-cap",
  });
  expect(k.t.tutorModel.calls).toHaveLength(calls);
  expect(await k.t.app.tutorAllowance(k.student)).toMatchObject({ remaining: 0 });
});

test("a message with a phrase that may mean distress still gets the wording past the cap, at no cost", async () => {
  const { attemptId } = await k.attemptOn(drafts.maths);
  k.t.tutorModel.always("attempt-check", "AUTRE");
  for (let sent = 1; sent <= 90; sent += 1) {
    await k.reply(k.student, { message: "Bon.", attemptId });
  }
  const calls = k.t.tutorModel.calls.length;

  const asked = await k.reply(k.student, { message: "Je veux mourir." });

  expect(asked.reply.safetyMessage).toBe(true);
  expect(k.t.tutorModel.calls).toHaveLength(calls);
});

test("a second request while the first is answered is refused, without a call", async () => {
  const release = k.t.tutorModel.hold("distress-check");
  const first = k.ask(k.student, question);
  await callsReach(1);

  expect(await k.t.app.askTutor(k.student, question)).toEqual({ ok: false, reason: "busy" });
  expect(k.t.tutorModel.calls).toHaveLength(1);

  release();
  expect(await first).toMatchObject({ ok: true, outcome: { ok: true } });
  // Once the first is over, the next one goes through.
  expect((await k.reply(k.student, question)).remaining).toBe(28);
});

test("a hold left by a request that never ended lapses after a minute", async () => {
  const release = k.t.tutorModel.hold("distress-check");
  const first = k.ask(k.student, question);
  await callsReach(1);

  k.t.advance(60_000 - 1);
  expect(await k.t.app.askTutor(k.student, question)).toEqual({ ok: false, reason: "busy" });
  k.t.advance(1);
  const second = k.ask(k.student, question);
  await callsReach(2);

  release();
  expect(await first).toMatchObject({ ok: true });
  expect(await second).toMatchObject({ ok: true });
});

test("another student is not held back by one student's request", async () => {
  const other = await k.newStudent("noe@example.test");
  const release = k.t.tutorModel.hold("distress-check");
  const first = k.ask(k.student, question);
  await callsReach(1);

  const second = k.ask(other, question);
  await callsReach(2);

  release();
  expect(await first).toMatchObject({ ok: true });
  expect(await second).toMatchObject({ ok: true });
});

test("a detailed feedback cut short by the student leaving is not given back", async () => {
  const essay = {
    message: "Je pense que la liberté suppose de pouvoir choisir sans y être forcé. ".repeat(6),
  };
  const controller = new AbortController();
  // The adapter ends a call whose signal was aborted with a failure.
  k.t.tutorModel.script("essay-feedback", { fail: "unavailable" });
  const release = k.t.tutorModel.hold("essay-feedback");
  const asked = await k.t.app.askTutor(k.student, essay, { signal: controller.signal });
  if (!asked.ok) throw new Error(asked.reason);
  await callsReach(2);

  controller.abort();
  release();
  expect(await asked.done).toEqual({ ok: false, reason: "tutor-unavailable" });

  const exported = await k.t.app.exportMyData(k.student);
  expect(exported.ok && exported.data.usage.detailedFeedbacks).toEqual([
    { week: "2027-01-18", feedbacks: 1 },
  ]);
});

test("a detailed feedback that failed for another reason is given back", async () => {
  const essay = {
    message: "Je pense que la liberté suppose de pouvoir choisir sans y être forcé. ".repeat(6),
  };
  k.t.tutorModel.script("essay-feedback", { fail: "unavailable" });

  await k.ask(k.student, essay);

  const exported = await k.t.app.exportMyData(k.student);
  expect(exported.ok && exported.data.usage.detailedFeedbacks).toEqual([
    { week: "2027-01-18", feedbacks: 0 },
  ]);
});
