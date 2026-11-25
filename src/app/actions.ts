"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getApp } from "../server/runtime.ts";
import type { ProposalState } from "./chain/messages.ts";
import { positionFrom, type CheckpointMathsState } from "./checkpoint/messages.ts";
import type { FlagState } from "./flag/messages.ts";
import { writeProblems } from "./flash.ts";
import type { MathsAnswerState } from "./practice/messages.ts";
import { findingText } from "./review/items/finding-text.ts";
import type { ReflectionState } from "./today/messages.ts";
import type { ReplyFlagState } from "./tutor/messages.ts";
import {
  clearSessionToken,
  readSessionToken,
  writeSessionToken,
} from "./session.ts";

const strings = (form: FormData, name: string) =>
  form.getAll(name).map(String).filter(Boolean);

export async function requestLink(form: FormData): Promise<void> {
  const result = await getApp().requestSignInLink(String(form.get("email") ?? ""));
  redirect(result.ok ? "/sign-in/sent" : `/sign-in?error=${result.reason}`);
}

export async function confirmSignIn(form: FormData): Promise<void> {
  const result = await getApp().signInWithLink(String(form.get("token") ?? ""));
  if (!result.ok) redirect(`/sign-in?error=${result.reason}`);
  await writeSessionToken(result.sessionToken);
  redirect("/");
}

export async function signOut(): Promise<void> {
  const token = await readSessionToken();
  if (token) await getApp().signOut(token);
  await clearSessionToken();
  redirect("/");
}

export async function completeProfile(form: FormData): Promise<void> {
  const result = await getApp().completeProfile(await readSessionToken(), {
    displayName: String(form.get("displayName") ?? ""),
    birthYear: Number(form.get("birthYear")),
    birthMonth: Number(form.get("birthMonth")),
    sessionYear: Number(form.get("sessionYear")),
    specialities: strings(form, "speciality"),
    options: strings(form, "option"),
    consent: form.get("consent") !== null,
    parentEmail: String(form.get("parentEmail") ?? ""),
  });
  if (!result.ok) {
    redirect(
      result.reason === "not-signed-in"
        ? "/sign-in"
        : `/onboarding?error=${result.reason}`,
    );
  }
  redirect(result.status === "active" ? "/" : "/locked");
}

export async function changeParentEmail(form: FormData): Promise<void> {
  const result = await getApp().changeParentEmail(
    await readSessionToken(),
    String(form.get("parentEmail") ?? ""),
  );
  redirect(result.ok ? "/locked?sent=1" : `/locked?error=${result.reason}`);
}

export async function confirmParentalConsent(form: FormData): Promise<void> {
  const result = await getApp().confirmParentalConsent(
    String(form.get("token") ?? ""),
  );
  redirect(result.ok ? "/parent/confirmed" : `/parent/confirm?error=${result.reason}`);
}

export async function changeStudyChoices(form: FormData): Promise<void> {
  const result = await getApp().changeStudyChoices(await readSessionToken(), {
    specialities: strings(form, "speciality"),
    options: strings(form, "option"),
  });
  redirect(result.ok ? "/settings?saved=1" : `/settings?error=${result.reason}`);
}

/** The display form's one checkbox: ticked or not. */
export async function setDisplayPreference(form: FormData): Promise<void> {
  const result = await getApp().setDisplayPreference(await readSessionToken(), {
    dyslexiaFriendly: form.get("dyslexiaFriendly") === "on",
  });
  if (result.ok) {
    // The layout carries the display: it is rendered again, on every page.
    revalidatePath("/", "layout");
    redirect("/settings?display=saved");
  }
  if (result.reason === "not-signed-in") redirect("/sign-in");
  redirect("/");
}

/**
 * Deletes the student's own account, once they have typed its address
 * again. The session cookie goes with it.
 */
export async function deleteAccount(form: FormData): Promise<void> {
  const result = await getApp().deleteAccount(
    await readSessionToken(),
    String(form.get("confirmation") ?? ""),
  );
  if (result.ok) {
    await clearSessionToken();
    redirect("/?deleted=1");
  }
  if (result.reason === "confirmation-required") {
    redirect("/account?error=confirmation-required");
  }
  // Signed out, or a staff account, which is not deleted from here.
  redirect("/");
}

