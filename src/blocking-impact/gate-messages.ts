/**
 * The words the blocking gate writes: the row comments on held rows, what a woken holder and the product-manager are told, and the deadlock wording. Pure text, with no I/O.
 */
import { deadlockKey, pathText } from "../readings/b4-cycle.ts";
import type { Sighting } from "../readings/b4-cycle.types.ts";

export const BLOCKING_MIN_MINUTES = 30;

/** Who a cycle goes to when its holder's wake did not break it, or when nobody is known to hold the pull request. */
export const DEADLOCK_ESCALATION_SESSION = "orchestrator";

/** Who a standing gridlock goes to once the holder's wake has not cleared it (agent-org#1426): the queue's owner, who can narrow or re-sequence the shelved rows, which the holder cannot. */
export const BLOCKING_ESCALATION_SESSION = "product-manager";

const NAMED_ROWS = 12;

export type Incident = { holder: string; since: number; minutes: number; rows: number[]; heldRows: number[]; heldIn?: string | null };

/** A holder's pull request among the shelvings: its name, and its `reviewDecision` (`null` when none is recorded). */
export type PullRequestState = { pr: string; review: string | null };

/**
 * The row write on each held row of an escalated episode. The marker keeps a later tick from reading it as new.
 * @param incident the escalated episode
 */
export function escalationRowComment(incident: Incident): string {
  return `<!-- lock-gridlock-escalated: ${incident.holder} since ${new Date(incident.since).toISOString()} -->\n`
    + `**Escalated to ${BLOCKING_ESCALATION_SESSION}:** \`${incident.holder}\` was woken at ${BLOCKING_MIN_MINUTES} minutes and this row still holds ${incident.rows.length} shelved rows at ${incident.minutes} minutes. `
    + "The queue is theirs to decide: narrow, split or re-sequence.";
}

/**
 * What product-manager is told when the holder's wake has not cleared a standing shelving (agent-org#1426): the holder, its row, the shelved rows, the minutes, and the three ways out, in order.
 * @param incident the escalated episode
 * @param pullRequest the holder's pull request state, or `undefined` when none is read
 */
export function escalationText(incident: Incident, pullRequest: PullRequestState | undefined): string {
  const { holder, rows, heldRows, minutes } = incident;
  const held = heldRows.length === 0 ? "no row the gate can name" : `row ${rowList(heldRows)}`;
  const state = pullRequest === undefined ? `${holder} has no open pull request the gate could read` : `${holder}'s pull request ${pullRequest.pr} has review decision ${pullRequest.review ?? "none"}`;
  return `escalation of the wake already sent to ${holder}: ${holder} holds ${held} and has shelved ${rows.length} ready rows behind it for ${minutes} minutes (${rowList(rows)}), `
    + `and it has not landed, split or released. Three ways out, in this order: (1) ${holder} lands its change on ${held} (${state}); `
    + `(2) ${holder}'s Region splits or narrows, a row amendment for you to make; (3) the shelved rows are re-sequenced behind ${held} by blocked-by. This order releases no claim.`;
}

/** @param numbers `#1 #2 ...`, cut after `NAMED_ROWS` with the count of the rest */
export function rowList(numbers: number[]): string {
  const named = numbers.slice(0, NAMED_ROWS).map((n) => `#${n}`).join(" ");
  return numbers.length > NAMED_ROWS ? `${named} +${numbers.length - NAMED_ROWS} more` : named;
}

/**
 * The row write on a held row: the same fact for the seat that owns it, with no turn spent (a report that needs no decision is a row write).
 * @param incident the episode the row write reports
 */
export function rowComment(incident: Incident): string {
  return `<!-- lock-gridlock: ${incident.holder} since ${new Date(incident.since).toISOString()} -->\n`
    + `**This row shelves ${incident.rows.length} ready rows** (${rowList(incident.rows)}) and has for ${incident.minutes} minutes: the gate cannot offer them while \`${incident.holder}\` holds this Region. `
    + "Land, split or release.";
}

