// @ts-check
/** Each route sits behind the instance's key, as every route does. */
import type { Json } from "../board-routes/local-http.types.ts";
import { afterMergeChecks, ticketChecks } from "../queue-view/board-view.ts";
import { auditChecks, checkIdOf, closeCheck, decideFollowUp, followUpText, orgCounts } from "./checks.ts";
import type { CheckResult } from "./checks.ts";
import type { AfterMergeQueueView, AfterMergeTicketView, CheckAnswer, CheckRouteBoard, CheckRouteRequest, CheckTransition, CloseRequest } from "./route.types.ts";
import { afterMergeChecksPath, loadChecks, saveChecks } from "./store.ts";

/** `GET /api/after-merge/audit` (A11-302): whether any open check is still on the retired runner or is an org check past three days outside its window: the runnable form of the ticket's After-merge line. */
const AUDIT_PATH = "/api/after-merge/audit";
const ROUTE = /^\/api\/after-merge\/([A-Za-z0-9_-]+)\/([1-9]\d*)(\/follow-up)?$/;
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
  const [, key, place, followUp] = named;
  const id = checkIdOf(key, Number(place));
  const file = afterMergeChecksPath(board.stateDir);
  if (followUp !== undefined) return followUpAnswer(file, id, body);
  const close = closeOf(body);
  return answerOf(file, (checks) => closeCheck(checks, id, { request: close, now: board.now() }));
}

function followUpAnswer(path: string, id: string, body: Json): [number, unknown] {
  const writer = writerOf(body);
  return answerOf(path, (checks) => decideFollowUp(checks, id, writer));
}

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
  const answered: CheckAnswer = { check, followUpText: check.state === "failed" && check.followUp === undefined ? followUpText(check) : null };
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
  if (!RESULTS.has(body.result)) throw new Error("result must be passed, failed or superseded");
  if (typeof body.evidence !== "string") throw new TypeError("evidence must be one line saying what was seen, or why the check is superseded");
  if (!ROUTE_CLOSERS.has(body.by)) throw new Error("by must be agent or person: the person's session runs no check, and the board closes its own");
  return { result: body.result as CheckResult, evidence: body.evidence, by: body.by as CloseRequest["by"] };
}

/**
 * Why the checks file cannot be read, in a sentence the page shows: a file that cannot be read is said, never shown as empty (A11-302).
 * @param error the error the read threw
 */
const unreadableSentence = (error: unknown): string => `the After-merge checks cannot be read, so none is listed: ${Error.isError(error) ? error.message.split("\n", 1)[0] : String(error)}`;

/**
 * The After-merge fields of the queue view, read from the file each time. PURE over the file.
 * @param stateDirectory the board's state directory, where the checks file is
 * @param now the time the open checks are counted at, in milliseconds
 */
export function afterMergeQueueView(stateDirectory: string, now: number): AfterMergeQueueView {
  try {
    const file = loadChecks(afterMergeChecksPath(stateDirectory));
    return { afterMergeChecks: afterMergeChecks(file), afterMergeOrg: orgCounts(file, now) };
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
    return { afterMergeChecks: ticketChecks(loadChecks(afterMergeChecksPath(stateDirectory)), key) };
  } catch (error) {
    return { afterMergeUnreadable: unreadableSentence(error) };
  }
}