export async function setRole(form: FormData): Promise<void> {
  const result = await getApp().setRole(
    await readSessionToken(),
    String(form.get("email") ?? ""),
    String(form.get("role") ?? ""),
  );
  if (result.ok) redirect("/admin?done=1");
  redirect(
    result.reason === "forbidden" || result.reason === "not-signed-in"
      ? "/"
      : `/admin?error=${result.reason}`,
  );
}

export async function setReviewSettings(form: FormData): Promise<void> {
  const result = await getApp().setReviewSettings(await readSessionToken(), {
    finalWindowDays: Number(form.get("finalWindowDays")),
  });
  if (result.ok) redirect("/admin?window=saved");
  redirect(result.reason === "invalid-window" ? "/admin?error=invalid-window" : "/");
}

/** Uploads are small JSON files; anything larger is not a programme. */
const MAX_PROGRAMME_BYTES = 2_000_000;

export async function loadProgramme(form: FormData): Promise<void> {
  const file = form.get("document");
  let document: unknown = null;
  if (file instanceof File && file.size <= MAX_PROGRAMME_BYTES) {
    try {
      document = JSON.parse(await file.text());
    } catch {
      document = null;
    }
  }
  const result = await getApp().loadProgramme(await readSessionToken(), document);
  if (result.ok) redirect(`/review/programmes/${result.id}`);
  if (result.reason === "invalid-document") {
    // The problems go by cookie: the page prints nothing from its address.
    await writeProblems(result.problems);
    redirect("/review/programmes?error=invalid-document");
  }
  redirect(
    result.reason === "already-signed-off"
      ? "/review/programmes?error=already-signed-off"
      : "/",
  );
}

export async function saveExamSpecs(form: FormData): Promise<void> {
  const file = form.get("document");
  let document: unknown = null;
  if (file instanceof File && file.size <= MAX_PROGRAMME_BYTES) {
    try {
      document = JSON.parse(await file.text());
    } catch {
      document = null;
    }
  }
  const result = await getApp().saveExamSpecs(await readSessionToken(), document);
  if (result.ok) redirect("/review/programmes?exams=saved");
  if (result.reason !== "invalid-document") redirect("/");
  await writeProblems(result.problems);
  redirect("/review/programmes?error=invalid-exam-specs");
}

export async function signOffProgramme(form: FormData): Promise<void> {
  const id = String(form.get("id") ?? "");
  const result = await getApp().signOffProgramme(await readSessionToken(), id);
  if (result.ok || result.reason === "already-signed-off") {
    redirect(`/review/programmes/${encodeURIComponent(id)}`);
  }
  redirect(
    result.reason === "unreadable-wording" ||
      result.reason === "loaded-by-you" ||
      result.reason === "prerequisite-on-draft"
      ? `/review/programmes/${encodeURIComponent(id)}?error=${result.reason}`
      : "/review/programmes",
  );
}

export async function importItems(form: FormData): Promise<void> {
  const file = form.get("document");
  let document: unknown = null;
  if (file instanceof File && file.size <= MAX_PROGRAMME_BYTES) {
    try {
      document = JSON.parse(await file.text());
    } catch {
      document = null;
    }
  }
  const result = await getApp().importItems(await readSessionToken(), document);
  if (result.ok) {
    const query = new URLSearchParams({
      programme: result.programmeId,
      imported: [result.created, result.revised, result.unchanged].join("-"),
    });
    redirect(`/review/items?${query}`);
  }
  if (result.reason === "invalid-document") {
    await writeProblems(result.problems);
  }
  redirect(
    result.reason === "forbidden" || result.reason === "not-signed-in"
      ? "/"
      : `/review/items?error=${result.reason}`,
  );
}

export async function setNonCommercialPool(form: FormData): Promise<void> {
  const result = await getApp().setNonCommercialPool(await readSessionToken(), {
    enabled: form.get("enabled") === "true",
    clearedByLawyer: form.get("cleared") !== null,
  });
  if (result.ok) redirect("/review/items?pool=1");
  redirect(
    result.reason === "clearance-required"
      ? "/review/items?error=clearance-required"
      : "/",
  );
}

/** A textarea submits CRLF line ends; stored text keeps plain newlines. */
const field = (form: FormData, name: string) =>
  String(form.get(name) ?? "").replace(/\r\n/g, "\n");

const lines = (form: FormData, name: string) =>
  field(form, name)
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);

