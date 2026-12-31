// @ts-check
/** module: THE ONE RULE for what a failure of an outside call is, and which kinds another try can get past */
import type { ErrorCause, ErrorFields, ExitFields, FailureKind, ProgramExit } from "../outside-client.types.ts";
import { ServiceUnavailableError } from "./service-unavailable.ts";

const NETWORK_ERROR_NAMES = new Set(["AbortError", "TimeoutError"]);
const NETWORK_ERROR_CODES = new Set(["ECONNRESET", "ECONNREFUSED", "ETIMEDOUT", "EAI_AGAIN", "ENOTFOUND", "EPIPE"]);
/** undici's own codes (`UND_ERR_HEADERS_TIMEOUT`, `UND_ERR_SOCKET`, ...) start with this. */
const UNDICI_CODE_PREFIX = "UND_ERR_";
const TOO_MANY_REQUESTS = 429;
const SERVER_ERRORS = { from: 500, to: 599 } as const;

/** What `gh` prints when the network failed the call, when GitHub failed it, and when GitHub asked to be called later. Anything else a `gh` that exited non-zero printed is GitHub answering the request. */
const PROGRAM_SAYS: readonly (readonly [FailureKind, RegExp])[] = [
  ["network", /timed? ?out|ECONN|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|connection (?:reset|refused)|unexpected EOF|TLS|no such host|dial tcp/i],
  ["server", /\bHTTP 5\d\d\b|temporarily unavailable/i],
  ["rate-limit", /\bHTTP 429\b|rate limit/i],
];

/** What a program that never answered says when no try can get past it: it is not installed or not runnable, its arguments are too long, or it printed more than it may. */
const CANNOT_RUN = /\b(?:ENOENT|EACCES|E2BIG|ENOBUFS)\b/;

/**
 * `err` and the error it names as its `cause`, one level down: Node's `fetch` throws `TypeError("fetch failed")` and puts the reason in the cause. PURE.
 * @param error the error to read, with its cause
 */
export const withCause = (error: unknown): unknown[] => [error, (error as ErrorCause | undefined)?.cause];

/** Which kind wins when an error and its cause are of different kinds: a transient one first, then a 429, then a refusal. */
const KIND_ORDER: readonly FailureKind[] = ["unavailable", "network", "server", "rate-limit", "refused"];

/** The kinds the client tries again within a call: a later attempt can get past each. A breaker's refusal is not tried again within the call: the breaker is what stops the next try. */
export const RETRIED: ReadonlySet<FailureKind> = new Set(["network", "server", "rate-limit"]);

/**
 * Whether a failure is transient: the network, the service failing, or a service the breaker holds off for now. A run that crashed on one is started again by itself (`crash-retry.ts`), and a tracker write that
 * failed on one is tried again later (`attach-retry.ts`). A 429 is the service answering, and a caller that waits for it says so itself (`result-write-retry.ts`). PURE.
 * @param error the error a call failed with
 */
export const isTransient = (error: unknown): boolean => ["network", "server", "unavailable"].includes(failureKindOf(error));

/**
 * THE ONE RULE for what a failure of an outside call is ({@link FailureKind}). It reads the error and its cause: their type, their `code`, the numeric `status` a service's answer carries (an error a client
 * throws with the status on it, or `{ status }` for an answer that was not thrown), and the `exit` of a program that calls a service ({@link programKindOf}, the one place a program's stderr is read), never an
 * error's message text. Where the error and its cause differ, the kind earliest in {@link KIND_ORDER} wins, so an error
 * that is transient on either level is transient, as the plan attach's rule always read it (A11-216). PURE.
 * @param error the error a call failed with, read with its cause
 */
export function failureKindOf(error: unknown): FailureKind {
  const kinds = new Set(withCause(error).map(kindOfOne));
  return KIND_ORDER.find((kind) => kinds.has(kind)) ?? "refused";
}

/**
 * The kind of one error, not its cause. PURE.
 * @param error the error, read without its cause
 */
function kindOfOne(error: unknown): FailureKind {
  if (error instanceof ServiceUnavailableError) return "unavailable";
  if (error instanceof TypeError && error.message === "fetch failed") return "network";
  const { name, code, status, exit } = (error ?? {}) as ErrorFields;
  if (isProgramExit(exit)) return programKindOf(exit) ?? "refused";
  if (typeof name === "string" && NETWORK_ERROR_NAMES.has(name)) return "network";
  const networkCode = typeof code === "string" && (NETWORK_ERROR_CODES.has(code) || code.startsWith(UNDICI_CODE_PREFIX));
  if (networkCode) return "network";
  if (status === TOO_MANY_REQUESTS) return "rate-limit";
  if (isServerStatus(status)) return "server";
  return "refused";
}

/** Whether `status` is one of the service's own failures, an HTTP 5xx, as a number on the error or answer. PURE. */
function isServerStatus(status: unknown): boolean {
  return typeof status === "number" && status >= SERVER_ERRORS.from && status <= SERVER_ERRORS.to;
}

/** Whether `exit` is a program's answer: an error a program runner throws carries it as `exit` (the GitHub plugin's `GhFailureError`). PURE. */
function isProgramExit(exit: unknown): exit is ProgramExit {
  if (typeof exit !== "object" || exit === null) return false;
  const { status, stderr } = exit as ExitFields;
  return typeof stderr === "string" && (status === null || typeof status === "number");
}

/**
 * The kind of a program's answer, or null when it succeeded. One with no status did not answer: it was cut or stopped (`network`), unless it could never run or printed more than it may (`refused`, {@link CANNOT_RUN}:
 * trying again re-runs the same failure). One that exited non-zero is classed by what it printed. PURE.
 * @param answer the program's answer
 * @param answer.status its exit status, null when it did not exit
 * @param answer.stderr what it printed on stderr
 */
export function programKindOf({ status, stderr }: ProgramExit): FailureKind | null {
  if (status === 0) return null;
  if (status === null) return CANNOT_RUN.test(stderr) ? "refused" : "network";
  const said = new Set(PROGRAM_SAYS.filter(([, says]) => says.test(stderr)).map(([kind]) => kind));
  return KIND_ORDER.find((kind) => said.has(kind)) ?? "refused";
}

/** Whether a failure of `kind` is the service failing (the network, a 5xx, a 429, an open breaker), not the service answering (an answer, or a refusal such as a 401). PURE. */
export const isServiceFailing = (kind: FailureKind | null): boolean => kind !== null && kind !== "refused";
