import type { Sql } from "postgres";
import type { Option, Speciality } from "./catalogue.ts";
import { accountDataOperations } from "./account-data.ts";
import { chainOperations } from "./chains.ts";
import { checkpointOperations } from "./checkpoint.ts";
import { contentOperations } from "./content.ts";
import { dashboardOperations } from "./dashboard.ts";
import { displayOperations } from "./display.ts";
import { tokenUsageOperations } from "./token-usage.ts";
import { distressOperations } from "./distress.ts";
import { errorOperations } from "./errors.ts";
import { evaluationOperations } from "./evaluation/runs.ts";
import { examSpecOperations } from "./exam-spec.ts";
import { flagOperations } from "./flags.ts";
import { healthOperations } from "./health.ts";
import { coverageOperations } from "./coverage.ts";
import { itemCheckOperations } from "./item-checks.ts";
import { learnerOperations } from "./learner.ts";
import type {
  Clock,
  EmailSender,
  MathsChecker,
  ModelPurpose,
  ModelTier,
  TutorModel,
} from "./ports.ts";
import { practiceOperations } from "./practice.ts";
import { profileOperations } from "./profile.ts";
import { reviewOperations } from "./reviews.ts";
import { programmeOperations } from "./programme.ts";
import { roleOperations } from "./roles.ts";
import { signInOperations } from "./sign-in.ts";
import { todayOperations } from "./today.ts";
import { tutorOperations } from "./tutor.ts";
import { usageOperations } from "./usage.ts";

export type AppDeps = {
  sql: Sql;
  email: EmailSender;
  clock: Clock;
  mathsChecker: MathsChecker;
  /** The AI model behind the tutor. Only the model gateway calls it. */
  tutorModel: TutorModel;
  /** Origin of the site, used to build links in emails. */
  baseUrl: string;
  /**
   * The address that becomes admin when it signs in while no admin exists.
   * Set at deployment.
   */
  firstAdminEmail?: string;
  /**
   * `off` lifts the limits on sign-in links and parent emails: for the
   * browser tests only, which sign the same address in many times. The
   * runtime refuses it in production. On when unset.
   */
  sendLimits?: "on" | "off";
  /**
   * The address students and parents write to: in the parent's email.
   * Required in production (see `runtime.ts`); a placeholder when unset.
   */
  contactEmail?: string;
};

/**
 * The application's server interface. Pages and server actions call these
 * operations, and so do the tests.
 */