/** The body an edit form describes. The server checks it against the item. */
function bodyFromForm(form: FormData): unknown {
  const explanation =
    field(form, "explanation").trim() === ""
      ? {}
      : { explanation: field(form, "explanation") };
  switch (form.get("type")) {
    case "recall":
      return { prompt: field(form, "prompt"), answer: field(form, "answer") };
    case "short-answer":
      return {
        prompt: field(form, "prompt"),
        answer: field(form, "answer"),
        accept:
          form.get("acceptKind") === "maths"
            ? { kind: "maths", expected: field(form, "expected").trim() }
            : { kind: "text", answers: lines(form, "answers") },
        ...explanation,
      };
    case "qcm":
      return {
        prompt: field(form, "prompt"),
        choices: lines(form, "choices"),
        // The form numbers the choices from 1.
        correct: Number(field(form, "correct")) - 1,
        ...explanation,
      };
    case "summary":
      return { text: field(form, "text") };
    default:
      try {
        return JSON.parse(field(form, "json"));
      } catch {
        return null;
      }
  }
}

/**
 * Back to the list of items as it was filtered, with the outcome of a
 * decision: a confirmation, or the reason it was refused and on which item.
 */
function backToItems(
  form: FormData,
  outcome: { done: string } | { error: string },
): never {
  const query = new URLSearchParams();
  for (const name of ["programme", "status", "node"]) {
    const value = String(form.get(name) ?? "");
    if (value) query.set(name, value);
  }
  if ("done" in outcome) {
    query.set("done", outcome.done);
  } else {
    query.set("error", outcome.error);
    query.set("item", String(form.get("id") ?? ""));
  }
  redirect(`/review/items?${query}`);
}

const refused = (reason: string) =>
  reason === "forbidden" || reason === "not-signed-in";

export async function reviewItem(form: FormData): Promise<void> {
  const id = String(form.get("id") ?? "");
  const action = String(form.get("decision") ?? "");
  // The version the reviewer had on screen.
  const version = Number(form.get("version"));
  const result = await getApp().reviewItem(
    await readSessionToken(),
    id,
    action === "edit"
      ? {
          action,
          version,
          confirmDuplicate: form.get("confirmDuplicate") !== null,
          body: bodyFromForm(form),
          source: field(form, "source"),
          licence: field(form, "licence"),
          attribution: field(form, "attribution"),
          pool: field(form, "pool"),
        }
      : action === "reject"
        ? { action, version, reason: field(form, "reason") }
        : // Anything else is for the server to refuse.
          ({
            action,
            version,
            confirmDuplicate: form.get("confirmDuplicate") !== null,
          } as { action: "approve"; version: number; confirmDuplicate: boolean }),
  );
  if (result.ok) {
    backToItems(form, { done: action === "edit" ? "edited" : result.status });
  }
  if (refused(result.reason)) redirect("/");
  if (result.reason === "invalid-item") await writeProblems(result.problems);
  if (result.reason === "held-by-checks") {
    await writeProblems(result.findings.map(findingText));
  }
  backToItems(form, { error: result.reason });
}

/** Runs the automated checks again: on one item, or on a programme's drafts. */
export async function rerunItemChecks(form: FormData): Promise<void> {
  const id = String(form.get("id") ?? "");
  const result = await getApp().rerunItemChecks(
    await readSessionToken(),
    id ? { itemId: id } : { programmeId: String(form.get("programme") ?? "") },
  );
  if (result.ok) backToItems(form, { done: "rechecked" });
  if (refused(result.reason)) redirect("/");
  backToItems(form, { error: result.reason });
}

export async function withdrawItem(form: FormData): Promise<void> {
  const result = await getApp().withdrawItem(
    await readSessionToken(),
    String(form.get("id") ?? ""),
    field(form, "reason"),
  );
  if (result.ok) backToItems(form, { done: "withdrawn" });
  if (refused(result.reason)) redirect("/");
  backToItems(form, { error: result.reason });
}

export async function reinstateItem(form: FormData): Promise<void> {
  const result = await getApp().reinstateItem(
    await readSessionToken(),
    String(form.get("id") ?? ""),
  );
  if (result.ok) backToItems(form, { done: "reinstated" });
  if (refused(result.reason)) redirect("/");
  backToItems(form, { error: result.reason });
}

