import { afterEach, beforeEach, expect, test } from "vitest";
import type { ProfileInput } from "../src/server/app.ts";
import {
  createTestApp,
  days,
  signIn,
  tokenIn,
  type TestApp,
} from "./harness.ts";

// The fake clock starts on 18 January 2027.
let t: TestApp;
beforeEach(async () => {
  t = await createTestApp();
});
afterEach(async () => {
  await t.close();
});

/** A valid profile for a student born in June 2009, aged 17. */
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

test("a new account must complete its profile; a student of 15 or over is then active", async () => {
  const session = await signIn(t, "lea@example.test");
  expect((await t.app.currentAccount(session))?.status).toBe("needs-profile");

  const result = await t.app.completeProfile(session, profile());

  expect(result).toEqual({ ok: true, status: "active" });
  const account = await t.app.currentAccount(session);
  expect(account?.status).toBe("active");
  expect(account?.profile).toEqual({
    displayName: "Léa",
    sessionYear: 2027,
    specialities: ["maths", "physique-chimie"],
    options: [],
  });
});

// Born in June 2012: 14 on the fake clock's date.
const under15 = (changes: Partial<ProfileInput> = {}) =>
  profile({ birthYear: 2012, birthMonth: 6, ...changes });

test("a student under 15 cannot finish sign-up without a parent's email", async () => {
  const session = await signIn(t, "tom@example.test");

  const result = await t.app.completeProfile(session, under15());

  expect(result).toEqual({ ok: false, reason: "parent-email-required" });
  expect((await t.app.currentAccount(session))?.status).toBe("needs-profile");
});

test("an under-15 account stays locked until the parent confirms by email", async () => {
  const session = await signIn(t, "tom@example.test");

  const result = await t.app.completeProfile(
    session,
    under15({ parentEmail: "Parent@Example.test" }),
  );

  expect(result).toEqual({ ok: true, status: "awaiting-parent" });
  expect((await t.app.currentAccount(session))?.status).toBe("awaiting-parent");

  const toParent = t.emails.at(-1)!;
  expect(toParent.to).toBe("parent@example.test");
  expect(toParent.text).toContain("https://app.test/parent/confirm?token=");
  expect(toParent.text).toContain("tom@example.test");

  expect(await t.app.confirmParentalConsent(tokenIn(toParent))).toEqual({
    ok: true,
  });
  expect((await t.app.currentAccount(session))?.status).toBe("active");
});

test("with only the birth month known, the 15th-birthday month still needs a parent", async () => {
  // Fake clock: January 2027.
  const turning15 = await signIn(t, "a@example.test");
  expect(
    await t.app.completeProfile(
      turning15,
      profile({ birthYear: 2012, birthMonth: 1 }),
    ),
  ).toEqual({ ok: false, reason: "parent-email-required" });

  const already15 = await signIn(t, "b@example.test");
  expect(
    await t.app.completeProfile(
      already15,
      profile({ birthYear: 2011, birthMonth: 12 }),
    ),
  ).toEqual({ ok: true, status: "active" });
});

test("a student of 15 or over needs no parent, and none is emailed", async () => {
  const session = await signIn(t, "lea@example.test");
  const sent = t.emails.length;

  const result = await t.app.completeProfile(
    session,
    profile({ parentEmail: "parent@example.test" }),
  );

  expect(result).toEqual({ ok: true, status: "active" });
  expect(t.emails).toHaveLength(sent);
});

test("a parent's link can be opened twice; an unknown one is refused", async () => {
  const session = await signIn(t, "tom@example.test");
  await t.app.completeProfile(
    session,
    under15({ parentEmail: "parent@example.test" }),
  );
  const token = tokenIn(t.emails.at(-1)!);

  expect((await t.app.confirmParentalConsent(token)).ok).toBe(true);
  expect((await t.app.confirmParentalConsent(token)).ok).toBe(true);
  expect(await t.app.confirmParentalConsent("made-up")).toEqual({
    ok: false,
    reason: "invalid",
  });
});

test("a locked student can correct the parent's address; the old link stops working", async () => {
  const session = await signIn(t, "tom@example.test");
  await t.app.completeProfile(
    session,
    under15({ parentEmail: "wrong@example.test" }),
  );
  const oldToken = tokenIn(t.emails.at(-1)!);

  expect(
    await t.app.changeParentEmail(session, "right@example.test"),
  ).toEqual({ ok: true });

  const resent = t.emails.at(-1)!;
  expect(resent.to).toBe("right@example.test");
  expect(await t.app.confirmParentalConsent(oldToken)).toEqual({
    ok: false,
    reason: "invalid",
  });
  expect((await t.app.confirmParentalConsent(tokenIn(resent))).ok).toBe(true);
  expect((await t.app.currentAccount(session))?.status).toBe("active");
});

