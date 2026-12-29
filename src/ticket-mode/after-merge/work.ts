// @ts-check
/**
 * The After-merge checks that need work before anyone can read them (HEY-470): a verifier run only reads, so a check that needs something made, switched, captured or deployed waits on a follow-up ticket. Its functions are PURE.
 */
import { withoutKeys } from "../../lib/values/without-keys.ts";
import type { NothingToFile } from "../run-filing/nothing-to-file.types.ts";
import type { CheckRecord, ChecksFile } from "./checks.ts";
import { closeCheck, EVIDENCE_CHARS, lineKey } from "./checks.ts";
import type { BoardClose, CheckWork, SendToWork, SettledAt, TicketStates, WaitingCheck } from "./work.types.ts";

/** The longest a work title may be. */
export const WORK_TITLE_CHARS = 80;

/** The state types of a ticket that will not move again without a person. */
const CALLED_OFF: ReadonlySet<string | undefined> = new Set(["canceled", "duplicate"]);

/**
 * A work title as written, trimmed, or null when it is not one line of 1 to {@link WORK_TITLE_CHARS} characters.
 * @param text the title as written
 */
export function workTitleOf(text: unknown): string | null {
  if (typeof text !== "string") return null;
  const title = text.trim();
  return title !== "" && title.length <= WORK_TITLE_CHARS && !/[\r\n]/.test(title) ? title : null;
}

/**
 * A title as it is compared: two checks share a ticket when their titles give the same key.
 * @param title the work's title
 */
const titleKey = (title: string): string => lineKey(title).toLowerCase();

/**
 * The open checks that wait on a work ticket, oldest first.
 * @param file the checks on record
 */
export const awaitingWork = (file: ChecksFile): WaitingCheck[] =>
  Object.values(file.checks).filter((check): check is WaitingCheck => check.state === "open" && check.runner === "ticket" && check.work !== undefined).toSorted((a, b) => a.listedAt - b.listedAt);

/**
 * The titles of the work open checks wait on, each once, which a verifier run reuses for a line the same work answers.
 * @param file the checks on record
 */
export const openWorkTitles = (file: ChecksFile): string[] => new Map(awaitingWork(file).map(({ work }) => [titleKey(work.title), work.title])).values().toArray();

/**
 * The file with `changed` in place of the checks of the same ids; `file` itself when there are none.
 * @param file the checks on record
 * @param changed the checks to write
 */
const withChecks = (file: ChecksFile, changed: readonly CheckRecord[]): ChecksFile =>
  changed.length === 0 ? file : { checks: { ...file.checks, ...Object.fromEntries(changed.map((check) => [check.id, check])) } };

/**
 * The file with open check `id` sent to a follow-up ticket for the work a verifier run named. A check whose work was done once already closes failed instead, so no check files work tickets for ever.
 * @param file the checks on record
 * @param id the check's id
 * @param sent the work and why, and the time
 */
export function sendToWork(file: ChecksFile, id: string, sent: SendToWork): ChecksFile {
  const { title, why, now } = sent;
  const check = file.checks[id];
  if (check === undefined || check.state !== "open") return file;
  const had = check.work?.doneBy ?? (check.work?.nothingToFile === undefined ? undefined : "a request that found nothing to file");
  if (had !== undefined) return closedByBoard(file, id, { result: "failed", evidence: `still needs work after ${had}: ${why}`, now });
  const waiting: CheckRecord = { ...withoutKeys(check, "needs", "waitingFor"), runner: "ticket", verifier: { run: null, tries: check.verifier?.tries ?? 0 }, work: { title, why, from: "verifier" } };
  return withChecks(file, [waiting]);
}

/**
 * The file with an open check closed by the board.
 * @param file the checks on record
 * @param id the check's id
 * @param close the result, its evidence and the time
 */
function closedByBoard(file: ChecksFile, id: string, close: BoardClose): ChecksFile {
  const { result, evidence, now } = close;
  const closed = closeCheck(file, id, { request: { result, evidence: evidence.slice(0, EVIDENCE_CHARS), by: "board" }, now });
  return closed.ok ? closed.file : file;
}

const isUnfiled = ({ work }: WaitingCheck): boolean => work.request === undefined && work.tickets === undefined;

/**
 * The file with each unfiled check given the request and tickets an open check of the same title already holds.
 * @param file the checks on record
 */
export function shareWork(file: ChecksFile): ChecksFile {
  const waiting = awaitingWork(file);
  const filed = new Map(waiting.filter((check) => !isUnfiled(check)).map(({ work }) => [titleKey(work.title), work]));
  const joining = waiting.filter(isUnfiled).flatMap((check) => {
    const held = filed.get(titleKey(check.work.title));
    return held === undefined ? [] : [joined(check, held)];
  });
  return withChecks(file, joining);
}

/**
 * A check given the request and tickets another of its title holds.
 * @param check the joining check
 * @param held the work of the check that filed
 */
const joined = (check: WaitingCheck, held: CheckWork): WaitingCheck =>
  ({ ...check, work: { ...check.work, ...(held.request !== undefined && { request: held.request }), ...(held.tickets !== undefined && { tickets: held.tickets }) } });