/** The practice page of the node the form was shown on. */
const practicePath = (form: FormData) =>
  `/practice/${encodeURIComponent(String(form.get("code") ?? ""))}`;

/**
 * The page the form was shown on: the Today session, the targeted set of a
 * subject, or the practice page of a node. A flag or one path segment, never
 * a path taken from the form.
 */
const answeringPath = (form: FormData) =>
  form.get("today")
    ? "/today"
    : form.get("set")
      ? `/errors/set/${encodeURIComponent(String(form.get("set")))}`
      : practicePath(form);

/** Back to the attempt the form was about, with the reason it was refused. */
function backToAttempt(form: FormData, error?: string): never {
  const query = new URLSearchParams({ attempt: String(form.get("attempt") ?? "") });
  if (form.get("again") && !form.get("today") && !form.get("set")) {
    query.set("again", "1");
  }
  if (error) query.set("error", error);
  redirect(`${answeringPath(form)}?${query}`);
}

export async function stateConfidence(form: FormData): Promise<void> {
  const result = await getApp().stateConfidence(
    await readSessionToken(),
    String(form.get("attempt") ?? ""),
    Number(form.get("confidence")),
  );
  if (result.ok || result.reason === "already-stated") backToAttempt(form);
  if (result.reason === "not-signed-in" || result.reason === "not-active") redirect("/");
  if (result.reason === "not-found") redirect(answeringPath(form));
  backToAttempt(form, result.reason);
}

/**
 * Reports an item as wrong or unclear. The outcome comes back as the form's
 * state: the page stays as it is, even when the flag pulls the item.
 */
export async function flagItem(_previous: FlagState, form: FormData): Promise<FlagState> {
  const reason = String(form.get("reason") ?? "");
  const result = await getApp().flagItem(
    await readSessionToken(),
    String(form.get("item") ?? ""),
    reason,
  );
  // Recorded now or earlier: either way the student's flag is in.
  if (result.ok || result.reason === "already-flagged") {
    return { done: true, error: null, reason: "" };
  }
  if (result.reason === "not-signed-in" || result.reason === "not-active") redirect("/");
  return { done: false, error: result.reason, reason };
}

/** Records the cause the student gives to their wrong answer. */
export async function chooseErrorType(form: FormData): Promise<void> {
  const result = await getApp().setErrorType(
    await readSessionToken(),
    String(form.get("event") ?? ""),
    String(form.get("type") ?? ""),
  );
  if (!result.ok && (result.reason === "not-signed-in" || result.reason === "not-active")) {
    redirect("/");
  }
  // Recorded or not, the attempt's page shows the entry as it stands.
  backToAttempt(form);
}

/** The answer a practice form describes. The server checks it against the item. */
function answerFromForm(form: FormData): unknown {
  const knewIt = form.get("knewIt");
  if (knewIt !== null) {
    return { knewIt: knewIt === "yes" ? true : knewIt === "no" ? false : null };
  }
  const key = form.get("key");
  if (key !== null) return { key: String(key) };
  return { text: String(form.get("text") ?? "") };
}

export async function submitAnswer(form: FormData): Promise<void> {
  const result = await getApp().submitAnswer(
    await readSessionToken(),
    String(form.get("attempt") ?? ""),
    answerFromForm(form),
  );
  // Graded now or earlier: the attempt's page shows the feedback.
  if (result.ok || result.reason === "already-answered") backToAttempt(form);
  if (result.reason === "not-signed-in" || result.reason === "not-active") redirect("/");
  if (result.reason === "not-found") redirect(answeringPath(form));
  backToAttempt(form, result.reason);
}

/**
 * The maths answer form keeps its field when the answer is refused: the
 * reason comes back as the form's state instead of a redirect.
 */
export async function submitMathsAnswer(
  _previous: MathsAnswerState,
  form: FormData,
): Promise<MathsAnswerState> {
  const result = await getApp().submitAnswer(
    await readSessionToken(),
    String(form.get("attempt") ?? ""),
    { text: String(form.get("text") ?? "") },
  );
  if (result.ok || result.reason === "already-answered") backToAttempt(form);
  if (result.reason === "not-signed-in" || result.reason === "not-active") redirect("/");
  if (result.reason === "not-found") redirect(answeringPath(form));
  return { error: result.reason };
}

