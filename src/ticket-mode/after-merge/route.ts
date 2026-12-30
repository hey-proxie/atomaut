// @ts-check
/** Each route sits behind the instance's key, as every route does. */
import type { Json } from "../board-routes/local-http.types.ts";
import { isBadName, WHO_CHARS } from "../decisions/answer-decision.ts";
import { log } from "../pool/journal-entry.ts";
import { afterMergeChecks, ticketChecks } from "../queue-view/board-view.ts";
import type { CheckRecord, CheckResult, ChecksFile } from "./checks.ts";
import { closeCheck, decideFollowUp, followUpText } from "./checks.ts";
import type { CloseRequest, Transition } from "./checks.types.ts";
import { checkIdOf } from "./checks/seeding.ts";
import { auditChecks, orgCounts } from "./checks/standing.ts";
import { checkNow } from "./due/check-now.ts";
import { parkCheck } from "./due/park.ts";
import type { ParkRequest } from "./due/park.types.ts";
import { followUpWritten, isFollowUpDecided } from "./follow-up.ts";
import { personCloseRefusal } from "./person-close.ts";
import type { ActRequest, AfterMergeQueueView, AfterMergeTicketView, CheckAnswer, CheckRouteBoard, CheckRouteRequest, CheckTransition, PostponedCheck, PostponedRecord } from "./route.types.ts";
import { afterMergeChecksPath, loadChecks, saveChecks } from "./store.ts";

/** `GET /api/after-merge/audit` (A11-302): whether any open check is still on the retired runner or is an org check past three days outside its window: the runnable form of the ticket's After-merge line. */
const AUDIT_PATH = "/api/after-merge/audit";
const ROUTE = /^\/api\/after-merge\/([A-Za-z0-9_-]+)\/([1-9]\d*)(\/follow-up|\/check-now)?$/;
const RESULTS: ReadonlySet<unknown> = new Set(["passed", "failed", "superseded"]);
/** Who may close a check through the route: a verifier run (`agent`) or a person. The board closes its own checks in its sweep, and the person's session is no runner (A11-302). */
const ROUTE_CLOSERS: ReadonlySet<unknown> = new Set(["agent", "person"]);

/**
 * The After-merge routes, or undefined when the request names none of them.
 * @param board what the routes need of the board: its state directory and its clock
 * @param request what the request asks: its method, its path and its body
 * @param request.method the request's HTTP method
 * @param request.path the request's path
 * @param request.body the request's parsed JSON body
 */
export function afterMergeRoute(board: CheckRouteBoard, request: CheckRouteRequest): [number, unknown] | undefined {
  const { method, path, body } = request;
  if (method === "GET" && path === AUDIT_PATH) return [200, auditChecks(loadChecks(afterMergeChecksPath(board.stateDir)), board.now())];
  const named = ROUTE.exec(path);
  if (method !== "POST" || named === null) return undefined;
  const [, key, place, action] = named;
  const id = checkIdOf(key, Number(place));
  const file = afterMergeChecksPath(board.stateDir);
  if (action === "/follow-up") return followUpAnswer(file, id, body);
  if (action === "/check-now") return checkNowAnswer(file, id, { body, now: board.now() });
  return (body.result === "later" ? parkAnswer : closeAnswer)(file, id, { body, now: board.now() });
}

/**
 * The close of check `id` in the file at `path`, as the request asks it.
 * @param path the checks file
 * @param id the check's id
 * @param request the request and when it came
 * @param request.body the request's parsed JSON body
 * @param request.now when it came
 */
function closeAnswer(path: string, id: string, { body, now }: ActRequest): [number, unknown] {
  const close = closeOf(body);
  const answer = answerOf(path, (checks) => refusedOfPerson(checks, id, close) ?? closeCheck(checks, id, { request: close, now }));
  if (answer[0] === 200 && close.who !== undefined) log(`the After-merge check ${id} is closed ${close.result}, by ${close.who}`);
  return answer;
}

/**
 * The park of check `id` in the file at `path` (HEY-493), with one line in the log when the call names who.
 * @param path the checks file
 * @param id the check's id
 * @param request the request and when it came
 * @param request.body the request's parsed JSON body
 * @param request.now when it came
 */
function parkAnswer(path: string, id: string, { body, now }: ActRequest): [number, unknown] {
  const park = parkOf(body);
  const answer = answerOf(path, (checks) => parkCheck(checks, id, { request: park, now }));
  if (answer[0] === 200 && park.who !== undefined) log(`the After-merge check ${id} is parked until ${park.until as string}, by ${park.who}`);
  return answer;
}

/** The refusal of a close `by` a person of the open check `id` in `checks` that is not a person's, or null: {@link closeCheck} answers every other close, an unknown or closed check among them. PURE. */
function refusedOfPerson(checks: ChecksFile, id: string, { by }: CloseRequest): Transition | null {
  const check = checks.checks[id];
  if (by !== "person" || check?.state !== "open") return null;
  const error = personCloseRefusal(check);
  return error === null ? null : { ok: false, status: 409, error };
}

function followUpAnswer(path: string, id: string, body: Json): [number, unknown] {
  const writer = writerOf(body);
  return answerOf(path, (checks) => decideFollowUp(checks, id, writer));
}

/**
 * `POST /api/after-merge/<KEY>/<n>/check-now` (HEY-469): the postponed check due now, with one line in the log. It needs `confirm: true`; `who` is left out or is the name of who asked.
 * @param path the checks file
 * @param id the check's id
 * @param request the request and when it came
 * @param request.body the request's parsed JSON body
 * @param request.now when it came
 */