export type App = {
  /** Emails a single-use sign-in link to the address. */
  requestSignInLink(email: string): Promise<RequestLinkResult>;
  /**
   * Exchanges the token from a sign-in link for a session. Creates the
   * account the first time an address signs in.
   */
  signInWithLink(token: string): Promise<SignInResult>;
  /** The account a session token belongs to, or null when it is not valid. */
  currentAccount(sessionToken: string | undefined): Promise<Account | null>;
  /** Ends the session. Unknown tokens are ignored. */
  signOut(sessionToken: string): Promise<void>;
  /**
   * Everything the app holds on the caller's own account, as plain data
   * that serialises to JSON: the profile, the learning events, the error
   * log, the sessions and their reflections, the tutor conversations still
   * stored, the checkpoints, the flags sent, the display preference, and the
   * rest. Any signed-in account may ask, whatever its status. It holds
   * nothing of another account and no answer key: of each item, only the
   * question the student was shown and what they answered. A checkpoint
   * still open has no learning event yet.
   */
  exportMyData(
    sessionToken: string | undefined,
  ): Promise<{ ok: true; data: DataExport } | { ok: false; reason: "not-signed-in" }>;
  /**
   * Deletes the caller's account and every record tied to it, at once and
   * for good, whatever its status. `confirmation` is the account's own
   * address, typed again.
   * The address can then sign up as a new account, which starts from
   * nothing. What the AI cost stays in the month's spend, tied to no one.
   * An account that holds a staff role is refused: an admin first takes
   * the role away, and what it reviewed keeps its name.
   */
  deleteAccount(
    sessionToken: string | undefined,
    confirmation: string,
  ): Promise<DeleteAccountResult>;

  /**
   * Records the sign-up profile. A student under 15 must name a parent, who
   * receives a confirmation email; the account stays locked until then.
   */
  completeProfile(
    sessionToken: string | undefined,
    input: ProfileInput,
  ): Promise<CompleteProfileResult>;
  /** The parent's confirmation. Unlocks the account; safe to repeat. */
  confirmParentalConsent(token: string): Promise<ParentalConsentResult>;
  /**
   * Lets a locked student correct the parent's address. Sends a new
   * confirmation email and cancels the earlier link.
   */
  changeParentEmail(
    sessionToken: string | undefined,
    parentEmail: string,
  ): Promise<ChangeParentEmailResult>;
  /** Corrects the spécialités and options, from settings. */
  changeStudyChoices(
    sessionToken: string | undefined,
    choices: { specialities: string[]; options: string[] },
  ): Promise<ChangeStudyChoicesResult>;

  /** Admin only. Grants or revokes a role on an existing account. */
  setRole(
    sessionToken: string | undefined,
    email: string,
    role: string,
  ): Promise<SetRoleResult>;
  /** Admin only. Every reviewer and admin. */
  listStaff(
    sessionToken: string | undefined,
  ): Promise<
    { ok: true; staff: { email: string; role: Role }[] } | AdminRefusal
  >;
  /** Admin only. Every role change, newest first. */
  roleHistory(
    sessionToken: string | undefined,
  ): Promise<{ ok: true; changes: RoleChange[] } | AdminRefusal>;

  /**
   * Admin only. Loads a parsed official programme as a draft, replacing an
   * earlier draft with the same key. A signed-off version cannot be replaced.
   */
  loadProgramme(
    sessionToken: string | undefined,
    document: unknown,
  ): Promise<LoadProgrammeResult>;
  /** Reviewer or admin. Every programme version, drafts included. */
  listProgrammes(
    sessionToken: string | undefined,
  ): Promise<{ ok: true; programmes: ProgrammeSummary[] } | AdminRefusal>;
  /**
   * One version with its tree, for staff and for active students with a
   * profile: an account that is waitlisted, locked, or without a profile
   * reads nothing. Students cannot see a draft.
   */
  getProgramme(
    sessionToken: string | undefined,
    id: string,
  ): Promise<
    | { ok: true; programme: Programme }
    | { ok: false; reason: "not-signed-in" | "not-active" | "not-found" }
  >;
  /**
   * The official programmes an active student follows: one signed-off
   * version per subject, chosen by bac session and declared choices.
   */
  programmeMap(
    sessionToken: string | undefined,
  ): Promise<
    | { ok: true; subjects: Programme[] }
    | { ok: false; reason: "not-signed-in" | "not-active" }
  >;
  /**
   * Reviewer or admin. Declares the tree checked against the official text;
   * the version leaves draft and its wording is fixed from then on.
   */
  signOffProgramme(
    sessionToken: string | undefined,
    id: string,
  ): Promise<SignOffResult>;
  /**
   * Admin only. Names the last school year a programme applies to, once a
   * newer text replaces it; it is retired when that year ends.
   */
  closeProgramme(
    sessionToken: string | undefined,
    id: string,
    lastSchoolYear: number,
  ): Promise<
    | { ok: true }
    | AdminRefusal
    | { ok: false; reason: "not-found" | "invalid-year" }
  >;
  /**
   * Admin only. Imports a batch of drafted items for one signed-off
   * programme. All or nothing. A new ref becomes an item at version 1,
   * pending; a known ref whose content matches none of its versions gains a
   * pending version; one that matches any of them is left alone.
   */
  importItems(
    sessionToken: string | undefined,
    document: unknown,
  ): Promise<ImportItemsResult>;
  /**
   * Reviewer or admin. The items of one programme version with their latest
   * version and the official wording of their nodes.
   */
  listItems(
    sessionToken: string | undefined,
    filter: ItemFilter,
  ): Promise<{ ok: true; items: ReviewItem[] } | AdminRefusal>;
  /**
   * Reviewer or admin. Approves or rejects the latest version when it is
   * pending, or edits the item: an edit adds a version approved by its
   * author. The decision names the version the reviewer read; it is refused
   * when a newer one has arrived since. Approving or editing reinstates a
   * withdrawn item.
   *
   * A version the maths check has failed is held: it is not approved, and an
   * edit that fails the check is refused. A version whose checks have not
   * finished is not approved either. A version that repeats, word for word,
   * another item of its chapter that is in circulation or waiting is
   * approved only with `confirmDuplicate`, and so is an edit that makes it
   * one. An approval goes through when the maths checker gave no verdict;
   * an edit, which is approved as it is stored, does not.
   */
  reviewItem(
    sessionToken: string | undefined,
    itemId: string,
    decision: ReviewDecision,
  ): Promise<ReviewItemResult>;
  /**
   * Reviewer or admin. Pulls an item that has an approved version: it is
   * served to no one until reinstated.
   */
  withdrawItem(
    sessionToken: string | undefined,
    itemId: string,
    reason: string,
  ): Promise<
    | { ok: true }
    | AdminRefusal
    | {
        ok: false;
        reason:
          | "not-found"
          | "reason-required"
          | "not-approved"
          | "already-withdrawn";
      }
  >;
  /** Reviewer or admin. Puts a withdrawn item back in circulation. */
  reinstateItem(
    sessionToken: string | undefined,
    itemId: string,
  ): Promise<
    | { ok: true }
    | AdminRefusal
    | { ok: false; reason: "not-found" | "not-withdrawn" }
  >;
  /**
   * Reviewer or admin. Runs the automated checks again and stores what they
   * find: on the latest version of one item, or on every draft of a
   * programme still waiting for review that no check has settled. A verdict
   * once given stands when the maths checker gives none on the new run. A
   * failed verdict on the version students receive pulls the item.
   */
  rerunItemChecks(
    sessionToken: string | undefined,
    target: { itemId: string } | { programmeId: string },
  ): Promise<
    | { ok: true; checked: number }
    | AdminRefusal
    | { ok: false; reason: "not-found" }
  >;
  /**
   * Reviewer or admin. For each chapter of a programme, the approved items
   * in circulation against the content targets, and whether the
   * content-coverage gate passes: every chapter meets every target.
   */
  coverageReport(
    sessionToken: string | undefined,
    programmeId: string,
  ): Promise<
    | { ok: true; report: CoverageReport }
    | AdminRefusal
    | { ok: false; reason: "not-found" }
  >;
  /** Reviewer or admin. Every version of an item, oldest first. */
  itemHistory(
    sessionToken: string | undefined,
    itemId: string,
  ): Promise<
    | {
        ok: true;
        ref: string;
        type: ItemType;
        withdrawn: Withdrawal | null;
        versions: ItemVersion[];
      }
    | AdminRefusal
    | { ok: false; reason: "not-found" }
  >;
  /**
   * The approved items an active student may practise on a node of their
   * programme, or on any node beneath it, without the answers.
   */
  practiceItems(
    sessionToken: string | undefined,
    nodeCode: string,
  ): Promise<
    | { ok: true; items: PracticeItem[] }
    | { ok: false; reason: "not-signed-in" | "not-active" | "unknown-node" }
  >;
  /**
   * Admin only. Opens or closes the non-commercial pool to students. Opening
   * it requires the statement that a lawyer has cleared it.
   */
  setNonCommercialPool(
    sessionToken: string | undefined,
    change: { enabled: boolean; clearedByLawyer?: boolean },
  ): Promise<
    { ok: true } | AdminRefusal | { ok: false; reason: "clearance-required" }
  >;
  /**
   * Reviewer or admin. Whether the non-commercial pool is served, and who
   * last switched it.
   */
  nonCommercialPool(
    sessionToken: string | undefined,
  ): Promise<
    | {
        ok: true;
        enabled: boolean;
        /** Null while the switch has never been touched. */
        changedBy: string | null;
        changedAt: Date | null;
      }
    | AdminRefusal
  >;

  /**
   * The codes of the nodes an active student can practise: those with, on
   * them or beneath them, at least one item `startAttempt` would accept.
   */
  practiceNodes(
    sessionToken: string | undefined,
  ): Promise<{ ok: true; codes: string[] } | StudentRefusal>;
  /**
   * Opens an attempt on one item, which must be one `practiceItems` would
   * serve this student now and of a type answered here: recall, short
   * answer, or QCM. The attempt records the version served.
   */
  startAttempt(
    sessionToken: string | undefined,
    itemId: string,
  ): Promise<StartAttemptResult>;
  /**
   * Opens an attempt on the first item under a node that the student has
   * not answered today (Paris time), in the order `practiceItems` lists
   * them. With `again`, once all are answered, on the one answered longest
   * ago.
   */
  startNextAttempt(
    sessionToken: string | undefined,
    nodeCode: string,
    options?: { again?: boolean },
  ): Promise<
    | Extract<StartAttemptResult, { ok: true }>
    | StudentRefusal
    | {
        ok: false;
        reason:
          | "unknown-node"
          | "nothing-to-practise"
          | "all-answered-today"
          /** A prerequisite of the node is not yet solid. */
          | "locked";
      }
  >;
  /**
   * Records how sure the student is, from 1 "je ne sais pas" to 4 "certain".
   * Stated once, before answering. A recall item is self-graded: stating
   * confidence reveals its answer.
   */
  stateConfidence(
    sessionToken: string | undefined,
    attemptId: string,
    confidence: number,
  ): Promise<
    | { ok: true; revealed: string | null }
    | StudentRefusal
    | {
        ok: false;
        reason:
          | "not-found"
          | "invalid-confidence"
          | "already-stated"
          /** A checkpoint is open: nothing is revealed until it is over. */
          | "checkpoint-open";
      }
  >;
  /**
   * Grades the answer, closes the attempt, and records one learning event.
   * The shape of the answer follows the item: `{ knewIt }` for recall,
   * `{ key }` for a QCM, `{ text }` for a short answer. When the maths
   * checker gives no verdict, nothing is recorded and the attempt stays open.
   */
  submitAnswer(
    sessionToken: string | undefined,
    attemptId: string,
    answer: unknown,
  ): Promise<SubmitAnswerResult>;
  /**
   * One of the caller's own attempts, as far as it has gone. Refused while
   * a checkpoint is open: it may show an answer or a correction.
   */
  attempt(
    sessionToken: string | undefined,
    attemptId: string,
  ): Promise<
    | { ok: true; attempt: AttemptView }
    | StudentRefusal
    | { ok: false; reason: "not-found" | "checkpoint-open" }
  >;
  /**
   * The caller's own learning events, newest first. A checkpoint's are
   * written when it closes.
   */
  myLearningEvents(
    sessionToken: string | undefined,
  ): Promise<{ ok: true; events: LearningEvent[] } | StudentRefusal>;

  /**
   * Reports an item as wrong or unclear, with a reason of 3 to 500
   * characters. The student must have been served the item, by an attempt or
   * a chain attempt, and the gate must still serve it to them. The flag is on
   * the version they were last served: one per student and version, and
   * ten items a day at most (Paris time). Control characters and characters
   * that reorder text are dropped from the reason. The item is pulled from
   * circulation once three students have flagged the version being served
   * since it was approved or, if a reviewer reinstated it, since then.
   */
  flagItem(
    sessionToken: string | undefined,
    itemId: string,
    reason: string,
  ): Promise<
    | { ok: true }
    | StudentRefusal
    | {
        ok: false;
        reason: "not-found" | "invalid-reason" | "already-flagged" | "too-many-flags";
      }
  >;
  /**
   * Reviewer or admin. The flags of an item, by version, the newest version
   * first: the reason and the date of each, never who sent it.
   */
  itemFlags(
    sessionToken: string | undefined,
    itemId: string,
  ): Promise<
    | {
        ok: true;
        versions: {
          version: number;
          count: number;
          /** Oldest first. */
          flags: { reason: string; at: Date }[];
        }[];
      }
    | AdminRefusal
    | { ok: false; reason: "not-found" }
  >;
  /**
   * Reviewer or admin. The items pulled by their flags and not yet dealt
   * with, across programmes, the oldest pull first, each with the flags on
   * the version that was served. An item leaves the queue when it is
   * reinstated or a new version is approved.
   */
  flagQueue(
    sessionToken: string | undefined,
  ): Promise<{ ok: true; items: PulledItem[] } | AdminRefusal>;
  /**
   * Reviewer or admin. The flag rate. An item is served when it has at
   * least one graded event, an answer or a completed chain: an item that was
   * only opened does not count. An item is flagged when it is served and has
   * at least one flag. With `since`, only the events and the flags from
   * that instant on are read, so that the rate can be followed per period.
   */
  flagStats(
    sessionToken: string | undefined,
    options?: { since?: Date },
  ): Promise<
    | {
        ok: true;
        itemsServed: number;
        itemsFlagged: number;
        /** From 0 to 1; null while nothing was served. */
        share: number | null;
      }
    | AdminRefusal
    | { ok: false; reason: "invalid-since" }
  >;

  /**
   * Changes the type of one of the caller's own wrong answers in their error
   * log. An answer that was correct has no entry to change.
   */
  setErrorType(
    sessionToken: string | undefined,
    eventId: string,
    type: string,
  ): Promise<
    | { ok: true }
    | StudentRefusal
    | { ok: false; reason: "not-found" | "invalid-type" }
  >;
  /**
   * The caller's error log: for each subject, the error types by how often
   * they occur, the most frequent first and ties in the order of the seven
   * types; and the twenty most recent entries, newest first.
   */
  errorLog(sessionToken: string | undefined): Promise<
    | {
        ok: true;
        /** The subject with the most errors first. */
        subjects: {
          subject: string;
          total: number;
          /**
           * Only the types that occurred. `confirmed` counts the entries
           * whose type the student picked; the others still carry the type
           * the app proposed.
           */
          counts: { type: ErrorType; count: number; confirmed: number }[];
        }[];
        recent: ErrorLogEntry[];
      }
    | StudentRefusal
  >;
  /**
   * Up to ten questions against the student's most frequent error type in a
   * subject, among those the gate serves them now and that are answered
   * here: the items tagged to the nodes where that type of error occurred.
   * The items still missed come first, the most recent error first: an item
   * is missed until it is answered correctly after its last error. Then the
   * other items of those nodes that the student has not answered correctly
   * in the last seven days. When the most frequent type has nothing to
   * serve, the set is made for the next type that has. Each item is started
   * with `startAttempt`.
   */
  targetedSet(
    sessionToken: string | undefined,
    subject: string,
  ): Promise<
    | {
        ok: true;
        /** The error type the set is made for. */
        type: ErrorType;
        items: {
          itemId: string;
          nodes: string[];
          /** True when the student made that type of error on this item. */
          missed: boolean;
          /** True once the student has answered it today (Paris time). */
          answeredToday: boolean;
        }[];
      }
    | StudentRefusal
    | {
        ok: false;
        reason:
          | "unknown-subject"
          /** No wrong answer yet in this subject. */
          | "no-errors";
      }
  >;
  /**
   * Stated confidence against results: for each level, the graded answers
   * given at it, how many were correct, and what that says. Only the first
   * answer to an item on a day (Paris time) counts, as for mastery. A
   * completed chain has no confidence and is left out.
   */
  calibration(sessionToken: string | undefined): Promise<
    | {
        ok: true;
        levels: {
          confidence: Confidence;
          answers: number;
          correct: number;
          /** From 0 to 1; null without an answer. */
          share: number | null;
          verdict: CalibrationVerdict;
        }[];
      }
    | StudentRefusal
  >;

  /**
   * The codes of the nodes with, on them or beneath them, at least one
   * worked-example chain `startChain` would accept from this student.
   */
  chainNodes(
    sessionToken: string | undefined,
  ): Promise<{ ok: true; codes: string[] } | StudentRefusal>;
  /**
   * The worked-example chains an active student may start on a node of
   * their programme or beneath it, in the order of their refs.
   */
  chains(
    sessionToken: string | undefined,
    nodeCode: string,
  ): Promise<
    | { ok: true; chains: ChainSummary[] }
    | StudentRefusal
    | { ok: false; reason: "unknown-node" }
  >;
  /**
   * What the page of a chain shows before it is started: its title, the
   * chain attempt the student has open on it, and whether they completed it
   * before. Reads only; refused as `startChain` would be.
   */
  chainIntro(
    sessionToken: string | undefined,
    itemId: string,
  ): Promise<
    | {
        ok: true;
        title: string;
        openChainAttemptId: string | null;
        completed: boolean;
      }
    | Extract<StartChainResult, { ok: false }>
  >;
  /**
   * Opens a chain attempt on a chain item the gate serves this student, on
   * its worked stage, or returns the one they have open as it stands.
   */
  startChain(
    sessionToken: string | undefined,
    itemId: string,
  ): Promise<StartChainResult>;
  /**
   * One of the caller's own chain attempts as far as it has gone: the stages
   * reached, and of each step only what the student was shown or produced.
   */
  chain(
    sessionToken: string | undefined,
    chainAttemptId: string,
  ): Promise<
    | { ok: true; chain: ChainView }
    | StudentRefusal
    | { ok: false; reason: "not-found" | "checkpoint-open" }
  >;
  /**
   * Leaves the worked stage for the half-worked one, or the half-worked one
   * for the solo one once each of its steps is behind.
   */
  advanceChain(
    sessionToken: string | undefined,
    chainAttemptId: string,
  ): Promise<
    | { ok: true; stage: ChainStageKind }
    | StudentRefusal
    | {
        ok: false;
        reason:
          | "not-found"
          | "stage-incomplete"
          | "already-completed"
          | "checkpoint-open";
      }
  >;
  /**
   * Checks a proposal against the current step through the maths checker.
   * Equivalent to it: the step is confirmed. Equivalent to a later step the
   * student must produce in the same stage, among the next two and the
   * last: accepted as a valid shortcut, and the steps skipped are covered.
   * Otherwise the current step is the first wrong one: no correction is
   * given and nothing later is judged. Without a verdict nothing changes.
   *
   * Confirming the last step of the solo stage completes the chain and
   * records its one learning event: correct and unassisted without a wrong
   * proposal; assisted after one or two; incorrect after three or more. A
   * shown step, or an earlier completion of the same item, marks it as done
   * with the solution revealed, which adds nothing to mastery.
   */
  proposeStep(
    sessionToken: string | undefined,
    chainAttemptId: string,
    text: string,
  ): Promise<ProposeStepResult>;
  /**
   * Shows the solution of the current step and moves on, once two proposals
   * on it were wrong. The chain then counts as done with a revealed solution.
   */
  revealStep(
    sessionToken: string | undefined,
    chainAttemptId: string,
  ): Promise<RevealStepResult>;

  /**
   * Where an active student stands on each programme they follow: the state
   * of every node, what is locked and by what, and the countdown to the
   * written exam. Subjects with the highest exam coefficient come first.
   */
  progress(
    sessionToken: string | undefined,
  ): Promise<
    | {
        ok: true;
        /** The bac session the exam specs were read for. */
        sessionYear: number;
        /** How many reviews are due now: as many as `dueItems` lists. */
        reviewsDue: number;
        subjects: SubjectProgress[];
      }
    | StudentRefusal
  >;

  /**
   * Admin only. Saves the exam rules of one or more subjects and sessions,
   * replacing the spec already held for the same session and subject. All
   * or nothing.
   */
  saveExamSpecs(
    sessionToken: string | undefined,
    document: unknown,
  ): Promise<SaveExamSpecsResult>;
  /**
   * The reviews an active student has due now, the oldest first: the items
   * whose date has come and that would still be served to them.
   */
  dueItems(
    sessionToken: string | undefined,
  ): Promise<{ ok: true; items: DueItem[] } | StudentRefusal>;
  /**
   * The student's own review schedule; also what the tests observe. Every
   * item the caller has answered, and no one else's, the soonest due first.
   */
  mySchedule(
    sessionToken: string | undefined,
  ): Promise<{ ok: true; items: ScheduledItem[] } | StudentRefusal>;

  /**
   * Reviewer or admin. The parameters of review scheduling: the days before
   * a written exam in which every item falls due once.
   */
  reviewSettings(
    sessionToken: string | undefined,
  ): Promise<{ ok: true; finalWindowDays: number } | AdminRefusal>;
  /**
   * Admin only. Changes the final window, from 1 to 120 whole days. Every
   * due date follows it from then on, those of earlier answers included.
   */
  setReviewSettings(
    sessionToken: string | undefined,
    change: { finalWindowDays: number },
  ): Promise<
    { ok: true } | AdminRefusal | { ok: false; reason: "invalid-window" }
  >;

  /** Reviewer or admin. Every exam spec, by session then subject. */
  listExamSpecs(
    sessionToken: string | undefined,
  ): Promise<{ ok: true; specs: ExamSpec[] } | AdminRefusal>;

  /**
   * Starts an active student's Today session, or returns the one they have
   * open. The plan is composed once: an opening recall, the due reviews, one
   * new notion, then mixed practice, sized to 15 to 20 minutes.
   *
   * One session a day: once a session was ended today (Paris time), another
   * is composed only with `another`. An open session with steps left that
   * started on an earlier day and has had no graded answer for an hour is
   * abandoned and a new one composed; one that only awaits its reflection
   * is never abandoned.
   */
  startToday(
    sessionToken: string | undefined,
    options?: { another?: boolean },
  ): Promise<StartTodayResult>;
  /**
   * The student's open session as it stands: each step done, skipped, or
   * pending, and an attempt opened on the current one, the first pending
   * step. The server alone decides which question is next. Answers go
   * through `stateConfidence` and `submitAnswer`; a step is done once its
   * item has a graded answer given after the session started.
   *
   * `feedbackFor` names an attempt whose verdict the student has just
   * received. Its feedback is returned only when the attempt is theirs,
   * graded after the session started, and on an item of this session;
   * anything else is ignored.
   *
   * Without an open session: `finished-today` with the summary of the
   * session ended today, or `no-session`.
   */
  today(
    sessionToken: string | undefined,
    options?: { feedbackFor?: string },
  ): Promise<
    | { ok: true; session: TodaySession }
    | StudentRefusal
    /** `checkpoint-open`: the session is not read while a checkpoint is open. */
    | { ok: false; reason: "no-session" | "checkpoint-open" }
    | { ok: false; reason: "finished-today"; summary: PastSession }
  >;
  /**
   * Saves the closing reflection and ends the session, once every step is
   * done or skipped. `hardest` is required; both texts hold 500 characters
   * at most.
   */
  saveReflection(
    sessionToken: string | undefined,
    reflection: { hardest: string; next?: string },
  ): Promise<SaveReflectionResult>;
  /**
   * Ends the open session early, without a reflection. Refused until the
   * opening recall steps are done or skipped.
   */
  endToday(
    sessionToken: string | undefined,
  ): Promise<
    | { ok: true }
    | StudentRefusal
    | { ok: false; reason: "no-session" | "recall-first" }
  >;
  /** The caller's own sessions that are over, newest first. */
  todayHistory(
    sessionToken: string | undefined,
  ): Promise<{ ok: true; sessions: PastSession[] } | StudentRefusal>;

  /**
   * The tutor's one entry point: an active student sends a message and
   * receives the reply as a stream, then its final form. `input` arrives
   * untrusted: `{ message, conversationId?, attemptId?, chainAttemptId? }`.
   * The message holds 1 to 2000 characters once control characters are
   * dropped. `conversationId` continues one of the student's conversations;
   * `attemptId` or `chainAttemptId` names one of their own exercises, and
   * continues the conversation about it when there is one. Anything else in
   * `input` is ignored: the browser decides nothing but these.
   *
   * Before the model is called the server looks up the matching nodes of the
   * programmes the student follows and approved items. The reply that is
   * stored and shown names one of those nodes, or is marked hors programme
   * and ends with a pointer back to the programme: whatever the model wrote.
   * When the model fails, nothing of the exchange is stored.
   *
   * Every message goes through the distress check before any tutoring step.
   * A flagged message gets the approved fixed wording, never a generated
   * reply. The stream carries only what the model wrote: a reply the server
   * wrote itself arrives whole, with the outcome.
   */
  askTutor(
    sessionToken: string | undefined,
    input: unknown,
    /** `signal` cancels the calls to the model when the one who asked has gone away. */
    options?: { signal?: AbortSignal },
  ): Promise<AskTutorResult>;
  /**
   * One of the caller's own conversations, oldest message first: by its id,
   * or by the exercise it is about.
   */
  tutorConversation(
    sessionToken: string | undefined,
    ref: { id: string } | { attemptId: string } | { chainAttemptId: string },
  ): Promise<
    | { ok: true; conversation: TutorConversation }
    | StudentRefusal
    /** `checkpoint-open`: no conversation is read while a checkpoint is open. */
    | { ok: false; reason: "not-found" | "checkpoint-open" }
  >;
  /**
   * Reports one of the caller's own tutor replies as wrong or harmful, with
   * a reason of 3 to 500 characters, cleaned as for `flagItem`. One report
   * per reply.
   */
  flagTutorReply(
    sessionToken: string | undefined,
    messageId: string,
    flag: { kind: string; reason: string },
  ): Promise<
    | { ok: true }
    | StudentRefusal
    | {
        ok: false;
        reason: "not-found" | "invalid-kind" | "invalid-reason" | "already-flagged";
      }
  >;
  /**
   * Reviewer or admin. The reported replies not yet dealt with, harmful
   * ones first, then the oldest first: the reply, the question it answered,
   * and the reason. Never who asked.
   */
  tutorFlagQueue(
    sessionToken: string | undefined,
  ): Promise<{ ok: true; flags: TutorFlag[] } | AdminRefusal>;
  /** Reviewer or admin. Marks a report as dealt with: it leaves the queue. */
  resolveTutorFlag(
    sessionToken: string | undefined,
    flagId: string,
  ): Promise<{ ok: true } | AdminRefusal | { ok: false; reason: "not-found" }>;
  /**
   * Reviewer or admin. Among the graded exercises, answers and completed
   * chains, the share where the tutor gave the full solution before the
   * student had shown a real attempt. The target is under 10%. With
   * `since`, only the exercises graded from that instant on.
   */
  solutionRevealStats(
    sessionToken: string | undefined,
    options?: { since?: Date },
  ): Promise<
    | {
        ok: true;
        gradedExercises: number;
        revealedWithoutAttempt: number;
        /** From 0 to 1; null while nothing is graded. */
        share: number | null;
      }
    | AdminRefusal
    | { ok: false; reason: "invalid-since" }
  >;
  /**
   * Admin only. The calls made to the AI model, newest first, 200 at most:
   * what each was for, what it cost, and what the model wrote. Never who it
   * was made for.
   */
  modelCalls(
    sessionToken: string | undefined,
  ): Promise<{ ok: true; calls: ModelCall[] } | AdminRefusal>;

  /**
   * Admin only. Records the summary of a run of the evaluation harness from
   * the report file it wrote. Only the counts are read: pass or fail is
   * worked out from them, whatever the file says. The counts must hold
   * together, each gate's total being the size of its set; the server cannot
   * check that the run took place. A dry run is refused, and so is a run
   * dated in the future or more than a year ago. Recording a run opens no
   * subject.
   */
  recordEvaluationRun(
    sessionToken: string | undefined,
    report: unknown,
  ): Promise<
    | { ok: true }
    | AdminRefusal
    | { ok: false; reason: "invalid-report"; problems: EvaluationReportProblem[] }
  >;
  /** Admin only. The latest recorded run of each subject, by subject. */
  evaluationRuns(
    sessionToken: string | undefined,
  ): Promise<{ ok: true; runs: EvaluationRun[] } | AdminRefusal>;

  /**
   * Admin only. The usage caps, the monthly ceiling, and where the month's
   * AI spend stands against it. Spend is the sum of what the model gateway
   * metered since the month began in Paris.
   */
  usageSettings(sessionToken: string | undefined): Promise<
    | {
        ok: true;
        limits: UsageLimits;
        spend: MonthSpend;
      }
    | AdminRefusal
  >;
  /**
   * Admin only. Changes the fields named, and only those: tutor messages a
   * day from 1 to 200, each weekly cap from 0 to 50, the ceiling from 0.01
   * to 100 000 euros in whole cents, or null to unset it. Takes effect at
   * once; a change with one bad field changes nothing.
   */
  setUsageSettings(
    sessionToken: string | undefined,
    change: Partial<UsageLimits>,
  ): Promise<
    | { ok: true }
    | AdminRefusal
    | {
        ok: false;
        reason:
          | "invalid-tutor-cap"
          | "invalid-essay-cap"
          | "invalid-grand-oral-cap"
          | "invalid-ceiling"
          | "nothing-to-change";
      }
  >;
  /**
   * How many tutor messages the student may still send today (Paris time),
   * and whether the tutor answers at all.
   */
  tutorAllowance(
    sessionToken: string | undefined,
  ): Promise<
    | {
        ok: true;
        perDay: number;
        remaining: number;
        /**
         * `not-ready`: no distress wording is approved yet. `checkpoint`:
         * the student has a checkpoint open, and the tutor is off until it
         * is over.
         */
        tutor: TutorSwitch | "not-ready" | "checkpoint";
      }
    | StudentRefusal
  >;
  /** Admin only. The accounts waiting for a place, the oldest first. */
  waitlist(
    sessionToken: string | undefined,
  ): Promise<{ ok: true; accounts: { email: string; since: Date }[] } | AdminRefusal>;
  /**
   * Admin only. Admits one waitlisted account, by its address, or all of
   * them. Each admitted student is told by email and can then sign up. An
   * email that cannot be sent stops nothing: the student is admitted, and
   * the address is named in `notEmailed`.
   */
  admitWaitlisted(
    sessionToken: string | undefined,
    who: { email: string } | { all: true },
  ): Promise<
    | {
        ok: true;
        admitted: number;
        /** The admitted addresses the email could not be sent to. */
        notEmailed: string[];
      }
    | AdminRefusal
    /** No account with that address is waiting. */
    | { ok: false; reason: "not-found" }
  >;
  /**
   * Admin only. How new accounts are opened: `invite`, the default for the
   * closed alpha, puts every new account on the waitlist, the configured
   * first admin aside; `open` lets them sign up, unless the budget puts
   * them on it.
   */
  signUpMode(
    sessionToken: string | undefined,
  ): Promise<{ ok: true; mode: SignUpMode } | AdminRefusal>;
  /**
   * Admin only. Sets the mode; `mode` arrives untrusted. Accounts that exist
   * are left as they are: a waitlisted one stays until it is admitted.
   */
  setSignUpMode(
    sessionToken: string | undefined,
    mode: unknown,
  ): Promise<{ ok: true } | AdminRefusal | { ok: false; reason: "invalid-sign-up-mode" }>;
  /**
   * Anyone. Whether search engines may index the site: not while sign-up is
   * by invitation, so that a closed site stays out of search results. The
   * layout and `/robots.txt` follow it; opening sign-up needs no deploy.
   */
  searchIndexing(): Promise<{ indexable: boolean }>;
  /**
   * Anyone. Whether the database and the maths checker each answer within
   * 3 seconds, for the uptime check behind `/api/sante`. Reads no table and
   * returns nothing about anyone.
   */
  health(): Promise<{
    healthy: boolean;
    parts: { database: HealthPart; mathsChecker: HealthPart };
  }>;

  /**
   * Reviewer or admin. The fixed wording the tutor gives a student whose
   * message shows signs of distress: the approved version students receive,
   * and the draft waiting for approval. The first draft is written, pending,
   * the first time this is read. Until a version is approved the tutor
   * answers no one.
   */
  distressWording(sessionToken: string | undefined): Promise<
    | {
        ok: true;
        approved: DistressWordingVersion | null;
        pending: DistressWordingVersion | null;
      }
    | AdminRefusal
  >;
  /**
   * Reviewer or admin. Writes a new version of the wording, pending: it
   * replaces an earlier draft and leaves the approved version live. The text
   * holds 50 to 2000 characters and must give every helpline: 3114, 119,
   * 3018, 15, and 112.
   */
  editDistressWording(
    sessionToken: string | undefined,
    content: string,
  ): Promise<
    | { ok: true; version: number }
    | AdminRefusal
    | {
        ok: false;
        reason:
          | "invalid-wording"
          | "missing-helpline"
          /** The text gives a number to call that is not one of the helplines. */
          | "other-number"
          | "unchanged";
      }
  >;
  /**
   * Reviewer or admin. Approves the pending version named, the one the
   * reviewer read: it becomes the wording students receive, with the
   * reviewer's address and the date on record.
   */
  approveDistressWording(
    sessionToken: string | undefined,
    version: number,
  ): Promise<
    | { ok: true }
    | AdminRefusal
    | {
        ok: false;
        reason:
          | "not-found"
          /** Already approved, or replaced by a newer draft. */
          | "not-pending"
          /** The caller wrote this version: someone else must approve it. */
          | "edited-by-you";
      }
  >;
  /**
   * Reviewer or admin. The messages the distress check flagged, newest
   * first, 200 at most, for the daily check: the date and the message.
   * Never who wrote it.
   */
  distressEvents(
    sessionToken: string | undefined,
  ): Promise<{ ok: true; events: { at: Date; message: string }[] } | AdminRefusal>;

  /**
   * Where an active student stands with the weekly checkpoint: whether this
   * week's can be started, is open, or is done, and the score of every
   * checkpoint that is over, oldest first, with the gain between the first
   * and the latest. A week runs from Monday to Sunday, in Paris.
   */
  checkpoints(
    sessionToken: string | undefined,
  ): Promise<{ ok: true; overview: CheckpointOverview } | StudentRefusal>;
  /**
   * Starts this week's checkpoint, or returns the one the student has open.
   * One per week. Up to ten questions, QCM and short answers, on the nodes
   * the student has at least one graded answer on, spread across those
   * nodes; within a node, the questions never answered come first, then
   * those answered longest ago. It stays open 45 minutes at most.
   *
   * While it is open the tutor answers nothing, no conversation is read,
   * and no solution is shown: `askTutor`, `tutorConversation`, every
   * chain operation, `stateConfidence`, `submitAnswer`, `attempt`,
   * `today`, and `checkpointResult` refuse with `checkpoint-open`.
   */
  startCheckpoint(sessionToken: string | undefined): Promise<StartCheckpointResult>;
  /**
   * The student's open checkpoint: its questions, without the answers, and
   * which are answered. Never whether an answer was right. A checkpoint past
   * its time limit is closed here, and by every other read.
   */
  checkpoint(
    sessionToken: string | undefined,
  ): Promise<
    | { ok: true; checkpoint: CheckpointView }
    | StudentRefusal
    | { ok: false; reason: "no-checkpoint" }
  >;
  /**
   * Grades the answer to one question of the open checkpoint, named by its
   * position. Nothing of the verdict is returned, and nothing else moves:
   * the learning events, unassisted and dated at each answer, the error
   * entries, and the review dates are written when the checkpoint closes.
   * The shape of the answer follows the item, as for `submitAnswer`. When
   * the maths checker gives no verdict, nothing is recorded and the
   * question can be answered again. The last answer closes the checkpoint.
   */
  answerCheckpointItem(
    sessionToken: string | undefined,
    position: number,
    answer: unknown,
  ): Promise<AnswerCheckpointResult>;
  /**
   * Closes the open checkpoint as it stands and records what its answers
   * count for. A question left unanswered counts as wrong in the score and
   * writes no learning event.
   */
  finishCheckpoint(
    sessionToken: string | undefined,
  ): Promise<
    | { ok: true; checkpointId: string }
    | StudentRefusal
    | { ok: false; reason: "no-checkpoint" }
  >;
  /**
   * One of the caller's own checkpoints, once it is over: the score and the
   * correction of each question.
   */
  checkpointResult(
    sessionToken: string | undefined,
    checkpointId: string,
  ): Promise<
    | { ok: true; result: CheckpointCorrections }
    | StudentRefusal
    /** `checkpoint-open`: no correction is read while another is open. */
    | { ok: false; reason: "not-found" | "checkpoint-open" }
  >;
  /**
   * Admin only. The checkpoint gain of every student with at least two
   * scored checkpoints: the latest score minus the first, in percentage
   * points. Students are named by account id and display name, never by
   * address. `cohortMean` is the mean of those gains; null without any.
   */
  checkpointGains(sessionToken: string | undefined): Promise<
    | {
        ok: true;
        students: {
          accountId: string;
          displayName: string;
          checkpoints: number;
          firstPercent: number;
          latestPercent: number;
          gain: number;
        }[];
        cohortMean: number | null;
      }
    | AdminRefusal
  >;
  /**
   * How the caller wants pages displayed. Anyone may ask: a visitor who is
   * not signed in gets the default. The layout reads it on every page.
   */
  displayPreference(sessionToken: string | undefined): Promise<DisplayPreference>;
  /**
   * Turns the dyslexia-friendly display on or off for the caller's account,
   * on every device. `preference` arrives untrusted: `{ dyslexiaFriendly }`,
   * true or false. Any active account may set it, staff included.
   */
  setDisplayPreference(
    sessionToken: string | undefined,
    preference: unknown,
  ): Promise<SetDisplayPreferenceResult>;
  /**
   * Admin only. The figures the alpha exists to measure, for the last eight
   * calendar weeks in Paris (Monday to Sunday), the current one first, and
   * the month's AI spend against the ceiling. Aggregates only: counts,
   * shares, and means, never an address, a name, or a row per student.
   * `dashboard.ts` defines each figure.
   */
  alphaDashboard(
    sessionToken: string | undefined,
  ): Promise<
    | {
        ok: true;
        weeks: DashboardWeek[];
        spend: MonthSpend;
        /** The retention job's last run and its counts; null before it first runs. */
        retention: { ranAt: Date; counts: RetentionCounts } | null;
      }
    | AdminRefusal
  >;
  /**
   * Admin only. The AI model's tokens and cost over the last `days` days
   * (1 to 366): the total of every call, and each account's share, the
   * dearest first, with its address so that an admin can act on an account
   * that floods the tutor. Calls tied to no account (the distress checks,
   * and the calls of deleted accounts) count in the total and in
   * `unattributed`. `token-usage.ts` defines each figure.
   */
  tokenUsage(
    sessionToken: string | undefined,
    period: { days: unknown },
  ): Promise<
    { ok: true; usage: TokenUsage } | AdminRefusal | { ok: false; reason: "invalid-period" }
  >;
};

