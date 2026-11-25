import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { signIn } from "./harness.ts";
import { tutorKit, type TutorKit } from "./tutor-kit.ts";

let k: TutorKit;

beforeEach(async () => {
  k = await tutorKit();
});
afterEach(async () => {
  await k.t.close();
});

const question = { message: "Que veut dire qu’une suite converge ?" };
const days = (n: number) => n * 24 * 60 * 60_000;

/**
 * One tutor message whose reply has this many output tokens. On the fast
 * tier an output token costs 0.50 millionths of a euro, so the reply costs
 * half the count. The distress check before it costs nothing unless scripted.
 */
async function message(session: string, outputTokens: number) {
  k.t.tutorModel.script("explanation", {
    text: "NOTION: AN.1.C1\nUne réponse.",
    usage: { outputTokens },
  });
  await k.reply(session, question);
}

describe("the token counter", () => {
  test("counts each account's calls, tokens and cost, the dearest first, and the total of everything", async () => {
    const noe = await k.newStudent("noe@example.test", { displayName: "Noé" });
    await message(k.student, 200); // 100
    await message(k.student, 400); // 200
    // A distress check with 300 input tokens at 0.10: 30, tied to no account.
    k.t.tutorModel.script("distress-check", { text: "RAS", usage: { inputTokens: 300 } });
    await message(noe, 1000); // 500

    const read = await k.t.app.tokenUsage(k.admin, { days: 30 });

    expect(read).toMatchObject({
      ok: true,
      usage: {
        days: 30,
        total: {
          calls: 6,
          failed: 0,
          inputTokens: 300,
          cachedInputTokens: 0,
          outputTokens: 1600,
          costMicroEur: 830,
        },
        unattributed: { calls: 3, inputTokens: 300, outputTokens: 0, costMicroEur: 30 },
        accountCount: 2,
        accounts: [
          {
            displayName: "Noé",
            email: "noe@example.test",
            role: "student",
            calls: 1,
            messages: 1,
            outputTokens: 1000,
            costMicroEur: 500,
          },
          {
            displayName: "Léa",
            email: "lea@example.test",
            role: "student",
            calls: 2,
            messages: 2,
            outputTokens: 600,
            costMicroEur: 300,
          },
        ],
      },
    });
  });

  test("a failed call counts, with what it cost", async () => {
    k.t.tutorModel.script("explanation", { fail: "unavailable", usage: { outputTokens: 100 } });
    await k.ask(k.student, question);

    const read = await k.t.app.tokenUsage(k.admin, { days: 1 });

    expect(read.ok && read.usage.accounts).toMatchObject([
      { email: "lea@example.test", calls: 1, failed: 1, messages: 1, costMicroEur: 50 },
    ]);
    expect(read.ok && read.usage.total).toMatchObject({ failed: 1, costMicroEur: 50 });
  });

  test("only the calls of the period count", async () => {
    await message(k.student, 200); // 100, now 31 days old
    k.t.advance(days(31));
    // Sessions last 30 days: both sign in again.
    const lea = await signIn(k.t, "lea@example.test");
    const admin = await signIn(k.t, "admin@example.test");
    await message(lea, 400); // 200

    const month = await k.t.app.tokenUsage(admin, { days: 30 });
    const longer = await k.t.app.tokenUsage(admin, { days: 32 });

    expect(month.ok && month.usage.total.costMicroEur).toBe(200);
    expect(longer.ok && longer.usage.total.costMicroEur).toBe(300);
  });

  test("a period with no call gives zeros and no account", async () => {
    const read = await k.t.app.tokenUsage(k.admin, { days: 7 });

    expect(read).toMatchObject({
      ok: true,
      usage: {
        total: { calls: 0, failed: 0, inputTokens: 0, cachedInputTokens: 0, outputTokens: 0, costMicroEur: 0 },
        accountCount: 0,
        accounts: [],
      },
    });
  });

  test.each([0, 367, 1.5, "30", null])("a period of %j days is refused", async (value) => {
    expect(await k.t.app.tokenUsage(k.admin, { days: value })).toEqual({
      ok: false,
      reason: "invalid-period",
    });
  });

  test("only an admin reads it", async () => {
    expect(await k.t.app.tokenUsage(k.student, { days: 30 })).toEqual({ ok: false, reason: "forbidden" });
    expect(await k.t.app.tokenUsage(k.reviewer, { days: 30 })).toEqual({ ok: false, reason: "forbidden" });
    expect(await k.t.app.tokenUsage(undefined, { days: 30 })).toEqual({
      ok: false,
      reason: "not-signed-in",
    });
  });
});