function checkNowAnswer(path: string, id: string, { body, now }: ActRequest): [number, unknown] {
  const { confirm, who } = body;
  if (confirm !== true) return [400, { error: `check_now on ${id} needs confirm: true` }];
  if (!isAbsentOrName(who)) return [400, { error: `check_now on ${id}: who is one line of at most ${WHO_CHARS} characters` }];
  const answer = answerOf(path, (checks) => checkNow(checks, id, { now, ...(who !== undefined && { who }) }));
  if (answer[0] === 200) log(`the After-merge check ${id} is due now, by check_now${who === undefined ? "" : ` asked by ${who}`}`);
  return answer;
}

/** Whether `who` is left out, or is a name. PURE. */
const isAbsentOrName = (who: unknown): who is string | undefined => who === undefined || (typeof who === "string" && !isBadName(who));

/**
 * Apply a transition to the file, read and written back with nothing awaited in between: the changed check and, for a failed close, its follow-up request pre-filled; or the refusal.
 * @param path the checks file to read and write back
 * @param transition the change to apply to the checks in the file
 */
function answerOf(path: string, transition: CheckTransition): [number, unknown] {
  const answer = transition(loadChecks(path));
  if (!answer.ok) return [answer.status, { error: answer.error }];
  saveChecks(path, answer.file);
  const { check } = answer;
  const answered: CheckAnswer = { check: followUpWritten(check), followUpText: check.state === "failed" && !isFollowUpDecided(check) ? followUpText(check) : null };
  return [200, answered];
}

/**
 * The writer request a follow-up names, or null for none. A malformed one THROWS.
 * @param body the request's parsed JSON body
 */
function writerOf(body: Json): string | null {
  const { writer } = body;
  const isWriterKept = writer === null || (typeof writer === "string" && writer !== "");
  if (isWriterKept) return writer;
  throw new Error("writer must be the writer request the follow-up was filed by, or null for none");
}

/**
 * The close a request names. A malformed one THROWS, which the board answers with 400 and the sentence.
 * @param body the request's parsed JSON body
 */
function closeOf(body: Json): CloseRequest {
  if (!RESULTS.has(body.result)) throw new Error("result must be passed, failed, superseded or later");
  if (body.until !== undefined) throw new Error("until goes with the result later only");
  if (typeof body.evidence !== "string") throw new TypeError("evidence must be one line saying what was seen, or why the check is superseded");
  return { result: body.result as CheckResult, evidence: body.evidence, ...closerOf(body) };
}

/** The park a request `body` names. A missing reason is left for the park to refuse with its own words; an unknown `by` or `who` THROWS. */
function parkOf(body: Json): ParkRequest {
  const { evidence, until } = body;
  return { result: "later", evidence: typeof evidence === "string" ? evidence : "", until, ...(closerOf(body) as Pick<ParkRequest, "by" | "who">) };
}

/** Who a request `body` says acts. A malformed one THROWS. */
function closerOf(body: Json): Pick<CloseRequest, "by" | "who"> {
  if (!ROUTE_CLOSERS.has(body.by)) throw new Error("by must be agent or person: the person's session runs no check, and the board closes its own");
  const { who } = body;
  if (!isAbsentOrName(who)) throw new Error(`who is one line of at most ${WHO_CHARS} characters`);
  return { by: body.by as CloseRequest["by"], ...(who !== undefined && { who }) };
}

/**
 * Why the checks file cannot be read, in a sentence the page shows: a file that cannot be read is said, never shown as empty (A11-302).
 * @param error the error the read threw
 */
const unreadableSentence = (error: unknown): string => `the After-merge checks cannot be read, so none is listed: ${Error.isError(error) ? error.message.split("\n", 1)[0] : String(error)}`;

/** The open `agent` checks of `file` that a `read-again` holds until a time after `now`, soonest first (HEY-469). PURE. */
const postponedChecks = (file: ChecksFile, now: number): PostponedCheck[] =>
  Object.values(file.checks)
    .filter((check) => isPostponed(check, now))
    .map(({ id, dueAt, readAgain, waitsFor }) => ({ id, dueAt, times: readAgain.times, why: readAgain.why, ...(waitsFor !== undefined && { waitsFor }) }))
    .toSorted((a, b) => a.dueAt - b.dueAt);

/** Whether `check` is an open `agent` check a `read-again` holds until after `now`. PURE. */
function isPostponed(check: CheckRecord, now: number): check is PostponedRecord {
  const { state, runner, dueAt = now, readAgain } = check;
  return state === "open" && runner === "agent" && readAgain !== undefined && dueAt > now;
}

/**
 * The After-merge fields of the queue view, read from the file each time. PURE over the file.
 * @param stateDirectory the board's state directory, where the checks file is
 * @param now the time the open checks are counted at, in milliseconds
 */
export function afterMergeQueueView(stateDirectory: string, now: number): AfterMergeQueueView {
  try {
    const file = loadChecks(afterMergeChecksPath(stateDirectory));
    return { afterMergeChecks: afterMergeChecks(file, now), afterMergeOrg: orgCounts(file, now), afterMergePostponed: postponedChecks(file, now) };
  } catch (error) {
    return { afterMergeUnreadable: unreadableSentence(error) };
  }
}

/**
 * A ticket's After-merge checks of any runner, for its Run detail (A11-302).
 * @param stateDirectory the board's state directory, where the checks file is
 * @param key the ticket's key
 */
export function afterMergeTicketView(stateDirectory: string, key: string): AfterMergeTicketView {
  try {
    return { afterMergeChecks: ticketChecks(loadChecks(afterMergeChecksPath(stateDirectory)), key).map(followUpWritten) };
  } catch (error) {
    return { afterMergeUnreadable: unreadableSentence(error) };
  }
}