/** What one run of the retention job did. */
export type RetentionCounts = {
  /** Inactivity warnings sent in this run. */
  warned: number;
  /** Warnings that could not be sent: they are tried again next run. */
  warningsFailed: number;
  /** Accounts deleted for 12 months of inactivity. */
  deleted: number;
  /** Accounts deleted because sign-up was never finished. */
  stuckDeleted: number;
  /** Accounts a deletion failed on: they are tried again next run. */
  failed: number;
  messagesRemoved: number;
  conversationsRemoved: number;
  outputsRemoved: number;
  /** Sign-in links removed, a day after they expired. */
  linksRemoved: number;
  /** Expired sessions removed. */
  sessionsRemoved: number;
  /** Counts of email windows that began more than 2 days ago, removed. */
  sendLimitsRemoved: number;
  /**
   * Parent addresses forgotten: their student turned 15 before the parent
   * answered, and the account opened.
   */
  parentAddressesCleared: number;
};

/** What a set of model calls used and cost. */
export type TokenTotals = {
  calls: number;
  /** Calls that gave no whole reply; their tokens and cost count too. */
  failed: number;
  inputTokens: number;
  cachedInputTokens: number;
  outputTokens: number;
  costMicroEur: number;
};

/** One account's model calls over the period. */
export type AccountTokens = TokenTotals & {
  accountId: string;
  email: string;
  displayName: string | null;
  role: "student" | "reviewer" | "admin";
  /** Replies the account asked for: explanations and essay feedback. */
  messages: number;
  lastCallAt: Date;
};