/** The page of the chain attempt the form was shown on. */
function backToChain(form: FormData): never {
  const item = encodeURIComponent(String(form.get("item") ?? ""));
  const chain = encodeURIComponent(String(form.get("chain") ?? ""));
  redirect(`/chain/${item}?attempt=${chain}`);
}

/** Starts a chain, or takes up the one that is open: the student's own act. */
export async function startChain(form: FormData): Promise<void> {
  const item = String(form.get("item") ?? "");
  const result = await getApp().startChain(await readSessionToken(), item);
  if (result.ok) {
    redirect(
      `/chain/${encodeURIComponent(item)}?attempt=${encodeURIComponent(result.chainAttemptId)}`,
    );
  }
  if (result.reason === "not-signed-in" || result.reason === "not-active") redirect("/");
  // The page says why the chain cannot be started.
  redirect(`/chain/${encodeURIComponent(item)}`);
}

/** Leaves the worked example, or the half-worked one once it is complete. */
export async function advanceChain(form: FormData): Promise<void> {
  const result = await getApp().advanceChain(
    await readSessionToken(),
    String(form.get("chain") ?? ""),
  );
  if (!result.ok) {
    if (result.reason === "not-signed-in" || result.reason === "not-active") redirect("/");
    if (result.reason === "not-found") redirect("/programme");
  }
  // Moved now or earlier: the chain's page shows where it stands.
  backToChain(form);
}

/**
 * Checks a proposed step. An accepted step sends the page back to the chain
 * as it now stands; a wrong one, or one the checker could not judge, comes
 * back as the form's state, so that the field keeps what was typed.
 */
export async function proposeChainStep(
  previous: ProposalState,
  form: FormData,
): Promise<ProposalState> {
  const result = await getApp().proposeStep(
    await readSessionToken(),
    String(form.get("chain") ?? ""),
    String(form.get("text") ?? ""),
  );
  if (result.ok) {
    if (result.accepted) backToChain(form);
    return {
      error: null,
      wrongStep: result.firstWrongStep.step + 1,
      canReveal: result.canReveal,
    };
  }
  if (result.reason === "not-signed-in" || result.reason === "not-active") redirect("/");
  if (result.reason === "not-found") redirect("/programme");
  // The chain moved on from another tab: show it as it stands.
  if (result.reason === "nothing-to-propose" || result.reason === "out-of-date") {
    backToChain(form);
  }
  return { ...previous, error: result.reason, wrongStep: null };
}

/** Shows the current step, once two proposals on it were wrong. */
export async function revealChainStep(form: FormData): Promise<void> {
  const result = await getApp().revealStep(
    await readSessionToken(),
    String(form.get("chain") ?? ""),
  );
  if (!result.ok) {
    if (result.reason === "not-signed-in" || result.reason === "not-active") redirect("/");
    if (result.reason === "not-found") redirect("/programme");
  }
  backToChain(form);
}

/**
 * Starts the Today session: the student's own act, from a button. With
 * `another`, a further session on a day when one was already ended.
 */
export async function startToday(form: FormData): Promise<void> {
  const result = await getApp().startToday(await readSessionToken(), {
    another: form.get("another") === "1",
  });
  if (result.ok || result.reason === "done-today") redirect("/today");
  if (result.reason === "not-signed-in" || result.reason === "not-active") redirect("/");
  redirect(`/today?error=${result.reason}`);
}

/**
 * Saves the closing reflection of the Today session. A refusal comes back as
 * the form's state, with what was typed, instead of a redirect.
 */
export async function saveReflection(
  _previous: ReflectionState,
  form: FormData,
): Promise<ReflectionState> {
  const hardest = String(form.get("hardest") ?? "");
  const next = String(form.get("next") ?? "");
  const result = await getApp().saveReflection(await readSessionToken(), { hardest, next });
  if (result.ok) redirect("/today");
  if (result.reason === "not-signed-in" || result.reason === "not-active") redirect("/");
  if (result.reason === "no-session" || result.reason === "steps-remaining") {
    redirect("/today");
  }
  return { error: result.reason, hardest, next };
}

/** Ends the Today session early, once its opening recall is done. */
export async function endToday(): Promise<void> {
  const result = await getApp().endToday(await readSessionToken());
  if (!result.ok && (result.reason === "not-signed-in" || result.reason === "not-active")) {
    redirect("/");
  }
  redirect("/today");
}