test.each<[string, Partial<ProfileInput>, string]>([
  ["a blank display name", { displayName: "  " }, "invalid-display-name"],
  ["a display name over 30 characters", { displayName: "x".repeat(31) }, "invalid-display-name"],
  ["a month that does not exist", { birthMonth: 13 }, "invalid-birth-date"],
  ["a birth date in the future", { birthYear: 2030 }, "invalid-birth-date"],
  ["a bac session already past", { sessionYear: 2026 }, "invalid-session-year"],
  ["a bac session too far ahead", { sessionYear: 2029 }, "invalid-session-year"],
  ["one spécialité", { specialities: ["maths"] }, "invalid-specialities"],
  ["the same spécialité twice", { specialities: ["maths", "maths"] }, "invalid-specialities"],
  ["an unknown spécialité", { specialities: ["maths", "alchimie"] }, "invalid-specialities"],
  ["an unknown option", { options: ["sieste"] }, "invalid-options"],
  ["maths expertes without the maths spécialité", { specialities: ["ses", "hggsp"], options: ["maths-expertes"] }, "invalid-options"],
  ["maths complémentaires with the maths spécialité", { options: ["maths-complementaires"] }, "invalid-options"],
  ["no consent", { consent: false }, "consent-required"],
])("sign-up refuses %s", async (_case, changes, reason) => {
  const session = await signIn(t, "lea@example.test");

  expect(await t.app.completeProfile(session, profile(changes))).toEqual({
    ok: false,
    reason,
  });
  expect((await t.app.currentAccount(session))?.status).toBe("needs-profile");
});

test("the display name is trimmed", async () => {
  const session = await signIn(t, "lea@example.test");
  await t.app.completeProfile(session, profile({ displayName: "  Léa  " }));

  expect((await t.app.currentAccount(session))?.profile?.displayName).toBe("Léa");
});

test("a profile is given once", async () => {
  const session = await signIn(t, "lea@example.test");
  await t.app.completeProfile(session, profile());

  expect(
    await t.app.completeProfile(session, profile({ displayName: "Autre" })),
  ).toEqual({ ok: false, reason: "already-complete" });
});

test("nobody completes a profile without a session", async () => {
  expect(await t.app.completeProfile(undefined, profile())).toEqual({
    ok: false,
    reason: "not-signed-in",
  });
});

test("a student can correct spécialités and options in settings", async () => {
  const session = await signIn(t, "lea@example.test");
  await t.app.completeProfile(session, profile());

  const result = await t.app.changeStudyChoices(session, {
    specialities: ["maths", "ses"],
    options: ["maths-expertes"],
  });

  expect(result).toEqual({ ok: true });
  const account = await t.app.currentAccount(session);
  expect(account?.profile?.specialities).toEqual(["maths", "ses"]);
  expect(account?.profile?.options).toEqual(["maths-expertes"]);
});

test("settings refuse an invalid choice and keep the old one", async () => {
  const session = await signIn(t, "lea@example.test");
  await t.app.completeProfile(session, profile());

  expect(
    await t.app.changeStudyChoices(session, {
      specialities: ["maths"],
      options: [],
    }),
  ).toEqual({ ok: false, reason: "invalid-specialities" });
  expect(
    (await t.app.currentAccount(session))?.profile?.specialities,
  ).toEqual(["maths", "physique-chimie"]);
});

test("a locked account cannot change its study choices", async () => {
  const session = await signIn(t, "tom@example.test");
  await t.app.completeProfile(
    session,
    under15({ parentEmail: "parent@example.test" }),
  );

  expect(
    await t.app.changeStudyChoices(session, {
      specialities: ["maths", "ses"],
      options: [],
    }),
  ).toEqual({ ok: false, reason: "not-active" });
});

test("a student cannot name their own address as the parent's", async () => {
  const session = await signIn(t, "tom@example.test");

  expect(
    await t.app.completeProfile(
      session,
      under15({ parentEmail: " Tom@Example.test" }),
    ),
  ).toEqual({ ok: false, reason: "invalid-parent-email" });

  await t.app.completeProfile(
    session,
    under15({ parentEmail: "parent@example.test" }),
  );
  expect(await t.app.changeParentEmail(session, "tom@example.test")).toEqual({
    ok: false,
    reason: "invalid-parent-email",
  });
});