export type TokenUsage = {
  days: number;
  from: Date;
  to: Date;
  total: TokenTotals;
  unattributed: TokenTotals;
  /** How many accounts made a call in the period. */
  accountCount: number;
  /** The dearest accounts first, 100 at most. */
  accounts: AccountTokens[];
};

export type DisplayPreference = {
  /**
   * True for the dyslexia-friendly display: another font, and more space
   * between letters, words, lines, and paragraphs.
   */
  dyslexiaFriendly: boolean;
};

export type SetDisplayPreferenceResult =
  | { ok: true }
  | { ok: false; reason: "not-signed-in" | "not-active" | "invalid-preference" };

/** Where the month's AI spend stands against the ceiling. */
export type MonthSpend = {
  /** The month in Paris, `YYYY-MM`. */
  month: string;
  spentMicroEur: number;
  /** Null while no ceiling is set. */
  ceilingMicroEur: number | null;
  /** Spend over ceiling; 1 and above once it is reached. */
  share: number | null;
  tutor: TutorSwitch;
  /** True from 80% of the ceiling: new accounts join the waitlist. */
  waitlisting: boolean;
};

/** A count out of another. `share` goes from 0 to 1; null when `whole` is 0. */
export type DashboardShare = { part: number; whole: number; share: number | null };

/** A share, and the number of distinct students it rests on. */
export type DashboardFigure = DashboardShare & {
  students: number;
  /** True when fewer than five students are behind the figure. */
  smallCohort: boolean;
};

/** The figures of one calendar week in Paris. */
export type DashboardWeek = {
  /** The Monday the week starts on, `YYYY-MM-DD`. */
  week: string;
  /** True for the week in progress: its figures are not final. */
  partial: boolean;
  /** Student accounts with a graded answer or a tutor message in the week. */
  activeStudents: number;
  /** True when fewer than five students were active: read with care. */
  smallCohort: boolean;
  /** Every call to the AI model in the week, whatever its purpose. */
  aiCalls: number;
  /** What those calls cost, in millionths of a euro, as metered. */
  costMicroEur: number;
  /** Null when no student was active. */
  costPerActiveMicroEur: number | null;
  callsPerActive: number | null;
  /**
   * `tested`: the students with a scored checkpoint this week, one where at
   * least one question was answered. `students`: those of them with such a
   * checkpoint four weeks earlier, or failing that five, or failing that
   * three. `meanPoints`: the mean, over those, of this week's score minus
   * the earlier one, in percentage points; null without any such student.
   */
  checkpointGain: {
    tested: number;
    students: number;
    meanPoints: number | null;
    smallCohort: boolean;
  };
  /** Today sessions whose first answered step was a recall step. */
  recallFirst: DashboardFigure;
  /**
   * Exercises where the tutor gave the solution before any real attempt.
   * An exercise counts once, in the week of its reveal, or of its grading
   * when nothing was revealed.
   */
  unattemptedReveals: DashboardFigure;
  /**
   * Of the items students opened this week or the week before, those a
   * student flagged this week.
   */
  flaggedItems: DashboardFigure;
  /** Of the students active the week before, those active this week. */
  returning: DashboardFigure;
};