/** Starts this week's checkpoint, or takes up the open one: the student's own act. */
export async function startCheckpoint(): Promise<void> {
  const result = await getApp().startCheckpoint(await readSessionToken());
  if (result.ok) redirect("/checkpoint");
  if (result.reason === "not-signed-in" || result.reason === "not-active") redirect("/");
  redirect(`/checkpoint?error=${result.reason}`);
}

/**
 * Answers one question of the open checkpoint. Nothing says whether the
 * answer was right: the next question comes, or the result once all are
 * answered.
 */
export async function answerCheckpoint(form: FormData): Promise<void> {
  const key = form.get("key");
  const result = await getApp().answerCheckpointItem(
    await readSessionToken(),
    positionFrom(form.get("position")),
    key !== null ? { key: String(key) } : { text: String(form.get("text") ?? "") },
  );
  if (result.ok) {
    redirect(result.finished ? `/checkpoint/${result.checkpointId}` : "/checkpoint");
  }
  if (result.reason === "not-signed-in" || result.reason === "not-active") redirect("/");
  // Over, or answered already: the page shows where things stand.
  if (
    result.reason === "no-checkpoint" ||
    result.reason === "not-found" ||
    result.reason === "already-answered"
  ) {
    redirect("/checkpoint");
  }
  redirect(`/checkpoint?error=${result.reason}`);
}

/**
 * The maths answer form of a checkpoint keeps its field when the answer
 * cannot be checked: the reason comes back as the form's state.
 */
export async function answerCheckpointMaths(
  _previous: CheckpointMathsState,
  form: FormData,
): Promise<CheckpointMathsState> {
  const result = await getApp().answerCheckpointItem(
    await readSessionToken(),
    positionFrom(form.get("position")),
    { text: String(form.get("text") ?? "") },
  );
  if (result.ok) {
    redirect(result.finished ? `/checkpoint/${result.checkpointId}` : "/checkpoint");
  }
  if (result.reason === "not-signed-in" || result.reason === "not-active") redirect("/");
  if (
    result.reason === "no-checkpoint" ||
    result.reason === "not-found" ||
    result.reason === "already-answered"
  ) {
    redirect("/checkpoint");
  }
  return { error: result.reason };
}

/** Ends the open checkpoint as it stands: what is unanswered counts as wrong. */
export async function finishCheckpoint(): Promise<void> {
  const result = await getApp().finishCheckpoint(await readSessionToken());
  if (result.ok) redirect(`/checkpoint/${result.checkpointId}`);
  if (result.reason === "not-signed-in" || result.reason === "not-active") redirect("/");
  redirect("/checkpoint");
}

/**
 * Sends a message to the tutor without JavaScript: the reply is awaited
 * whole, then the page of the conversation shows it. With JavaScript the
 * form streams through `/api/tutor` instead; both call the same operation.
 */
export async function askTutor(form: FormData): Promise<void> {
  const text = (name: string) => {
    const value = form.get(name);
    return typeof value === "string" && value !== "" ? value : undefined;
  };
  const back = new URLSearchParams();
  for (const name of ["attempt", "chain", "from", "code"]) {
    const value = text(name);
    if (value !== undefined) back.set(name, value);
  }
  const conversation = text("conversation");
  const asked = await getApp().askTutor(await readSessionToken(), {
    message: text("message"),
    conversationId: conversation,
    attemptId: text("attempt"),
    chainAttemptId: text("chain"),
  });
  if (!asked.ok) {
    if (asked.reason === "not-signed-in") redirect("/sign-in");
    if (asked.reason === "not-active") redirect("/");
    if (conversation !== undefined) back.set("conversation", conversation);
    back.set("error", asked.reason);
    redirect(`/tutor?${back}`);
  }
  const outcome = await asked.done;
  if (!outcome.ok) {
    if (conversation !== undefined) back.set("conversation", conversation);
    back.set("error", outcome.reason);
    redirect(`/tutor?${back}`);
  }
  back.delete("attempt");
  back.delete("chain");
  back.set("conversation", outcome.conversationId);
  redirect(`/tutor?${back}`);
}

/**
 * Reports a tutor reply as wrong or harmful. The outcome comes back as the
 * form's state: the conversation stays on screen.
 */
