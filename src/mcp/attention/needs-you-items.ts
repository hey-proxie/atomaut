/** The items for runs whose card reads Needs you, a trust dialog the board should have prevented as its own kind. */
import { isParked } from "../../ticket-mode/board-view/crashed-blockers.ts";
import { hasOwnReason, isDeclarationUnread } from "../../ticket-mode/board-view/declaration-wait.ts";
import type { PlanStep } from "../../ticket-mode/board-view/plan-steps.types.ts";
import { stalledAfterMerge } from "../../ticket-mode/board-view/plan-steps/after-merge.ts";
import { remainingStepOf } from "../../ticket-mode/board-view/plan-steps/after-merge.ts";
import { runStatus } from "../../ticket-mode/board-view/pull-status-and-notes/status-and-holds.ts";
import { reasonOf } from "../../ticket-mode/board-view/run-reason.ts";
import { namingItsStop } from "../../ticket-mode/board-view/run-reason/stop-naming.ts";
import type { ViewEntry } from "../../ticket-mode/board-view/view-types-and-filters.ts";
import { openPulls } from "../../ticket-mode/board-view/view-types-and-filters.ts";
import { startCallsOf } from "../../ticket-mode/plan-stops/start-calls.ts";
import { idlePassOf } from "../../ticket-mode/queue/queue-pass-ending.ts";
import { isDefectSentence } from "../../ticket-mode/run-environment/trust-defect.ts";
import type { AttentionItem } from "../needs-attention.types.ts";
import { answersWith, paneShows, paneWords } from "./dialog-words.ts";

/** Does the card of `entry`, a run not finished, show a trust dialog the board's pre-trust should have prevented (A11-511, `trust-defect.ts`)? PURE. */
const isShowingTrustDefect = (entry: ViewEntry): boolean => entry.phase !== "finished" && entry.prompt !== undefined && isDefectSentence(entry.prompt);

/**
 * Each of `entries` whose card reads Needs you, at `now`, on a trust dialog for a folder the board made: a defect of the board's pre-trust (A11-511), listed once, here and not as
 * `needs-you`. It is still a person's answer to give. PURE.
 */
export function trustDefectItems(entries: readonly ViewEntry[], now: number): AttentionItem[] {
  return entries.filter((entry) => runStatus(entry, entries) === "needs-you" && isShowingTrustDefect(entry)).map((entry) => {
    const key = entry.ticket.key;
    const said = namedAtDialog(entry, reasonOf(entry, now).line ?? entry.prompt ?? "");
    const act = `${paneShows(entry)}a person answers the dialog${answersWith(entry)}, and the board's pre-trust (claude-trust.ts) is at fault`;
    return { kind: "trust-defect", key, reason: `${said}${paneWords(entry)}`, since: entry.finishedAt ?? null, act };
  });
}

/**
 * Each run whose card reads Needs you, with the card's line, the question one click away, and the pane a running one shows its dialog in; a trust defect is listed as its own kind instead. PURE.
 * @param entries the view entries of the board's queue
 * @param now the current time in ms
 */
export function needsYouItems(entries: readonly ViewEntry[], now: number): AttentionItem[] {
  return entries.filter((entry) => runStatus(entry, entries) === "needs-you" && !isShowingTrustDefect(entry)).map((entry) => {
    const { line, question } = reasonOf(entry, now);
    const remaining = remainderBehind(entry, line);
    const key = entry.ticket.key;
    const said = `${namedAtDialog(entry, line ?? entry.outcome?.reason ?? entry.prompt ?? "the run asks a person")}${remaining === null ? "" : `. What remains is step ${remaining.step} of ${remaining.of}: ${QUEUE_ACT(key)} starts it`}`;
    const reason = `${question === null ? said : `${said}; question: ${question}`}${paneWords(entry)}`;
    const unread = unreadStop(entry);
    if (unread !== null) return { kind: "needs-you", key, reason, since: unread.since, act: unreadAct(key) };
    return { kind: "needs-you", key, reason, since: entry.finishedAt ?? null, act: remaining === null ? needsYouAct(entry) : QUEUE_ACT(key) };
  });
}

/** The failed or overdue read of its merged pull requests' declaration that has `entry` in the lane (HEY-408), or null when something else does. PURE. */
const unreadStop = (entry: ViewEntry): NonNullable<ViewEntry["declarationUnread"]> | null => (isDeclarationUnread(entry) && !hasOwnReason(entry) ? (entry.declarationUnread ?? null) : null);

/** What acts on the run `key`, whose declaration could not be read: no new run, since its work has merged and the read is tried again by itself. PURE. */
const unreadAct = (key: string): string => `no run is needed: the board reads it again at every refresh; mend what stops the read, or dismiss(key: "${key}", confirm: true) once nothing is left for the run`;

/** `said` of the run `entry`, naming its escalation item as its card does (HEY-136) while it waits at a dialog, whose words reach here unnamed. PURE. */
const namedAtDialog = (entry: ViewEntry, said: string): string => (entry.waiting === true ? namingItsStop(entry, said) : said);

/** The tool call that starts the plan step the finished run `key` left: `queue` queues it, where `retry` would only make the run's pull requests again (HEY-106). */
const QUEUE_ACT = (key: string): string => `queue(keys: ["${key}"])`;

/** The plan step that remains behind the card's `line` for `entry`, when that line is the stall of a merged partial pull request (`stalledAfterMerge`) and the plan still has a step after it ({@link remainingStepOf}); else null. A parked run is released first, and `queue` starts none. PURE. */
function remainderBehind(entry: ViewEntry, line: string | null): PlanStep | null {
  const stalled = isParked(entry) ? null : stalledAfterMerge(entry);
  return stalled !== null && line?.includes(stalled) === true ? remainingStepOf(entry) : null;
}

/**
 * What acts on a run that reads Needs you: a dialog is read with `pane` and answered with `pane_input` (HEY-5) or in its terminal, while the run holds a workspace (A11-479); a merge note is a person's; anything else is answered on the ticket and the run sent back to work. PURE.
 * @param entry the card of the run that reads Needs you
 */
function needsYouAct(entry: ViewEntry): string {
  if (entry.phase !== "finished") return `${paneShows(entry)}answer the dialog${answersWith(entry)}`;
  if (entry.mergeNote !== undefined) return "no board action: a person merges it, or decides why it is not merging";
  const key = entry.ticket.key;
  if (entry.handedBack !== undefined && idlePassOf(entry) !== null) return `${QUEUE_ACT(key)} starts the next pass; or close the ticket if the loop is done`;
  return decideThenAct(entry);
}

/** What acts on `entry`, a finished run that asks a person: the calls the board takes in its present state ({@link startCallsOf}), and Dismiss while it has no open pull request, which the tool refuses. PURE. */
function decideThenAct(entry: ViewEntry): string {
  const calls = startCallsOf(entry);
  const dismiss = openPulls(entry).length === 0 ? `dismiss(key: "${entry.ticket.key}", confirm: true) once nothing is left for the run` : null;
  if (calls.length === 0) return dismiss ?? "no board action: a person decides on its pull request";
  const start = `record the person's decision in the ticket's Decisions, then ${calls.join(" or ")}`;
  return dismiss === null ? start : `${start}; or ${dismiss}`;
}