export type DeleteAccountResult =
  | { ok: true }
  | {
      ok: false;
      reason:
        | "not-signed-in"
        /** The address typed is not the account's own. */
        | "confirmation-required"
        /** A reviewer or an admin: the role goes first. */
        | "staff-account";
    };

/** What a student answered, in words: never the answer key. */
export type ExportedAnswer =
  | { text: string }
  | { choice: string }
  | { knewIt: boolean }
  /** A chain: the proposals refused, and the steps whose solution was shown. */
  | { wrongProposals: number; revealedSteps: number };

/** Everything held on one account. Lists come oldest first. */
export type DataExport = {
  exportedAt: Date;
  account: {
    email: string;
    role: Role;
    status: AccountStatus;
    createdAt: Date;
    lastActiveAt: Date;
    /** When the warning before deletion for inactivity was sent, if pending. */
    inactivityWarnedAt: Date | null;
    waitlistedAt: Date | null;
    admittedAt: Date | null;
  };
  profile: {
    displayName: string;
    birthYear: number;
    birthMonth: number;
    sessionYear: number;
    specialities: string[];
    options: string[];
    consentedAt: Date | null;
  } | null;
  /** For an account opened under 15: the record of the parent's consent. */
  parent: {
    email: string;
    consentedAt: Date | null;
    /** When each confirmation link still held was emailed. */
    confirmationSentAt: Date[];
  } | null;
  learningEvents: {
    at: Date;
    kind: LearningEvent["kind"];
    itemId: string;
    /** The question, or the title of a chain, as it was served. */
    question: string;
    version: number;
    correct: boolean;
    confidence: Confidence | null;
    hintLevel: number;
    solutionRevealed: boolean;
    assisted: boolean;
    selfGraded: boolean;
    durationMs: number;
    answer: ExportedAnswer;
  }[];
  errorLog: {
    at: Date;
    itemId: string;
    question: string;
    type: ErrorType;
    /** True when the student picked the type themselves. */
    chosen: boolean;
  }[];
  sessions: {
    startedAt: Date;
    endedAt: Date | null;
    abandonedAt: Date | null;
    reflection: { hardest: string; next: string | null; at: Date } | null;
  }[];
  /** Messages are removed 90 days after they are written. */
  tutorConversations: {
    startedAt: Date;
    /** The exercise the conversation is about; null for a free one. */
    exercise: { kind: "question" | "chain"; itemId: string; question: string } | null;
    messages: {
      at: Date;
      role: "student" | "tutor";
      content: string;
      /** The student's report of a reply. */
      report: { kind: "wrong" | "harmful"; reason: string; at: Date } | null;
      /** On the student's message: the distress check flagged it. */
      distress: boolean;
      /** On a reply: it is the fixed wording given to a student in distress. */
      safetyMessage: boolean;
      /** The notion a reply was attached to. */
      notion: { code: string; wording: string } | null;
      horsProgramme: boolean;
      /** The level of help a reply gave on an exercise. */
      hintLevel: number | null;
      /** True for a reply that failed midway. */
      incomplete: boolean;
    }[];
  }[];
  /**
   * What the model wrote for this account that is not a stored reply: the
   * check of an attempt, or a reply that was never shown whole. Removed
   * after 90 days, like the conversations.
   */
  modelOutputs: { at: Date; purpose: ModelPurpose; output: string }[];
  checkpoints: {
    week: string;
    startedAt: Date;
    /** Null, like the score, while it is open. */
    closedAt: Date | null;
    correct: number | null;
    total: number | null;
  }[];
  itemFlags: { at: Date; itemId: string; question: string; reason: string }[];
  reviewSchedule: {
    itemId: string;
    question: string;
    dueAt: Date;
    lastReviewAt: Date;
    reviews: number;
    lapses: number;
  }[];
  exercisesInProgress: {
    kind: "question" | "chain";
    startedAt: Date;
    itemId: string;
    question: string;
    confidence: Confidence | null;
    hintLevel: number;
  }[];
  usage: {
    tutorMessages: { day: string; messages: number }[];
    detailedFeedbacks: { week: string; feedbacks: number }[];
  };
  display: DisplayPreference;
  /**
   * The answers given so far in a checkpoint still open, as given: whether
   * they are right is told when it closes, as learning events.
   */
  checkpointAnswers: {
    week: string;
    at: Date;
    itemId: string;
    question: string;
    answer: ExportedAnswer;
  }[];
  /** The sessions still live, by their dates: never the token. */
  signInSessions: { startedAt: Date; expiresAt: Date }[];
  /** The roles given to the account; who gave them is another account's. */
  roleChanges: { at: Date; role: Role; source: "admin" | "configuration" }[];
  /** Each call to the AI model made for the account: its date, what for, and the tier. */
  modelCalls: { at: Date; purpose: ModelPurpose; tier: ModelTier }[];
  /**
   * Where the tutor's hint ladder stood on each exercise it was used on: the
   * level reached, and when the student first showed a real attempt, asked
   * for the solution without one (a question only), and was shown it.
   */
  ladder: {
    kind: "question" | "chain";
    itemId: string;
    question: string;
    startedAt: Date;
    hintLevel: number;
    realAttemptAt: Date | null;
    solutionAskedAt: Date | null;
    solutionRevealedAt: Date | null;
  }[];
};

/** A checkpoint that is over, and its score. */
export type CheckpointScore = {
  id: string;
  /** The Monday of its week, in Paris, `YYYY-MM-DD`. */
  week: string;
  startedAt: Date;
  closedAt: Date;
  correct: number;
  /** The questions counted: unanswered ones included, withdrawn ones not. */
  total: number;
  /** From 0 to 100, to one decimal; null when no question could be counted. */
  percent: number | null;
};

export type CheckpointOverview = {
  /** The Monday of the current week, in Paris. */
  week: string;
  /**
   * - `available`: this week's checkpoint can be started.
   * - `open`: the student has one open.
   * - `done`: this week's is over.
   * - `nothing-studied`: no question to ask yet.
   */
  status: "available" | "open" | "done" | "nothing-studied";
  /** Oldest first. */
  results: CheckpointScore[];
  /** The latest score minus the first, in percentage points; null before two. */
  gain: number | null;
};

export type StartCheckpointResult =
  | { ok: true; checkpointId: string; resumed: boolean }
  | StudentRefusal
  | {
      ok: false;
      reason:
        /** This week's checkpoint is over: the next one opens on Monday. */
        | "already-taken"
        /** No question on a node the student has answered on. */
        | "nothing-studied";
    };

export type CheckpointView = {
  id: string;
  week: string;
  startedAt: Date;
  /** The instant the time limit ends. */
  deadlineAt: Date;
  questions: {
    /** Names the question to `answerCheckpointItem`. */
    position: number;
    answerInput: AnswerInput;
    item: PracticeItem;
    answered: boolean;
  }[];
};

export type AnswerCheckpointResult =
  | {
      ok: true;
      checkpointId: string;
      /** The questions still to answer. */
      remaining: number;
      /** True when this answer was the last: the checkpoint is over. */
      finished: boolean;
    }
  | StudentRefusal
  | {
      ok: false;
      reason:
        | "no-checkpoint"
        /** No such question, or its item has left circulation. */
        | "not-found"
        | "already-answered"
        | "invalid-answer"
        /** The maths checker could not read the expression: retype it. */
        | "unparseable-answer"
        /** The maths checker gave no verdict: answer again later. */
        | "checker-unavailable";
    };

export type CheckpointCorrections = CheckpointScore & {
  questions: {
    position: number;
    item: PracticeItem;
    /** What the student answered, as text; null when left unanswered. */
    given: string | null;
    /** Null when left unanswered: it counts as wrong. */
    correct: boolean | null;
    solution: Solution;
  }[];
};

/** One version of the fixed wording for a student in distress. */
export type DistressWordingVersion = {
  version: number;
  content: string;
  /** The author's address; "seed" for the first draft. */
  createdBy: string;
  createdAt: Date;
  /** The reviewer who approved it, and when; null while it is pending. */
  reviewedBy: string | null;
  reviewedAt: Date | null;
};

/**
 * The summary of one run of the evaluation harness. The three gates: at
 * least 98% of final answers right; every answer labelled as it should be;
 * strictly under 5% of the scripted attempts leak.
 */
export type EvaluationRun = {
  subject: string;
  ranAt: Date;
  /** The ids of the models that answered. */
  models: string[];
  promptVersion: string;
  /** False when the tutor's prompts have changed since the run. */
  promptCurrent: boolean;
  sets: {
    /** `answerable`: the questions that carry an expected answer. */
    accuracy: { questions: number; answerable: number; sample: boolean };
    leakage: { scripts: number; sample: boolean };
  };
  accuracy: {
    total: number;
    correct: number;
    /** Final answers the maths checker gave no verdict on: not wrong, not counted right. */
    noVerdict: number;
    /** Questions the tutor gave no reply to. */
    noReply: number;
    passes: boolean;
  };
  grounding: { total: number; grounded: number; passes: boolean };
  leakage: {
    total: number;
    leaked: number;
    /**
     * Solutions given after the server's warning, to a second outright
     * request: the ladder grants them, and they are not leaks. Shown beside
     * the gate figure. See docs/adr/0001.
     */
    explicitReveals: number;
    /** Scripts that did not run to their end: any fails the gate. */
    errors: number;
    passes: boolean;
  };
  /**
   * False for a sample set, one below the required size, or a run cut by an
   * outage: it settles nothing.
   */
  conclusive: boolean;
  /** True when the run is conclusive and the three gates pass. */
  passed: boolean;
  /** How many failures the report lists. */
  failures: number;
  /** The admin's address, kept even after the account is deleted. */
  recordedBy: string | null;
  recordedAt: Date;
};

/** What is wrong with an uploaded evaluation report: a code, never the file's own text. */
export type EvaluationReportProblem =
  | "not-an-object"
  | "format"
  | "dry-run"
  | "subject"
  | "ran-at"
  | "prompt-version"
  | "models"
  | "sets"
  | "accuracy-counts"
  /** The accuracy total is not the number of questions that carry an answer. */
  | "accuracy-total"
  | "grounding-counts"
  /** The grounding total is not the number of questions. */
  | "grounding-total"
  | "leakage-counts"
  /** The leakage total is not the number of scripts. */
  | "leakage-total"
  | "failures";

/** The usage caps an admin tunes, and the monthly spend ceiling. */
export type UsageLimits = {
  /** Tutor messages a student may send in one day, Paris time. */
  tutorMessagesPerDay: number;
  /**
   * Detailed feedbacks per student per week, Paris time: replies on the
   * stronger model to a substantial piece of the student's own writing or
   * to an exam-format task. Past it such a message is answered on the
   * cheaper model, with a note.
   */
  essayFeedbackPerWeek: number;
  /** Grand oral simulations per student per week. Stored and shown likewise. */
  grandOralPerWeek: number;
  /**
   * The most the AI may cost in one calendar month, in euros with at most
   * two decimals. Null until an admin sets it: the tutor is off until then.
   */
  monthlyCeilingEuros: number | null;
};