export async function flagTutorReply(
  _previous: ReplyFlagState,
  form: FormData,
): Promise<ReplyFlagState> {
  const reason = String(form.get("reason") ?? "");
  const result = await getApp().flagTutorReply(
    await readSessionToken(),
    String(form.get("message") ?? ""),
    { kind: String(form.get("kind") ?? ""), reason },
  );
  if (result.ok || result.reason === "already-flagged") {
    return { done: true, error: null, reason: "" };
  }
  if (result.reason === "not-signed-in" || result.reason === "not-active") redirect("/");
  return { done: false, error: result.reason, reason };
}

/** Marks a reported tutor reply as dealt with. */
export async function resolveTutorFlag(form: FormData): Promise<void> {
  const result = await getApp().resolveTutorFlag(
    await readSessionToken(),
    String(form.get("flag") ?? ""),
  );
  if (!result.ok && result.reason !== "not-found") redirect("/");
  redirect("/review/tutor?done=1");
}

/** Records the summary of an evaluation run from the report file the harness wrote. */
export async function recordEvaluationRun(form: FormData): Promise<void> {
  const file = form.get("report");
  let report: unknown = null;
  if (file instanceof File && file.size <= MAX_PROGRAMME_BYTES) {
    try {
      report = JSON.parse(await file.text());
    } catch {
      report = null;
    }
  }
  const result = await getApp().recordEvaluationRun(await readSessionToken(), report);
  if (result.ok) redirect("/admin/evaluation?done=1");
  if (result.reason !== "invalid-report") redirect("/");
  // Codes from a fixed list, which the page maps to its own words.
  const query = new URLSearchParams({
    error: "invalid-report",
    problems: result.problems.join(","),
  });
  redirect(`/admin/evaluation?${query}`);
}

/** Saves the usage caps and the monthly spend ceiling. An empty ceiling unsets it. */
export async function setUsageSettings(form: FormData): Promise<void> {
  const ceiling = String(form.get("monthlyCeilingEuros") ?? "").trim();
  const result = await getApp().setUsageSettings(await readSessionToken(), {
    tutorMessagesPerDay: Number(form.get("tutorMessagesPerDay")),
    essayFeedbackPerWeek: Number(form.get("essayFeedbackPerWeek")),
    grandOralPerWeek: Number(form.get("grandOralPerWeek")),
    monthlyCeilingEuros: ceiling === "" ? null : Number(ceiling.replace(",", ".")),
  });
  if (result.ok) redirect("/admin?usage=saved");
  redirect(
    result.reason === "forbidden" || result.reason === "not-signed-in"
      ? "/"
      : `/admin?error=${result.reason}`,
  );
}

/** Opens sign-up to everyone, or puts it back to invitation only. */
export async function setSignUpMode(form: FormData): Promise<void> {
  const result = await getApp().setSignUpMode(
    await readSessionToken(),
    String(form.get("mode") ?? ""),
  );
  if (result.ok) redirect("/admin?signUp=saved");
  redirect(
    result.reason === "forbidden" || result.reason === "not-signed-in"
      ? "/"
      : `/admin?error=${result.reason}`,
  );
}

/** Admits one waitlisted account, or all of them. */
export async function admitWaitlisted(form: FormData): Promise<void> {
  const result = await getApp().admitWaitlisted(
    await readSessionToken(),
    form.get("all") ? { all: true } : { email: String(form.get("email") ?? "") },
  );
  if (result.ok) {
    redirect(`/admin?admitted=${result.admitted}&unsent=${result.notEmailed.length}`);
  }
  redirect(result.reason === "not-found" ? "/admin?error=not-waiting" : "/");
}

/** Saves a new draft of the wording for a student in distress. */
export async function editDistressWording(form: FormData): Promise<void> {
  const result = await getApp().editDistressWording(
    await readSessionToken(),
    String(form.get("content") ?? ""),
  );
  if (result.ok) redirect("/review/distress?done=edited");
  redirect(
    result.reason === "forbidden" || result.reason === "not-signed-in"
      ? "/"
      : `/review/distress?error=${result.reason}`,
  );
}

/** Approves the pending wording the reviewer has read. */
export async function approveDistressWording(form: FormData): Promise<void> {
  const result = await getApp().approveDistressWording(
    await readSessionToken(),
    Number(form.get("version")),
  );
  if (result.ok) redirect("/review/distress?done=approved");
  redirect(
    result.reason === "forbidden" || result.reason === "not-signed-in"
      ? "/"
      : `/review/distress?error=${result.reason}`,
  );
}
