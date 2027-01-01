/**
 * What the snapshot reads have spent of GitHub's GraphQL allowance in the last hour, and what is left of it, read off the `rateLimit` field each of their queries asks for, which GitHub does not charge (HEY-692).
 * @module
 */
import type { Clock } from "../pull-snapshot.types.ts";
import type { QueryAnswer, Spend, SpendReading, Spent } from "./spend.types.ts";

const HOUR_MS = 3_600_000;
/** The App's hourly allowance where no answer has said it yet. */
const USUAL_LIMIT = 5000;
/** The share of the limit the list and the events may spend in an hour before they slow down. What is left up to half of the limit is room for the list at its slow pace, and for what a person or a merge decision asks. */
const EVENT_SHARE = 0.4;
/** Below this share of the limit left, the allowance is low. Exactly this share is not. */
const LOW_SHARE = 0.2;
/** What a page of the list costs where its answer does not say, and what every other query costs. */
const LIST_POINTS = 6;

/**
 * The spend of one code host's snapshot reads.
 * @param now the clock, in ms
 */
export function spendOf(now: Clock): Spend {
  const spent: Spent[] = [];
  let last: SpendReading | null = null;
  return {
    note: (answer, isList) => {
      const reading = readingOf(answer);
      spent.push({ at: now(), points: reading?.cost ?? (isList ? LIST_POINTS : 1) });
      last = reading ?? last;
    },
    isTight: () => isLow(last, now()) || totalOfHour(spent, now()) >= (last?.limit ?? USUAL_LIMIT) * EVENT_SHARE,
  };
}

/** Whether the allowance `last` read is low at `now`. PURE. */
const isLow = (last: SpendReading | null, now: number): boolean => last !== null && now < last.resetsAt && last.remaining < last.limit * LOW_SHARE;

/** The points of `spent` in the hour before `now`, which drops the older ones. */
function totalOfHour(spent: Spent[], now: number): number {
  while (spent.length > 0 && spent[0].at <= now - HOUR_MS) spent.shift();
  return spent.reduce((sum, each) => sum + each.points, 0);
}

/** The `rateLimit` of a query's `answer`, or null when it holds none. PURE. */
function readingOf(answer: string): SpendReading | null {
  try {
    return fieldsOf(JSON.parse(answer) as QueryAnswer | null);
  } catch {
    return null;
  }
}

function fieldsOf(answer: QueryAnswer | null): SpendReading | null {
  const field = answer?.data?.rateLimit;
  const [cost, remaining, limit] = [field?.cost, field?.remaining, field?.limit].map(Number);
  const resetsAt = Date.parse(String(field?.resetAt));
  return [cost, remaining, limit, resetsAt].every((value) => Number.isFinite(value)) ? { cost, remaining, limit, resetsAt } : null;
}
