// @ts-check
/**
 * module: a person parks their own After-merge check until a date (HEY-493). Parking writes `dueAt` and `readAgain`, the fields a verifier's `read-again` writes, and whether a check is parked is worked out from them and the clock,
 * so it comes back on its day with no sweep. The page imports this file, so it imports nothing that needs Node.
 */
import { escalationItem } from "../decisions/escalation.ts";
import { closedSentence, evidenceRefusal } from "./checks.ts";
import { withoutKeys } from "../../lib/values/without-keys.ts";
import type { CheckRecord, ChecksFile } from "./check-record.types.ts";
import type { Transition } from "./checks.types.ts";
import type { ParkDays, ParkedRecord, ParkOptions } from "./park.types.ts";

/** The longest a check is parked, in days. */
export const MAX_PARK_DAYS = 90;
const DAY_MS = 24 * 60 * 60 * 1000;

/** The UTC day of `at`, as `YYYY-MM-DD`. PURE. */
export const dayOf = (at: number): string => new Date(at).toISOString().slice(0, 10);

/** Whether `check` is an open person's check, on an item of the escalation list, parked until after `now`. PURE. */
export function isParked(check: CheckRecord, now: number): check is ParkedRecord {
  const { state, runner, escalation, readAgain, dueAt = now } = check;
  return state === "open" && runner === "person" && escalationItem(escalation) !== undefined && readAgain !== undefined && dueAt > now;
}

/** `file` with check `id` parked as `request` asks at `now`; or the refusal, which changes nothing. PURE. */
export function parkCheck(file: ChecksFile, id: string, { request, now }: ParkOptions): Transition {
  const { by, evidence, until, who } = request;
  const asked = by === "person" ? reasonRefusal(evidence) ?? untilRefusal(until, now) : "only a person parks a check: a verifier run ends read-again";
  if (asked !== null) return { ok: false, status: 400, error: asked };
  const check = file.checks[id];
  if (check === undefined) return { ok: false, status: 404, error: `no After-merge check ${id}` };
  const refusal = checkRefusal(check);
  if (refusal !== null) return { ok: false, status: 409, error: refusal };
  const readAgain = { times: (check.readAgain?.times ?? 0) + 1, why: evidence.trim(), ...(who === undefined ? {} : { who }) };
  const parked: CheckRecord = { ...withoutKeys(check, "sentAt", "overdueAt"), dueAt: Date.parse(until as string), readAgain };
  return { ok: true, file: { checks: { ...file.checks, [id]: parked } }, check: parked };
}

/** Why the reason a check waits, the `evidence` of its park, is refused, or null. PURE. */
const reasonRefusal = (evidence: string): string | null => (evidence.trim() === "" ? "evidence must say, in one line, why the check waits" : evidenceRefusal(evidence));

/** Why `until` is not a day a check may be parked until at `now`, or null. PURE. */
function untilRefusal(until: unknown, now: number): string | null {
  if (!isDate(until)) return "until must be a date, such as 2027-01-15";
  const { today, first, last } = parkDays(now);
  if (until < first) return `until must be a day after today (${today}, UTC)`;
  return until > last ? `until must be at most ${MAX_PARK_DAYS} days on, by ${last}` : null;
}

/** Today at `now`, and the first and last day a check may be parked until, all UTC days. PURE. */
export function parkDays(now: number): ParkDays {
  const today = Date.parse(dayOf(now));
  return { today: dayOf(today), first: dayOf(today + DAY_MS), last: dayOf(today + MAX_PARK_DAYS * DAY_MS) };
}

/** Whether `value` is `YYYY-MM-DD` and a real calendar day: `2027-02-30` is refused, never rolled over. PURE. */
function isDate(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const at = Date.parse(value);
  return Number.isFinite(at) && dayOf(at) === value;
}

/** Why `check` cannot be parked, or null. PURE. */
function checkRefusal(check: CheckRecord): string | null {
  const { id, state, runner, escalation } = check;
  if (state !== "open") return closedSentence(check);
  if (runner === "agent") return `${id} is an agent's check, which only a verifier run postpones`;
  const isListed = runner === "person" && escalationItem(escalation) !== undefined;
  return orgCheckRefusal(check) ?? (isListed ? null : `${id} is on no item of the escalation list, so it waits on no person and cannot be parked`);
}

/** Why `check` is not a person's to act on because it is the board's or a follow-up ticket's, or null: its `id` names it and its `runner` says whose it is. PURE. */
export function orgCheckRefusal({ id, runner }: CheckRecord): string | null {
  if (runner === "board") return `${id} is the board's check, which the board watches itself`;
  return runner === "ticket" ? `${id} waits for the follow-up ticket that does its work` : null;
}
