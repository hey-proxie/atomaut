/**
 * The tick's side of a `blocked` worker: who is told to declare or decide, the instruction sent, and the memory of who was told.
 */
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { DEFAULT_ANSWERER } from "../decisions/decided-by.ts";
import { herdrAgentName, herdrRun } from "../agents/herdr-agents.ts";
import type { BlockedTellPlan, ReportLine, SeatListing, SendInstruction, TellBlockedArguments, TellBlockedResult } from "./tell-blocked.types.ts";

/** The host state entry remembering which `blocked` sessions were already told, so one stall is one instruction. */
export const BLOCKED_TOLD_FILE = "blocked-told.json";

/**
 * WHO IS TOLD. A `blocked` pane is a session asking a person (a menu, a permission prompt, a question) in an org where nobody reads it. Only a worker
 * is told to declare `blocked <row> <reason>`: that instruction is meaningless to a reviewer or a standing seat, which keep the report line alone.
 * @param label the seat's label, as the roster names it
 */
export const isWorkerSession = (label: string): boolean => label.startsWith("worker-");

/**
 * THE TICK'S SIDE OF IT: read who was told, send to who was not, remember exactly those that were sent. `send` throws for a pane herdr would not
 * take it from; that session is left OUT of the memory so the next tick tries again, and is named on `report` so it is not silent. A memory that
 * cannot be read is "told nobody" (a repeat instruction is a nuisance; a lost one is the stall this exists to end). Returns the sessions sent to,
 * and the `blocked` labels NOT told (not a worker, or a failed send), which the tick still reports as it always did.
 * A seat on the limit menu is neither told nor reported as untold: it waits on a choice the instruction cannot answer, and `freeLimitMenuSeats` in `wake.ts` frees it.
 * @param opts the tick's inputs
 * @param opts.roster the seats, by label and status, as the listing gives them
 * @param opts.path the file that remembers who was told
 * @param opts.send sends one instruction to a label, and throws when herdr cannot take it
 * @param opts.report receives the lines the tick reports
 * @param opts.onLimitMenu says whether a seat is on the limit menu
 */
export function tellBlocked({ roster: listing, path, send, report = () => {}, onLimitMenu = (label) => isLimitMenu(paneOf(label)) }: TellBlockedArguments): TellBlockedResult {
  const roster = listing.filter((a) => !(a.status === "blocked" && onLimitMenu(a.label)));
  const before = toldBefore(path);
  const { send: due, told } = blockedToTell(roster, before);
  const sent = sendInstructions(due, send, report);
  const after = [...told, ...sent];
  if (!hasSameLabels(after, before)) writeTold(path, after);
  const blocked = roster.filter((a) => a.status === "blocked").map((a) => a.label);
  return { sent, untold: blocked.filter((label) => !after.includes(label)) };
}

/**
 * Whether two lists name the same labels, in any order.
 * @param first the first list of labels
 * @param second the second list of labels
 */
function hasSameLabels(first: string[], second: string[]): boolean {
  return sortedLabelsJson(first) === sortedLabelsJson(second);
}

/**
 * The labels in sorted order, as JSON, so two lists can be compared as sets.
 * @param labels the labels to sort
 */
function sortedLabelsJson(labels: string[]): string {
  return JSON.stringify(labels.toSorted((a, b) => Number(a > b) - Number(a < b)));
}

function toldBefore(path: string): string[] {
  try {
    const parsed = JSON.parse(readFileSync(path, "utf8"));
    return Array.isArray(parsed) ? parsed.filter((x) => typeof x === "string") : [];
  } catch {
    return [];
  }
}

function sendInstructions(due: string[], send: SendInstruction, report: ReportLine): string[] {
  const sent: string[] = [];
  for (const label of due) {
    if (didSend(label, send, report)) sent.push(label);
  }
  return sent;
}

function didSend(label: string, send: SendInstruction, report: ReportLine): boolean {
  try {
    send(label, blockedInstruction(label));
    return true;
  } catch (error: any) {
    report(`BLOCKED ${label}: the declare-or-decide instruction could not be sent (${String(error?.message ?? error).split("\n", 1)[0]}); it is tried again next tick.`);
    return false;
  }
}

function writeTold(path: string, after: string[]): void {
  const parent = path.slice(0, Math.max(0, path.lastIndexOf("/"))) || ".";
  mkdirSync(parent, { recursive: true });
  writeFileSync(`${path}.tmp`, `${JSON.stringify(after)}\n`);
  renameSync(`${path}.tmp`, path);
}

/**
 * The recent screen of a seat, or `null` when herdr cannot give it.
 * @param label the seat whose screen is read
 */
function paneOf(label: string): string | null {
  try {
    return herdrRun(["--session", "org", "agent", "read", herdrAgentName(label), "--source", "recent", "--lines", "40"]);
  } catch {
    return null;
  }
}

/**
 * agent-org#1412: THE LIMIT MENU, the screen Claude Code draws in place of a prompt when the allowance is spent. Its two options, as the row quotes them:
 * `1. Stop and wait for limit to reset` and `3. Switch to usage credits`. Both must be on the screen, so a session that merely quotes one of them is not on it.
 * A pane that could not be read shows no menu.
 * @param pane the screen text, or null when it could not be read
 * @returns whether the screen shows the limit menu
 */
export function isLimitMenu(pane: string | null): boolean {
  return pane !== null && /stop and wait for limit to reset/i.test(pane) && /switch to usage credits/i.test(pane);
}

/**
 * ONE INSTRUCTION PER STALL, DECIDED FROM THE LISTING AND THE MEMORY. `told` is the sessions already told and still `blocked`; a session that is
 * no longer blocked drops out of it, so the same session blocking again LATER is a new stall and is told again, while two ticks of the same stall
 * send one. A failed send (the caller reports it) is simply not recorded, so the next tick retries.
 * @param roster the seats, by label and status
 * @param told the labels already told and still blocked
 * @returns the labels to send to, and the labels still told
 */
export function blockedToTell(roster: SeatListing[], told: string[]): BlockedTellPlan {
  const blocked = roster.filter((a) => a.status === "blocked" && isWorkerSession(a.label)).map((a) => a.label);
  return { send: blocked.filter((label) => !told.includes(label)), told: told.filter((label) => blocked.includes(label)) };
}

/**
 * THE INSTRUCTION, ONE PER STALL (#460, item 4). Before this the tick printed `BLOCKED worker-4202 -- stopped on a question` every two minutes
 * (seven lines in the first fourteen minutes of 2026-10-09) and nothing else, because `WAKEABLE` excludes `blocked`. Now the session is told the
 * two things that end the stall: declare it as a field the gate reads, or decide and record why. Typed into a pane that is asking a question, so
 * it opens with what to do about the question rather than about the instruction.
 * @param label the seat the instruction is typed into
 * @returns the instruction text
 */
export function blockedInstruction(label: string): string {
  return `${label}: YOU ARE STOPPED ON A QUESTION NOBODY IS GOING TO ANSWER (nobody reads this terminal).\n`
    + "DECIDE IT YOURSELF and record why on the row, then continue; or, if the answer is not yours to give, DECLARE IT AS A FIELD, once: "
    + "`atomaut worker:state blocked <row> <reason>` (it labels the row for the first reader, `" + DEFAULT_ANSWERER + "`, and posts your reason, and the gate stops "
    + "reading you as stalled while the label stands). Do not leave the question on this screen: it is read by no one.";
}
