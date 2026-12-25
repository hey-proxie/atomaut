// @ts-check
/** Each route sits behind the instance's key, as every route does. */
import type { Json } from "../board-routes/local-http.ts";
import { afterMergeChecks, ticketChecks } from "../queue-view/board-view.ts";
import { type AfterMergeCheck, type TicketCheck } from "../queue-view/board-view.types.ts";
import { auditChecks, checkIdOf, closeCheck, decideFollowUp, followUpText, orgCounts, type CheckRecord, type ChecksFile, type CheckResult, type Runner, type Transition } from "./checks.ts";
import { afterMergeChecksPath, loadChecks, saveChecks } from "./store.ts";

/** `GET /api/after-merge/audit` (A11-302): whether any open check is still on the retired runner or is an org check past three days outside its window: the runnable form of the ticket's After-merge line. */
const AUDIT_PATH = "/api/after-merge/audit";
const ROUTE = /^\/api\/after-merge\/([A-Za-z0-9_-]+)\/([1-9]\d*)(\/follow-up)?$/;
const RESULTS: readonly unknown[] = ["passed", "failed", "superseded"];
/** Who may close a check through the route: a verifier run (`agent`) or a person. The board closes its own checks in its sweep, and the person's session is no runner (A11-302). */
const ROUTE_CLOSERS: readonly unknown[] = ["agent", "person"];

/** What the routes need of the board: where its state is, and its clock. */
export type CheckRouteBoard = Readonly<{ stateDir: string; now: () => number }>;

/** What a close and a follow-up answer: the check as it now is, and a failed check's follow-up request pre-filled while its follow-up is undecided. */
export type CheckAnswer = Readonly<{ check: CheckRecord; followUpText: string | null }>;

/**
 * The After-merge routes, or undefined when the request names none of them.
 * @param board what the routes need of the board: its state directory and its clock
 * @param request what the request asks: its method, its path and its body
 * @param request.method the request's HTTP method
 * @param request.path the request's path
 * @param request.body the request's parsed JSON body
 */
export function afterMergeRoute(board: CheckRouteBoard, request: { method: string; path: string; body: Json }): [number, unknown] | undefined {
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
function answerOf(path: string, transition: (file: ChecksFile) => Transition): [number, unknown] {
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
  const writerKept = writer === null || (typeof writer === "string" && writer !== "");
  if (writerKept) return writer;
  throw new Error("writer must be the writer request the follow-up was filed by, or null for none");
}

/**
 * The close a request names. A malformed one THROWS, which the board answers with 400 and the sentence.
 * @param body the request's parsed JSON body
 */
function closeOf(body: Json): { result: CheckResult; evidence: string; by: Runner } {
  if (!RESULTS.includes(body.result)) throw new Error("result must be passed, failed or superseded");
  if (typeof body.evidence !== "string") throw new Error("evidence must be one line saying what was seen, or why the check is superseded");
  if (!ROUTE_CLOSERS.includes(body.by)) throw new Error("by must be agent or person: the person's session runs no check, and the board closes its own");
  return { result: body.result as CheckResult, evidence: body.evidence, by: body.by as Runner };
}

/**
 * Why the checks file cannot be read, in a sentence the page shows: a file that cannot be read is said, never shown as empty (A11-302).
 * @param err the error the read threw
 */
const unreadableSentence = (err: unknown): string => `the After-merge checks cannot be read, so none is listed: ${err instanceof Error ? err.message.split("\n")[0] : String(err)}`;

/** What `GET /api/queue` carries of the After-merge checks: the person's list (`afterMergeChecks`), the org's count for the pool bar (`afterMergeOrg`), or, when the file cannot be read, `afterMergeUnreadable` and neither: the sweep logs why and writes nothing over it. */
export type AfterMergeQueueView = Readonly<{ afterMergeChecks?: AfterMergeCheck[]; afterMergeOrg?: Readonly<{ open: number; stale: number }>; afterMergeUnreadable?: string }>;

/**
 * The After-merge fields of the queue view, read from the file each time. PURE over the file.
 * @param stateDir the board's state directory, where the checks file is
 * @param now the time the open checks are counted at, in milliseconds
 */
export function afterMergeQueueView(stateDir: string, now: number): AfterMergeQueueView {
  try {
    const file = loadChecks(afterMergeChecksPath(stateDir));
    return { afterMergeChecks: afterMergeChecks(file), afterMergeOrg: orgCounts(file, now) };
  } catch (err) {
    return { afterMergeUnreadable: unreadableSentence(err) };
  }
}

/** What a ticket's Run detail carries of its After-merge checks (A11-302): every check of any runner, or `afterMergeUnreadable` when the file cannot be read. */
export type AfterMergeTicketView = Readonly<{ afterMergeChecks?: TicketCheck[]; afterMergeUnreadable?: string }>;

/**
 * A ticket's After-merge checks of any runner, for its Run detail (A11-302).
 * @param stateDir the board's state directory, where the checks file is
 * @param key the ticket's key
 */
export function afterMergeTicketView(stateDir: string, key: string): AfterMergeTicketView {
  try {
    return { afterMergeChecks: ticketChecks(loadChecks(afterMergeChecksPath(stateDir)), key) };
  } catch (err) {
    return { afterMergeUnreadable: unreadableSentence(err) };
  }
}
