// The exams are sat in France and the students live there: a day starts at
// midnight in Paris. Days are written `YYYY-MM-DD`.

const DAY_MS = 24 * 60 * 60_000;
const HOUR_MS = 60 * 60_000;

/** The Swedish locale writes a date YYYY-MM-DD. */
const dayFormat = new Intl.DateTimeFormat("sv-SE", {
  timeZone: "Europe/Paris",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

const hourFormat = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Europe/Paris",
  hour: "2-digit",
  hourCycle: "h23",
});

/** The calendar day in Paris at that instant. */
export const parisDay = (at: Date): string => dayFormat.format(at);

/** The day `count` days after the given one; before it when negative. */
export function addDays(day: string, count: number): string {
  return new Date(Date.parse(day) + count * DAY_MS).toISOString().slice(0, 10);
}

/** Whole days from one day to another; negative when the second is earlier. */
export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(to) - Date.parse(from)) / DAY_MS);
}

/** The instant the day starts in Paris. */
export function parisMidnight(day: string): Date {
  // Paris is one hour ahead of UTC in winter and two in summer; the clocks
  // change at 2 or 3 in the morning, so midnight always exists once.
  for (const ahead of [1, 2]) {
    const candidate = new Date(Date.parse(day) - ahead * HOUR_MS);
    if (parisDay(candidate) === day && hourFormat.format(candidate) === "00") {
      return candidate;
    }
  }
  throw new Error(`No midnight in Paris on ${day}`);
}