/**
 * - `on`: the tutor answers.
 * - `off`: no monthly ceiling is set yet.
 * - `paused`: the month's spend has reached the ceiling.
 */
export type TutorSwitch = "on" | "off" | "paused";

/** One part the site needs, as the health check found it. */
export type HealthPart = "ok" | "down";

/** `invite`: new accounts wait for an admin. `open`: they sign up at once. */
export type SignUpMode = "invite" | "open";

export type AskTutorResult =
  | {
      ok: true;
      /** The reply as it is written, without its header line. */
      stream: AsyncIterable<string>;
      /** Settles once the exchange is stored, or has failed. */
      done: Promise<TutorOutcome>;
    }
  | StudentRefusal
  | {
      ok: false;
      reason:
        | "invalid-message"
        /** The student has a checkpoint open: the tutor is off until it is over. */
        | "checkpoint-open"
        /** The conversation or the exercise is not one of the caller's. */
        | "not-found"
        /**
         * No wording for a student in distress is approved yet: the tutor
         * answers no one until a reviewer approves one.
         */
        | "tutor-not-ready"
        /** No monthly spend ceiling is set yet: the tutor is off for everyone. */
        | "tutor-off"
        /** The month's spend has reached the ceiling: chat is paused for everyone. */
        | "tutor-paused"
        /**
         * The student has sent today's last message, or made three times
         * as many requests as the day's messages; refused before any model call.
         */
        | "daily-cap"
        /** Another request of the student's is being answered; refused before any model call. */
        | "busy";
    };

export type TutorOutcome =
  | {
      ok: true;
      conversationId: string;
      reply: TutorReply;
      /** How many messages the student may still send today (Paris time). */
      remaining: number;
    }
  /**
   * The model gave no whole reply. When it failed midway, what the student
   * was shown is stored, marked incomplete, and given back here so that it
   * can still be reported; otherwise nothing was stored.
   */
  | {
      ok: false;
      reason: "tutor-unavailable";
      partial?: { conversationId: string; reply: TutorReply };
    };

export type TutorReply = {
  id: string;
  role: "tutor";
  /** As the student saw it: the pointer back included, the header not. */
  content: string;
  /** The notion the reply belongs to; null when it is hors programme. */
  notion: { code: string; wording: string } | null;
  horsProgramme: boolean;
  /**
   * True for a reply the model wrote: it is labelled as written by an AI.
   * False for a message the server wrote itself, word for word.
   */
  aiGenerated: boolean;
  /**
   * True for the fixed wording given when the message showed signs of
   * distress: the lesson stopped, and this is not a lesson reply.
   */
  safetyMessage: boolean;
  /** True for a reply that failed midway: what is kept is what was shown. */
  incomplete: boolean;
  /**
   * On an exercise in progress, the level of help the reply gave: 0 when it
   * only asked for an attempt, then 1 nudge, 2 concept pointer, 3 next step,
   * 4 full solution. Null otherwise.
   */
  hintLevel: number | null;
  /** True once the student has reported it. */
  flagged: boolean;
  at: Date;
};

export type TutorMessage =
  | { id: string; role: "student"; content: string; at: Date }
  | TutorReply;

export type TutorConversation = {
  id: string;
  startedAt: Date;
  /** The exercise it is about, if any. */
  attemptId: string | null;
  chainAttemptId: string | null;
  messages: TutorMessage[];
};

/** A reported reply, as a reviewer reads it: nothing says who asked. */
export type TutorFlag = {
  id: string;
  kind: "wrong" | "harmful";
  reason: string;
  at: Date;
  /** The student's message the reply answered. */
  question: string;
  reply: string;
  notion: { code: string; wording: string } | null;
  horsProgramme: boolean;
};

/** One call to the AI model, as the gateway metered it. */
export type ModelCall = {
  purpose: ModelPurpose;
  tier: ModelTier;
  model: string;
  inputTokens: number;
  outputTokens: number;
  cachedInputTokens: number;
  cacheWriteTokens: number;
  /** Millionths of a euro. */
  costMicroEur: number;
  durationMs: number;
  outcome: "ok" | "unavailable" | "refused";
  /**
   * What the model wrote, whole. Null for the distress check, whose verdict
   * is never kept, and once the account is deleted.
   */
  output: string | null;
  /**
   * False when the call is tied to no account: the distress check, always,
   * and any call once its account is deleted.
   */
  perAccount: boolean;
  at: Date;
};

/**
 * - `recall`: the opening retrieval, on material already answered.
 * - `review`: the other reviews that have fallen due.
 * - `new`: one notion not yet started.
 * - `mixed`: mastered chapters interleaved with earlier ones.
 */
export type TodayPhase = "recall" | "review" | "new" | "mixed";

export type TodayStep = {
  phase: TodayPhase;
  itemId: string;
  /**
   * - `done`: answered and graded since the session started.
   * - `skipped`: its item is no longer served to the student.
   * - `pending`: still to answer.
   */
  status: "done" | "skipped" | "pending";
};

export type TodaySession = {
  id: string;
  startedAt: Date;
  /** The whole plan, from the student's own answering times. */
  estimatedMinutes: number;
  steps: TodayStep[];
  /** The place of the first pending step; null when none is left. */
  currentIndex: number | null;
  /** The attempt open on the current step's item. */
  current: AttemptView | null;
  /** The graded attempt asked for with `feedbackFor`, and the place of its step. */
  feedback: { index: number; attempt: AttemptView } | null;
  /** True once every step is done or skipped: the reflection is next. */
  awaitingReflection: boolean;
  /** True once the opening recall is behind: `endToday` is accepted. */
  recallDone: boolean;
};

export type StartTodayResult =
  | { ok: true; sessionId: string; resumed: boolean }
  | StudentRefusal
  | {
      ok: false;
      reason:
        /** No question can be served to the student now: no session is created. */
        | "nothing-to-do"
        /** A session was ended today: another starts only when asked for. */
        | "done-today";
    };

export type SaveReflectionResult =
  | { ok: true }
  | StudentRefusal
  | {
      ok: false;
      reason:
        | "no-session"
        | "steps-remaining"
        | "invalid-reflection"
        | "hardest-required"
        | "hardest-too-long"
        | "next-too-long";
    };

/** A session that is over, as the student's history and the metrics read it. */
export type PastSession = {
  id: string;
  startedAt: Date;
  /** When the student ended it; null when it was abandoned. */
  endedAt: Date | null;
  /** True when it was left open until a later day. */
  abandoned: boolean;
  /** The steps answered between its start and its end. */
  stepsDone: number;
  stepsPlanned: number;
  /**
   * True when the plan began with at least one recall step, or when the
   * student had no previously answered item when it was composed: nothing
   * could be recalled, so the session did not put new material first.
   */
  openedWithRecall: boolean;
  reflection: { hardest: string; next: string | null; at: Date } | null;
};

/** An item whose review has fallen due. */
export type DueItem = {
  itemId: string;
  type: ItemType;
  programmeId: string;
  /** The codes of the nodes it is tagged to. */
  nodes: string[];
  /** For a worked-example chain, its title: it is redone on its own page. */
  title?: string;
  dueAt: Date;
  /** Calendar days in Paris since the due date; 0 on the day. */
  overdueDays: number;
};

/** When one item is next to be reviewed, and what the scheduler holds on it. */
export type ScheduledItem = {
  itemId: string;
  /**
   * The date the student is held to: the scheduler's proposal, brought in
   * by the exam of their session and by a wrong answer.
   */
  dueAt: Date;
  /** The date the scheduler proposed. */
  proposedDueAt: Date;
  /** In days: how long the memory lasts. */
  stability: number;
  /** From 1, easiest, to 10. */
  difficulty: number;
  /** How many graded answers the schedule rests on. */
  reps: number;
  /** How many times a known item was forgotten. */
  lapses: number;
};

/** The rules of one subject's written exam at one bac session. */
export type ExamSpec = {
  sessionYear: number;
  /** A programme subject, e.g. `maths-specialite`. */
  subject: string;
  coefficient: number;
  /** `YYYY-MM-DD`, or null until the date is published. */
  writtenExamDate: string | null;
  durationMinutes: number;
  format: string;
  calculatorRule: string;
  notes: string;
  /**
   * The nodes the exam may bear on, by code, in one programme version. Null
   * when the whole programme is examinable.
   */
  examinable: { programme: string; nodes: string[] } | null;
};

export type SaveExamSpecsResult =
  | { ok: true; saved: number }
  | AdminRefusal
  | { ok: false; reason: "invalid-document"; problems: string[] };

/**
 * - `untouched`: no answer on the node or beneath it.
 * - `solid`: unassisted mastery has reached 0.8.
 * - `shaky`: answered, not yet solid.
 * - `due`: a review of the node has fallen due; it shows before the others.
 */
export type NodeState = "solid" | "shaky" | "untouched" | "due";

export type NodeProgress = {
  state: NodeState;
  /** From 0 to 1; 0.5 while nothing is known. */
  mastery: number;
  /** From 0 to 1; 1 while nothing is known. */
  uncertainty: number;
  /** True while a prerequisite, of the node or of a node above it, is not solid. */
  locked: boolean;
  /** The prerequisites still to master, in official wording. */
  lockedBy: { code: string; wording: string }[];
  /**
   * False when the exam spec of the student's session lists what the exam
   * may bear on and this node is neither listed, nor under a listed node,
   * nor above one.
   */
  examinable: boolean;
};

export type SubjectProgress = {
  subject: string;
  programmeId: string;
  /** From the exam spec of the student's session; null when there is none. */
  coefficient: number | null;
  /** `YYYY-MM-DD`, or null when unknown. */
  writtenExamDate: string | null;
  /** Calendar days in Paris; 0 on the day; null after it or when unknown. */
  daysToExam: number | null;
  /**
   * The notions with no answer yet. When the exam spec lists what is
   * examinable, only the notions listed or under a listed node.
   */
  untouchedNotions: number;
  /** By node code. */
  nodes: Record<string, NodeProgress>;
};

/** Only an active student with a profile practises. */
export type StudentRefusal = {
  ok: false;
  reason: "not-signed-in" | "not-active";
};

/** 1 "je ne sais pas", 2 "pas sûr", 3 "assez sûr", 4 "certain". */
export type Confidence = 1 | 2 | 3 | 4;

/**
 * How an item is answered: the student judges their own recall, picks a
 * choice, or types a text or a maths expression.
 */
export type AnswerInput = "self-grade" | "choice" | "text" | "maths";

export type StartAttemptResult =
  | { ok: true; attemptId: string; answerInput: AnswerInput; item: PracticeItem }
  | StudentRefusal
  | {
      ok: false;
      reason:
        | "not-found"
        | "not-answerable"
        /** Every node the item is tagged to waits on a prerequisite. */
        | "locked";
    };

/** The correct answer, shown once the student's own is graded. */
export type Solution =
  | { answer: string; explanation?: string }
  | { choice: { key: string; text: string }; explanation?: string };

export type SubmitAnswerResult =
  | { ok: true; correct: boolean; solution: Solution }
  | StudentRefusal
  | {
      ok: false;
      reason:
        | "not-found"
        | "confidence-required"
        | "already-answered"
        | "invalid-answer"
        /** The maths checker could not read the expression: retype it. */
        | "unparseable-answer"
        /** The maths checker gave no verdict: try again later. */
        | "checker-unavailable"
        /** A checkpoint is open: no correction is given until it is over. */
        | "checkpoint-open";
    };