/**
 * The checks no ticket is asked for yet, grouped by the work they need: one request is filed for each group.
 * @param file the checks on record
 */
export function unfiledWork(file: ChecksFile): WaitingCheck[][] {
  const groups = new Map<string, WaitingCheck[]>();
  const unfiled = awaitingWork(file).filter(isUnfiled);
  for (const check of unfiled) groups.set(titleKey(check.work.title), [...(groups.get(titleKey(check.work.title)) ?? []), check]);
  return groups.values().toArray();
}

/**
 * The file with the request a group's ticket was asked for by recorded on each check of `ids`.
 * @param file the checks on record
 * @param ids the checks of the group
 * @param request the writer request
 */
export const recordWorkRequest = (file: ChecksFile, ids: readonly string[], request: string): ChecksFile =>
  withChecks(file, awaitingWork(file).filter((check) => ids.includes(check.id)).map((check) => ({ ...check, work: { ...check.work, request } })));

/**
 * The file with the tickets each request filed copied onto the checks that hold the request.
 * @param file the checks on record
 * @param filed the ticket keys by request
 */
export const recordWorkTickets = (file: ChecksFile, filed: ReadonlyMap<string, readonly string[]>): ChecksFile =>
  withChecks(file, awaitingWork(file).filter(({ work }) => work.tickets === undefined).flatMap((check) => {
    const tickets = check.work.request === undefined ? undefined : filed.get(check.work.request);
    return tickets === undefined ? [] : { ...check, work: { ...check.work, tickets } };
  }));

/**
 * The file with each check that waits on a request of `ended`, which found nothing to file (HEY-555), following the existing tickets it named as if the request had filed them, or, when it named none, given back to a
 * verifier run with the reason. A check that goes back has had its one round of work.
 * @param file the checks on record
 * @param ended what each request found, by request
 */
export const endWorkWithNothingToFile = (file: ChecksFile, ended: ReadonlyMap<string, NothingToFile>): ChecksFile =>
  withChecks(file, awaitingWork(file).filter(({ work }) => work.tickets === undefined).flatMap((check) => {
    const found = check.work.request === undefined ? undefined : ended.get(check.work.request);
    return found === undefined ? [] : [afterNothing(check, found)];
  }));

function afterNothing(check: WaitingCheck, { reason, tickets }: NothingToFile): CheckRecord {
  if (tickets.length > 0) return { ...check, work: { ...check.work, tickets } };
  return { ...check, runner: "agent", verifier: { run: null, tries: 0 }, work: { ...check.work, nothingToFile: reason } };
}

/**
 * The file with the requests of `gone` forgotten, so their work is asked for again: they left the board with no ticket recorded.
 * @param file the checks on record
 * @param gone the requests no longer on the board
 */
export const forgetWorkRequests = (file: ChecksFile, gone: ReadonlySet<string>): ChecksFile =>
  withChecks(file, awaitingWork(file).filter(({ work }) => work.tickets === undefined && gone.has(work.request ?? "")).map((check) => ({ ...check, work: withoutKeys(check.work, "request") })));

/**
 * The file with each check whose tickets have all ended settled: back to a verifier run, which reads the result, when one was completed, and superseded when all were called off.
 * @param file the checks on record
 * @param states each ticket's state type
 * @param now the time
 */
export function settleWork(file: ChecksFile, states: TicketStates, now: number): ChecksFile {
  let next = file;
  for (const check of awaitingWork(file)) next = settledCheck(next, check, { states, now });
  return next;
}

function settledCheck(file: ChecksFile, check: WaitingCheck, { states, now }: SettledAt): ChecksFile {
  const tickets = check.work.tickets ?? [];
  const done = tickets.filter((key) => states.get(key) === "completed");
  if (tickets.length === 0 || tickets.some((key) => states.get(key) !== "completed" && !CALLED_OFF.has(states.get(key)))) return file;
  if (done.length === 0) return closedByBoard(file, check.id, { result: "superseded", evidence: `the work it needed was called off: ${tickets.join(", ")}`, now });
  const returned: CheckRecord = { ...check, runner: "agent", verifier: { run: null, tries: 0 }, work: { ...check.work, doneBy: done.join(", ") } };
  return withChecks(file, [returned]);
}

/**
 * The request the one ticket of a piece of work is filed with: the work, and each check it answers. It does not start with "Follow-up to", which is a failed check's.
 * @param checks the checks that need the work, oldest first
 */
export function workRequest(checks: readonly WaitingCheck[]): string {
  const listed = checks.map((check) => [`- ${check.id}: ${check.line}`, ...(check.evidence === undefined ? [] : [`  Evidence: ${check.evidence}`]), ...(check.work.why === undefined ? [] : [`  What the verifier said was missing: ${check.work.why}`])].join("\n"));
  const related = [...new Set(checks.map(({ key }) => `Related: ${key}.`))];
  return [`Work an After-merge check needs: ${checks[0].work.title}.`, "",
    "Write exactly one ticket. Its Done-when does the work and records the result where a reader finds it, all before merge, and none of it as an After-merge line. When the work needs the change on a host or in a release, its first step is to check that the change is there.",
    "", "The checks a verifier run reads once it is done:", "", ...listed, "", ...related].join("\n");
}
