// @ts-check
/**
 * The operator's `check_now` (HEY-469): an open `agent` check that waits for its `dueAt` becomes due now. Its count of reads stays, so `MAX_READS_AGAIN` holds. PURE.
 */
import { withoutKeys } from "../../../lib/values/without-keys.ts";
import type { CheckRecord, ChecksFile } from "../check-record.types.ts";
import { closedSentence } from "../checks.ts";
import type { Transition } from "../checks.types.ts";
import type { CheckNow } from "./check-now.types.ts";

/** `file` with check `id` due at `now` and no longer waiting for an event, with `who` asked when given; or the refusal, which changes nothing. */
export function checkNow(file: ChecksFile, id: string, { now, who }: CheckNow): Transition {
  const check = file.checks[id];
  if (check === undefined) return { ok: false, status: 404, error: `no After-merge check ${id}` };
  const refusal = refusalOf(check, now);
  if (refusal !== null) return { ok: false, status: 409, error: refusal };
  const due: CheckRecord = { ...withoutKeys(check, "waitsFor"), dueAt: now, calledNow: { at: now, ...(who !== undefined && { who }) } };
  return { ok: true, file: { checks: { ...file.checks, [id]: due } }, check: due };
}

/** Why check `check` cannot be made due at `now`, or null when it waits for a time. */
function refusalOf(check: CheckRecord, now: number): string | null {
  const { id, state, runner, needs, dueAt, verifier } = check;
  if (state !== "open") return closedSentence(check);
  if (runner === "board") return `${id} is the board's check, which the board watches itself`;
  if (runner === "ticket") return `${id} waits for the follow-up ticket that does its work, not for a time`;
  if (runner !== "agent") return `${id} is a person's check, which no verifier run takes`;
  if (needs !== undefined && needs.routedTo === undefined) return `${id} waits for the capability ${needs.capability}, not for a time`;
  if (dueAt === undefined) return `${id} waits for no time; it starts once its change is installed and a place is free`;
  if (dueAt > now) return null;
  return `${id} is due already, and ${(verifier?.run ?? null) === null ? "no verifier run holds it yet" : "a verifier run holds it"}`;
}