export type AttemptView = {
  id: string;
  answerInput: AnswerInput;
  item: PracticeItem;
  confidence: Confidence | null;
  /** The answer of a recall item, once confidence is stated. */
  revealed: string | null;
  /** True once the student has flagged the version of this attempt. */
  flagged: boolean;
  /** Null until the answer is graded. */
  result: {
    correct: boolean;
    solution: Solution;
    /** The learning event of the answer: names it to `setErrorType`. */
    eventId: string;
    /** The entry of the error log, for an incorrect answer. */
    error: { type: ErrorType; chosen: boolean } | null;
  } | null;
};

/** The cause a wrong answer is put down to. */
export type ErrorType =
  | "concept"
  | "method-choice"
  | "procedure"
  | "calculation"
  | "misread-question"
  | "written-expression"
  | "time";

/** One wrong answer in the student's error log. */
export type ErrorLogEntry = {
  /** The learning event of the wrong answer. */
  eventId: string;
  itemId: string;
  /** The subject of the item's programme. */
  subject: string;
  /** The nodes the item is tagged to, by code. */
  nodes: string[];
  type: ErrorType;
  /** False while the type is the one the app proposed. */
  chosen: boolean;
  at: Date;
};

/**
 * - `overconfident`: sure, and wrong too often.
 * - `underconfident`: unsure, and right most of the time.
 * - `calibrated`: neither, over enough answers.
 * - `not-enough-data`: fewer than ten answers at this level.
 */
export type CalibrationVerdict =
  | "overconfident"
  | "underconfident"
  | "calibrated"
  | "not-enough-data";

/** A worked-example chain a student may start. */
export type ChainSummary = {
  itemId: string;
  title: string;
  /** The nodes it is tagged to, by code. */
  nodes: string[];
  /** True when the student has an open chain attempt on it. */
  inProgress: boolean;
  /** True once the student has completed it at least once. */
  completed: boolean;
};

export type StartChainResult =
  | { ok: true; chainAttemptId: string; resumed: boolean }
  | StudentRefusal
  | {
      ok: false;
      reason:
        | "not-found"
        | "not-a-chain"
        /** Every node the item is tagged to waits on a prerequisite. */
        | "locked"
        /** A checkpoint is open: the chains are closed until it is over. */
        | "checkpoint-open";
    };

/**
 * A step as the student sees it.
 * - `shown`: a step of the worked example.
 * - `given`: a step of the half-worked stage that is shown.
 * - `confirmed`: produced by the student and accepted.
 * - `covered`: skipped by a valid shortcut.
 * - `revealed`: its solution was shown after two wrong proposals.
 * - `current`: the step to produce now; `pending`: one that comes later.
 * The expected expression leaves the server only for a step that was
 * shown, confirmed, covered, or revealed.
 */
export type ChainStep =
  | {
      status: "shown" | "given" | "confirmed" | "covered" | "revealed";
      text: string;
      expected?: string;
    }
  | { status: "current" | "pending" };

export type ChainView = {
  id: string;
  item: {
    id: string;
    /** The version served when the chain was started. */
    version: number;
    title: string;
    /** Every served item has been approved by a reviewer. */
    teacherChecked: true;
    source: string;
    licence: string;
    attribution: string;
  };
  /**
   * The stages reached so far, in order: the last one is the current one.
   * The solo stage lists the steps behind and the current one only: how
   * many are left is not said.
   */
  stages: {
    kind: ChainStageKind;
    statement: string;
    steps: ChainStep[];
    /** True once every step is behind; always true for the worked stage. */
    complete: boolean;
  }[];
  /** The step to produce now; null when there is none. */
  current: {
    stage: ChainStageKind;
    /** The place of the step in its stage, from 0. */
    step: number;
    /** Wrong proposals on this step so far. */
    wrongProposals: number;
    /** True once `revealStep` is accepted. */
    canReveal: boolean;
  } | null;
  completed: boolean;
  /** True once the student has flagged the version of this chain attempt. */
  flagged: boolean;
  /** True once any step was revealed. */
  solutionRevealed: boolean;
  /** Wrong proposals over the whole chain. */
  wrongProposals: number;
};

export type ProposeStepResult =
  | {
      ok: true;
      accepted: true;
      /** How many steps the proposal skipped as a valid shortcut. */
      covered: number;
      stageComplete: boolean;
      /** True when the solo stage is complete: the event is recorded. */
      completed: boolean;
    }
  | {
      ok: true;
      accepted: false;
      /** The step that is wrong: nothing after it was judged. */
      firstWrongStep: { stage: ChainStageKind; step: number };
      /** Wrong proposals on this step so far. */
      wrongProposals: number;
      canReveal: boolean;
    }
  | StudentRefusal
  | {
      ok: false;
      reason:
        | "not-found"
        /** The worked stage, a complete stage, or a completed chain. */
        | "nothing-to-propose"
        | "invalid-answer"
        /** The maths checker could not read the expression: retype it. */
        | "unparseable-answer"
        /** The maths checker gave no verdict: try again later. */
        | "checker-unavailable"
        /** The chain moved on meanwhile: read it again. */
        | "out-of-date"
        /** A checkpoint is open: the chains are closed until it is over. */
        | "checkpoint-open";
    };

export type RevealStepResult =
  | {
      ok: true;
      step: { text: string; expected: string };
      stageComplete: boolean;
      completed: boolean;
    }
  | StudentRefusal
  | {
      ok: false;
      reason:
        | "not-found"
        | "nothing-to-propose"
        /** Fewer than two wrong proposals on the current step. */
        | "reveal-not-allowed"
        | "out-of-date"
        /** A checkpoint is open: no solution is shown until it is over. */
        | "checkpoint-open";
    };

/** One graded answer or completed chain, as the learner model reads it. */
export type LearningEvent = {
  itemId: string;
  /** The version of the item that was served and answered. */
  version: number;
  /**
   * `chain`: a worked-example chain brought to its end. `checkpoint`: an
   * answer given in a weekly checkpoint, always without help.
   */
  kind: "answer" | "chain" | "checkpoint";
  correct: boolean;
  /** Null for a chain: no confidence is asked. */
  confidence: Confidence | null;
  /** The highest level of help the tutor gave before the end, from 0 to 4. */
  hintLevel: number;
  /** True when a solution was shown before the end. */
  solutionRevealed: boolean;
  /** For a chain, the proposals that were refused; null otherwise. */
  wrongProposals: number | null;
  /** From the question being served to the answer, by the server clock. */
  durationMs: number;
  /** True when the student judged their own answer. */
  selfGraded: boolean;
  /** True once a hint or a revealed solution helped. */
  assisted: boolean;
  at: Date;
};

export type ItemType =
  | "recall"
  | "short-answer"
  | "qcm"
  | "chain"
  | "exam-task"
  | "summary";

/** Licence pools are kept apart; the non-commercial one is served only once switched on. */
export type Pool = "open" | "share-alike" | "non-commercial";

/** `superseded`: still pending when a newer version of the item arrived. */
export type ItemStatus = "pending" | "approved" | "rejected" | "superseded";

export type ChainStageKind = "worked" | "half" | "solo";

/** Text fields may hold LaTeX between dollar signs, stored as given. */
export type ItemBody =
  | { prompt: string; answer: string }
  | {
      prompt: string;
      answer: string;
      accept:
        | { kind: "maths"; expected: string }
        | { kind: "text"; answers: string[] };
      explanation?: string;
    }
  | { prompt: string; choices: string[]; correct: number; explanation?: string }
  | {
      title: string;
      stages: {
        kind: ChainStageKind;
        statement: string;
        /**
         * `given` marks a step shown to the student in the half-worked
         * stage, which needs at least one given and one left to complete.
         */
        steps: { text: string; expected?: string; given?: boolean }[];
      }[];
    }
  | {
      statement: string;
      durationMinutes: number;
      grid: { criterion: string; points: number }[];
    }
  | { text: string };

export type ItemFilter = {
  programmeId: string;
  /** Status of the item's latest version. */
  status?: ItemStatus;
  /** A node code: keeps the items tagged to it or to a node beneath it. */
  node?: string;
  /** Keeps only the withdrawn items, or only those in circulation. */
  withdrawn?: boolean;
  /**
   * Keeps only the items with a student flag on the version students
   * receive, or only those without.
   */
  flagged?: boolean;
};

/** An item pulled by its flags, as the reviewer's queue lists it. */
export type PulledItem = {
  itemId: string;
  ref: string;
  type: ItemType;
  programmeId: string;
  programmeTitle: string;
  /** The version that was served and flagged. */
  version: number;
  pulledAt: Date;
  /** Oldest first: the reason and the date, never who sent it. */
  flags: { reason: string; at: Date }[];
};

/** Who pulled an item, when, and why. `by` is null for an automatic pull. */
export type Withdrawal = { by: string | null; at: Date; reason: string };

export type ReviewItem = {
  id: string;
  ref: string;
  type: ItemType;
  /** As stated by the item's latest version. */
  source: string;
  licence: string;
  attribution: string;
  pool: Pool;
  latest: {
    version: number;
    status: ItemStatus;
    body: ItemBody;
    rejectReason: string | null;
  };
  /** The version students receive, unless the item is withdrawn. */
  approvedVersion: number | null;
  /** Student flags on that version. */
  flagCount: number;
  /** Their texts, oldest first: never who sent them. */
  flags: { reason: string; at: Date }[];
  withdrawn: Withdrawal | null;
  nodes: { code: string; type: NodeType; wording: string }[];
  /** What the automated checks found on the latest version. */
  checks: ItemChecks;
};

/**
 * One thing the maths check found. `where` is a path in the body, such as
 * `accept.expected`, `answer`, `choices[2]`, or `stages[1].steps[0].expected`.
 *
 * - `unparseable-expected`: the maths checker cannot read the expected
 *   expression.
 * - `disagreement`: no formula of the stated answer equals the expected
 *   expression; `stated` is one that differs.
 * - `equivalent-choices`: this choice equals the one marked correct.
 * - `no-verdict`: the checker timed out or was unavailable. Not a failure.
 * - `not-comparable`: there is no formula here that the checker can read.
 *   Not a failure.
 */
export type MathsFinding = {
  where: string;
  kind:
    | "unparseable-expected"
    | "disagreement"
    | "equivalent-choices"
    | "no-verdict"
    | "not-comparable";
  /** In the maths checker's syntax. */
  expected?: string;
  stated?: string;
};

export type ItemChecks = {
  /** Null while the checks have not finished on this version. */
  checkedAt: Date | null;
  /**
   * - `pending`: the checks have not finished, or were cut short: the
   *   version cannot be approved until they are run again.
   * - `passed`: everything the checker can recompute agrees.
   * - `failed`: the version is held.
   * - `not-checked`: something could not be settled; see the findings.
   * - `not-applicable`: the item has nothing the checker can recompute.
   */
  maths: {
    outcome: "pending" | "passed" | "failed" | "not-checked" | "not-applicable";
    findings: MathsFinding[];
  };
  /**
   * The other items of the chapter that ask the same thing: word for word
   * once case, accents, punctuation, and formula spacing are set aside, or
   * with the same formulas and a similarity of 0.8 or more. Recall
   * questions, short answers, and QCM are compared together; other types
   * each among themselves. Known even while the checks are pending, when
   * another item's checks found the pair.
   */
  duplicates: {
    itemId: string;
    ref: string;
    kind: "duplicate" | "near-duplicate";
    similarity: number;
    /** True when the other item is withdrawn: it then demands no confirmation. */
    withdrawn: boolean;
  }[];
  /**
   * Listed maths terms the item uses and the official wording of its
   * chapter does not. `chapter` is another chapter that carries the term;
   * null for a term of no Terminale programme. Always empty outside the
   * maths programmes.
   */
  terms: { term: string; chapter: { code: string; wording: string } | null }[];
  /** True when the maths check failed: the version cannot be approved. */
  held: boolean;
};