/**
 * What the holder is woken with: the count, the minutes and the rows, and the three ways out.
 * @param incident the episode the holder is woken for
 */
export function wakeText(incident: Incident): string {
  const held = incident.heldRows.length > 0 ? ` behind ${rowList(incident.heldRows)}` : "";
  return `you are blocking ${incident.rows.length} rows; land, split or release. These ready rows have been shelved${held} for ${incident.minutes} minutes `
    + `(B4: no two rows are worked on the same file at once): ${rowList(incident.rows)}. Land the work, split the Region so the rows stop overlapping it, or release the claim.`;
}

/**
 * What the holder of a cycle's pull request is woken with, once: the cycle in one sentence and the two ways out, the cheaper first by the chairman's word (agent-org#5009).
 * @param given the cycle's sighting
 * @param given.pr the pull request in the cycle
 * @param given.shelved the row B4 shelves behind it
 * @param given.path the rows the cycle runs through
 * @param given.files the files B4 read as overlapping, when it names them
 */
export function deadlockWakeText({ pr, shelved, path, files }: Sighting): string {
  const overlap = files === undefined ? "" : ` (the overlap B4 read: ${files})`;
  return `your pull request ${pr} is in a circular wait no tick will clear: it closes ${pathText(path)}, and B4 shelves #${shelved} behind ${pr} because ${pr} touches its files${overlap}, `
    + `so ${pr} cannot merge before #${shelved} is done and #${shelved} cannot be offered before ${pr} is gone. Break it now, in whichever direction is cheaper: `
    + `(1) narrow ${pr} to drop the overlapping file, so B4 stops shelving #${shelved}; or (2) if #${shelved}'s change is small and inside your Region, take it into ${pr} and close it there. `
    + `If the cycle is still standing on the next tick, the gate files an incident naming #${shelved} and ${pr} and wakes ${DEADLOCK_ESCALATION_SESSION}.`;
}

/**
 * The row write on each of the two rows an escalated cycle names. The marker keeps a second tick from reading it as new.
 * @param deadlock the cycle's sighting
 * @param given the holder woken, the time the cycle was first read, and the minutes it stood
 * @param given.woke the session woken once, or `null`
 * @param given.minutes how long the cycle has stood
 * @param given.since when the cycle was first read, in ms
 */
export function deadlockRowComment(deadlock: Sighting, { woke, minutes, since }: { woke: string | null; minutes: number; since: number }): string {
  return `<!-- b4-deadlock: ${deadlockKey(deadlock)} since ${new Date(since).toISOString()} -->\n**${deadlockEscalationText(deadlock, { woke, minutes })}**`;
}

/**
 * What the escalation is woken with, and what the two rows are told: both rows named, the cycle, and whom it was put to before.
 * @param sighting the cycle's sighting
 * @param sighting.pr the pull request in the cycle
 * @param sighting.shelved the row B4 shelves behind it
 * @param sighting.path the rows the cycle runs through
 * @param outcome the holder woken and how long the cycle stood
 * @param outcome.woke the session woken once, or `null` when none was known
 * @param outcome.minutes how long the cycle has stood
 */
export function deadlockEscalationText({ pr, shelved, path }: Sighting, { woke, minutes }: { woke: string | null; minutes: number }): string {
  const before = woke === null
    ? `No session is known to hold ${pr}, so nobody was woken before this.`
    : `${woke} was woken once with the instruction to narrow ${pr} or take #${shelved}'s change in, and the cycle was still standing on the next tick.`;
  return `circular wait: ${pr} closes ${pathText(path)}, and B4 shelves #${shelved} behind ${pr}: neither can move, and it has stood for ${minutes} minutes (first read to now). ${before} `
    + `Decide the direction: narrow ${pr} off the overlapping file, take #${shelved}'s change into ${pr}, or release one of the two claims.`;
}
