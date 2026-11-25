// How long the app keeps what it keeps. The retention job applies these;
// the pages, the emails, and the privacy notice state them. One place, so
// that what the student reads is what the job does.

/** An account idle this long is deleted, once it was warned. Twelve months. */
export const IDLE_LIMIT_DAYS = 365;

/** The same, as the pages and emails say it. */
export const IDLE_LIMIT_MONTHS = 12;

/** How long before deletion the warning goes out, at least. */
export const WARNING_DAYS = 30;

/** A tutor message is removed this long after it was written. */
export const CONVERSATION_DAYS = 90;

/**
 * An unfinished sign-up is deleted after this long: an account with no
 * profile, from its creation, admission, or last activity; one still
 * waiting for a parent, from the profile. A parent's link lapses as soon.
 */
export const SIGN_UP_DAYS = 30;

/**
 * The nightly backups of the database are kept this long (ADR 0003): what
 * is deleted, by a student or by the retention job, survives in them until
 * then. Set by the server's backup schedule, not by the app.
 */
export const BACKUP_DAYS = 7;