test.each([
  ["tom@example.test", "tom+maman@example.test"],
  ["lea.martin@gmail.com", "LeaMartin+parent@googlemail.com"],
  ["leamartin@googlemail.com", "lea.martin@gmail.com"],
])("the student %s cannot name %s, another form of the same mailbox", async (student, parent) => {
  const session = await signIn(t, student);

  expect(await t.app.completeProfile(session, under15({ parentEmail: parent }))).toEqual({
    ok: false,
    reason: "invalid-parent-email",
  });
});

test("a parent's link lapses 30 days after it was sent", async () => {
  const tom = await signIn(t, "tom@example.test");
  await t.app.completeProfile(tom, under15({ parentEmail: "parent-tom@example.test" }));
  const tomLink = tokenIn(t.emails.at(-1)!);
  const zoe = await signIn(t, "zoe@example.test");
  await t.app.completeProfile(zoe, under15({ parentEmail: "parent-zoe@example.test" }));
  const zoeLink = tokenIn(t.emails.at(-1)!);

  t.advance(days(30) - 1);
  expect(await t.app.confirmParentalConsent(zoeLink)).toEqual({ ok: true });
  t.advance(1);
  expect(await t.app.confirmParentalConsent(tomLink)).toEqual({
    ok: false,
    reason: "expired",
  });
  expect((await t.app.currentAccount(await signIn(t, "tom@example.test")))?.status).toBe(
    "awaiting-parent",
  );
});

test("a link sent to a corrected address lapses with the sign-up, 30 days after the profile", async () => {
  const tom = await signIn(t, "tom@example.test");
  await t.app.completeProfile(tom, under15({ parentEmail: "faux@example.test" }));
  t.advance(days(20));
  await t.app.changeParentEmail(tom, "parent@example.test");
  const link = tokenIn(t.emails.at(-1)!);
  // 17 February 2027 in Paris: 30 days after the profile, on 18 January.
  expect(t.emails.at(-1)!.text).toContain("17 février 2027");

  t.advance(days(10));
  expect(await t.app.confirmParentalConsent(link)).toEqual({ ok: false, reason: "expired" });
});

test("a locked student who turns 15 no longer needs the parent", async () => {
  const session = await signIn(t, "tom@example.test");
  // Born June 2012: 15 from July 2027.
  await t.app.completeProfile(
    session,
    under15({ parentEmail: "parent@example.test" }),
  );
  expect((await t.app.currentAccount(session))?.status).toBe("awaiting-parent");

  t.advance(days(170)); // 7 July 2027
  const again = await signIn(t, "tom@example.test");

  expect((await t.app.currentAccount(again))?.status).toBe("active");
});

test("the parent's email says what is recorded", async () => {
  const session = await signIn(t, "tom@example.test");
  await t.app.completeProfile(
    session,
    under15({ parentEmail: "parent@example.test" }),
  );

  const notice = t.emails.at(-1)!.text;
  expect(notice).toContain("a créé un compte sur École Online");
  // What the service is for, and what it is not (docs/ai-act/intended-purpose.md).
  expect(notice).toContain("de sa propre initiative, en dehors du lycée");
  expect(notice).toContain("ni dans ses notes, ni pour le bac, ni dans son dossier Parcoursup");
  expect(notice).toContain("son mois et son année de naissance");
  expect(notice).toContain("votre adresse e-mail");
  expect(notice).toContain("ni nom, ni établissement, ni photo, ni localisation");
  // Every preference kept on the account is named too.
  expect(notice).toContain("son réglage d'affichage (police adaptée à la dyslexie)");
  // The tutor, and what leaves for its provider.
  expect(notice).toContain("Le tuteur est une intelligence artificielle");
  expect(notice).toContain(
    "envoyés à un fournisseur d'IA externe, sans son nom, son adresse e-mail ni sa date de naissance",
  );
  // Who else receives data: the host, and the email provider.
  expect(notice).toContain("hébergées en Allemagne par Hetzner Online GmbH");
  expect(notice).toContain("Brevo");
  // The two retention periods, and whom to write to.
  expect(notice).toContain("effacées 90 jours après avoir été écrites");
  expect(notice).toContain("12 mois sans connexion");
  // What survives a deletion for a while: the nightly backups.
  expect(notice).toContain("sauvegardes de la base sont gardées 7 jours");
  expect(notice).toContain("retirer votre accord ou demander la suppression");
  expect(notice).toContain("contact@app.test");
});
