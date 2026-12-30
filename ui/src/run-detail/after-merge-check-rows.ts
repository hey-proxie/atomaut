/**
 * The After-merge checks of a ticket as the Run detail draws them: one row per check, with its line, who runs it, where it stands and what is known of it.
 */
import { ageOf } from "../../../src/ticket-mode/after-merge/checks/standing.ts";
import type { TicketCheck } from "../api/types.ts";
import type { CheckRow, CheckStateWords } from "./after-merge-check-rows.types.ts";
const CHECK_RUNNER: Readonly<Record<TicketCheck["runner"], string>> = { board: "the board", agent: "a verifier run", ticket: "a follow-up ticket", person: "a person", session: "the person's session (retired)" };
const CHECK_STATE: Readonly<Record<TicketCheck["state"], CheckStateWords>> = {
  open: { state: "Open", tone: "open" }, passed: { state: "Passed", tone: "passed" }, failed: { state: "Failed", tone: "failed" }, superseded: { state: "Superseded", tone: "superseded" },
};
const CLOSED_BY: Readonly<Record<NonNullable<TicketCheck["closedBy"]>, string>> = { board: "the board", agent: "a verifier run", person: "a person", session: "the person's session" };

const WAITING_FOR: Readonly<Record<NonNullable<TicketCheck["waitingFor"]>, string>> = { run: "waiting for a free run", release: "waiting for a release that carries the change" };

/**
 * A day and a minute in UTC, as a row says when a window closes.
 * @param at the time, in milliseconds since the epoch
 */
const stampOf = (at: number): string => new Date(at).toISOString().slice(0, 16).replace("T", " ");

/**
 * The rows of a ticket's After-merge checks, oldest first; none when the instance sent none (an instance from before A11-302 sends no `afterMergeChecks`). PURE.
 * @param checks the ticket's checks, or undefined when the instance sent none
 * @param now the time the rows are worked out at, in milliseconds
 */
export const checkRowsOf = (checks: readonly TicketCheck[] | undefined, now: number): CheckRow[] =>
  (checks ?? []).map((check) => ({ id: check.id, line: check.line, runner: CHECK_RUNNER[check.runner], ...CHECK_STATE[check.state], detail: checkDetail(check, now) }));

/**
 * What a row says beyond its state: an open check's watch and window, why no run holds it, or why it was handed to an agent; a closed one's evidence and who closed it, and what became of a failure. PURE.
 * @param check the check the row draws
 * @param now the time the row is worked out at, in milliseconds
 */
function checkDetail(check: TicketCheck, now: number): string {
  if (check.state === "open") return openCheckDetail(check, now);
  const followUp = check.state === "failed" ? followUpWords(check) : [];
  return [check.result ?? "", check.closedBy === undefined ? "" : `closed by ${CLOSED_BY[check.closedBy]}`, ...followUp].filter((part) => part !== "").join(" · ");
}

function openCheckDetail(check: TicketCheck, now: number): string {
  const watching = check.watching === null ? [] : [`Watching ${check.watching}${check.windowEnds === null ? "" : ` until ${stampOf(check.windowEnds)} UTC`}`];
  const handed = check.handedOff === undefined ? [] : [`handed to an agent: ${check.handedOff}`];
  const due = check.dueAt === undefined ? [] : [`due ${stampOf(check.dueAt).slice(0, 10)}`];
  const needs = check.needs === undefined ? [] : [`cannot run here: needs ${check.needs.capability}${whereNeedsWent(check.needs)}`];
  const waiting = check.waitingFor === undefined ? [] : [WAITING_FOR[check.waitingFor]];
  return [...watching, ...due, ...needs, ...workWords(check), ...handed, ...waiting, `listed ${ageOf(check.listedAt, now)} ago`].join(" · ");
}

/** Where the `work` an open check needs stands, by its `runner`: none for a check that needs none. PURE. */
function workWords({ runner, work }: TicketCheck): string[] {
  if (work === undefined) return [];
  if (runner !== "ticket") return work.doneBy === undefined ? [] : [`work done by ${work.doneBy}`];
  const asked = work.request === undefined ? "" : `, ticket requested (${work.request})`;
  return [`needs work: ${work.title}${work.tickets === undefined ? asked : `, waiting for ${work.tickets.join(", ")}`}`];
}

/** Where the check whose `needs` this machine lacks was sent: the machine it was routed to, else the ticket requested for one (none when an instance sends `null` or nothing). PURE. */
function whereNeedsWent(needs: NonNullable<TicketCheck["needs"]>): string {
  if (needs.routedTo !== undefined) return `, routed to ${needs.routedTo}`;
  return typeof needs.request === "string" ? `, ticket requested (${needs.request})` : "";
}

/** What a failed check's `followUp` and `hasNoFollowUp` say of its follow-up, nothing while it is undecided. PURE. */
function followUpWords({ followUp, hasNoFollowUp }: TicketCheck): string[] {
  if (hasNoFollowUp) return ["no follow-up"];
  return followUp ? [`follow-up filed (${followUp})`] : [];
}