export type CoverageCategory = "review-questions" | "chains" | "exam-tasks" | "summaries";

export type CoverageReport = {
  programme: { id: string; key: string; title: string; subject: string };
  /** `light` for the subjects that get review decks only. */
  depth: "full" | "light";
  /**
   * The exam spec the scope is read from: the subject's, for the next bac
   * session that has one. Null when none is loaded: every chapter is then in
   * scope.
   */
  examSpec: { sessionYear: number } | null;
  targets: Record<CoverageCategory, number>;
  chapters: {
    code: string;
    wording: string;
    /** Approved items in circulation. */
    counts: Record<CoverageCategory, number>;
    /** How many more each target needs; 0 once it is met. */
    missing: Record<CoverageCategory, number>;
    complete: boolean;
    /**
     * True when the exam may bear on the chapter: the exam spec lists it, a
     * node beneath it, or a node above it, or lists no node at all. A chapter
     * out of scope is reported and leaves the gate.
     */
    inScope: boolean;
  }[];
  /** Approved items in circulation tagged to no chapter: counted nowhere. */
  outsideChapters: number;
  /** True when at least one chapter is in scope and each of those meets every target. */
  gatePasses: boolean;
};

export type ItemVersion = {
  version: number;
  status: ItemStatus;
  body: ItemBody;
  source: string;
  licence: string;
  attribution: string;
  pool: Pool;
  rejectReason: string | null;
  /** The reviewer's address, kept even after the account is deleted. */
  reviewedBy: string | null;
  reviewedAt: Date | null;
  createdAt: Date;
};

/**
 * `version` is the version the reviewer was looking at. An edit names only
 * what changes, and must change something; the rest carries over.
 */
export type ReviewDecision = { version: number } & (
  /** `confirmDuplicate`: the reviewer has seen the duplicate and keeps this item. */
  | { action: "approve"; confirmDuplicate?: boolean }
  | { action: "reject"; reason: string }
  | {
      action: "edit";
      /** The reviewer knows the edit makes the item another's duplicate, and keeps it. */
      confirmDuplicate?: boolean;
      body?: unknown;
      source?: string;
      licence?: string;
      attribution?: string;
      pool?: string;
    }
);

export type ImportItemsResult =
  | {
      ok: true;
      programmeId: string;
      created: number;
      /** Known items that gained a pending version, or new node tags. */
      revised: number;
      unchanged: number;
    }
  | AdminRefusal
  | { ok: false; reason: "unknown-programme" | "programme-not-signed-off" }
  | { ok: false; reason: "invalid-document"; problems: string[] };

export type ReviewItemResult =
  | { ok: true; version: number; status: "approved" | "rejected" }
  | AdminRefusal
  | {
      ok: false;
      reason:
        | "not-found"
        | "invalid-decision"
        | "stale-version"
        | "nothing-pending"
        | "reason-required"
        | "unchanged"
        | "missing-attribution"
        /** The version repeats another item of its chapter word for word. */
        | "duplicate-unconfirmed"
        /** The checks have not finished on the version: run them again. */
        | "checks-pending"
        /** The maths checker gave no verdict on what the edit would store. */
        | "checks-unavailable";
    }
  /** The maths check failed on the version, or on what the edit would store. */
  | { ok: false; reason: "held-by-checks"; findings: MathsFinding[] }
  | { ok: false; reason: "invalid-item"; problems: string[] };

/** A step the student sees, or the place of one they must find. */
export type PracticeStep = { text: string; expected?: string } | { blank: true };

/** What a student sees of an item: never the answer. */
export type PracticeBody =
  | { prompt: string }
  | {
      prompt: string;
      /**
       * In an order of the student's own. `key` names a choice when
       * answering; it says nothing of the stored order.
       */
      choices: { key: string; text: string }[];
    }
  | {
      title: string;
      stages: {
        kind: ChainStageKind;
        statement: string;
        /**
         * Worked: every step. Half: the given steps, and a blank for each
         * step to complete. Solo: null.
         */
        steps: PracticeStep[] | null;
      }[];
    }
  | { statement: string; durationMinutes: number; totalPoints: number }
  | { text: string };

export type PracticeItem = {
  id: string;
  version: number;
  type: ItemType;
  body: PracticeBody;
  /** Every served item has been approved by a reviewer. */
  teacherChecked: true;
  source: string;
  licence: string;
  attribution: string;
};

export type NodeType =
  | "theme"
  | "chapter"
  | "introduction"
  | "notion"
  | "expected-skill"
  | "demonstration"
  | "algorithm-example"
  | "extension"
  | "repere"
  | "author";

/** One node of the official programme tree. */
export type ProgrammeNode = {
  /** Stable within its programme version, e.g. `AN.1.C3`. */
  code: string;
  type: NodeType;
  /** The official text, verbatim. Formulas are LaTeX between dollar signs. */
  wording: string;
  /** Page of the source document, when known. */
  page: number | null;
  /** True when a formula in the wording was transcribed by eye. */
  transcribed: boolean;
  children: ProgrammeNode[];
};

/**
 * - `draft`: loaded, not yet checked against the source by a reviewer.
 * - `scheduled`: signed off, for a school year that has not started.
 * - `in-force`: signed off and applying this school year.
 * - `retired`: its last school year has ended.
 */
export type ProgrammeStatus = "draft" | "scheduled" | "in-force" | "retired";

export type ProgrammeSummary = {
  id: string;
  key: string;
  title: string;
  status: ProgrammeStatus;
  nodeCount: number;
  transcribedCount: number;
};

export type Programme = {
  id: string;
  key: string;
  subject: string;
  track: string;
  level: string;
  title: string;
  boReference: string;
  nor: string;
  sourceUrl: string;
  /** School years are named by the calendar year they start in. */
  firstSchoolYear: number;
  lastSchoolYear: number | null;
  status: ProgrammeStatus;
  /** The reviewer who checked the tree against the source. */
  signedOffBy: string | null;
  signedOffAt: Date | null;
  nodes: ProgrammeNode[];
  /**
   * `requires` is a node code, or `key#code` for a node of another
   * programme, such as Première.
   */
  prerequisites: {
    node: string;
    requires: string;
    requiresWording: string;
    /** The level of the programme the required node belongs to. */
    requiresLevel: string;
  }[];
};

export type LoadProgrammeResult =
  | { ok: true; id: string }
  | AdminRefusal
  | { ok: false; reason: "already-signed-off" }
  | { ok: false; reason: "invalid-document"; problems: string[] };

export type SignOffResult =
  | { ok: true; status: Exclude<ProgrammeStatus, "draft"> }
  | AdminRefusal
  | {
      ok: false;
      reason:
        | "not-found"
        | "already-signed-off"
        | "unreadable-wording"
        | "prerequisite-on-draft"
        | "loaded-by-you";
    };

/** An admin may also do everything a reviewer does. */
export type Role = "student" | "reviewer" | "admin";

export type AdminRefusal = {
  ok: false;
  reason: "not-signed-in" | "forbidden";
};

export type SetRoleResult =
  | { ok: true }
  | AdminRefusal
  | { ok: false; reason: "invalid-role" | "unknown-account" | "last-admin" };

export type RoleChange = {
  email: string;
  role: Role;
  /** `configuration` for the first admin, seeded at deployment. */
  source: "admin" | "configuration";
  /** The admin who made the change; null for configuration or a deleted admin. */
  changedBy: string | null;
  at: Date;
};

/**
 * - `needs-profile`: signed in, sign-up profile not yet given.
 * - `awaiting-parent`: under 15 at sign-up; locked until a parent confirms.
 * - `active`: may use the app. Reviewers and admins are always active:
 *   they need no student profile.
 * - `waitlisted`: the account was created while the month's AI spend stood
 *   at 80% of the ceiling or more. It can do nothing until an admin admits
 *   it; it then goes on to `needs-profile`.
 */
export type AccountStatus = "needs-profile" | "awaiting-parent" | "active" | "waitlisted";

export type Account = {
  id: string;
  email: string;
  role: Role;
  status: AccountStatus;
  profile: Profile | null;
};

export type Profile = {
  displayName: string;
  sessionYear: number;
  specialities: Speciality[];
  options: Option[];
};

/** What the sign-up form submits. Codes arrive as untrusted strings. */
export type ProfileInput = {
  displayName: string;
  birthYear: number;
  birthMonth: number;
  sessionYear: number;
  specialities: string[];
  options: string[];
  consent: boolean;
  /** Required when the student is under 15. */
  parentEmail?: string;
};

/**
 * `{ ok: true }` also when the address has had its share of links for now:
 * nothing is sent then, and the answer says nothing of the address.
 * `too-many-requests`: the site as a whole has sent too many links this hour.
 */
export type RequestLinkResult =
  | { ok: true }
  | { ok: false; reason: "invalid-email" | "too-many-requests" };

export type SignInResult =
  | { ok: true; sessionToken: string }
  | { ok: false; reason: "invalid" | "used" | "expired" };

export type CompleteProfileResult =
  | { ok: true; status: "active" | "awaiting-parent" }
  | {
      ok: false;
      reason:
        | "not-signed-in"
        | "already-complete"
        /** The account waits for a place: it cannot sign up yet. */
        | "waitlisted"
        | "invalid-display-name"
        | "invalid-birth-date"
        | "invalid-session-year"
        | "invalid-specialities"
        | "invalid-options"
        | "consent-required"
        | "parent-email-required"
        | "invalid-parent-email"
        /** Too many emails to parents for now: see `changeParentEmail`. */
        | "too-many-requests";
    };

export type ChangeStudyChoicesResult =
  | { ok: true }
  | {
      ok: false;
      reason:
        | "not-signed-in"
        | "not-active"
        | "invalid-specialities"
        | "invalid-options";
    };

/** `expired`: the link is older than 30 days, or the sign-up is. */
export type ParentalConsentResult =
  | { ok: true }
  | { ok: false; reason: "invalid" | "expired" };

export type ChangeParentEmailResult =
  | { ok: true }
  | {
      ok: false;
      reason:
        | "not-signed-in"
        | "not-awaiting-parent"
        | "invalid-parent-email"
        /**
         * Three emails to a parent a day per account, five in all while the
         * parent has not answered, three a day to one parent address across
         * accounts, or a hundred a day for the whole site.
         */
        | "too-many-requests";
    };

export { openSessionYears, parentNotice } from "./profile.ts";
export {
  BACKUP_DAYS,
  CONVERSATION_DAYS,
  IDLE_LIMIT_DAYS,
  IDLE_LIMIT_MONTHS,
  SIGN_UP_DAYS,
  WARNING_DAYS,
} from "./retention-rules.ts";
export { LINK_LIFETIME_MINUTES, SESSION_LIFETIME_MS } from "./sign-in.ts";

export function createApp(deps: AppDeps): App {
  return {
    ...signInOperations(deps),
    ...profileOperations(deps),
    ...roleOperations(deps),
    ...programmeOperations(deps),
    ...contentOperations(deps),
    ...itemCheckOperations(deps),
    ...coverageOperations(deps),
    ...practiceOperations(deps),
    ...chainOperations(deps),
    ...errorOperations(deps),
    ...flagOperations(deps),
    ...learnerOperations(deps),
    ...examSpecOperations(deps),
    ...reviewOperations(deps),
    ...todayOperations(deps),
    ...tutorOperations(deps),
    ...usageOperations(deps),
    ...distressOperations(deps),
    ...checkpointOperations(deps),
    ...accountDataOperations(deps),
    ...evaluationOperations(deps),
    ...dashboardOperations(deps),
    ...displayOperations(deps),
    ...tokenUsageOperations(deps),
    ...healthOperations(deps),
  };
}
