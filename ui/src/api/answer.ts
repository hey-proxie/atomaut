import { isUnreachable } from "../../../src/ticket-mode/board-view/reconnect.ts";
import type { ViewConnection } from "./types.ts";
import type { Answer, JsonBody, KeptValue, LastKnown, LastKnownHolder, ErrorHolder } from "./answer.types.ts";

export { CANNOT_REACH, isUnreachable } from "../../../src/ticket-mode/board-view/reconnect.ts";

/** The words for an answer that is not JSON, since a page has nothing of the server's own to show. */
export const NOT_JSON = "the instance answered with something that is not JSON";

/**
 * The failure a rejected `fetch` comes to: no answer, with the browser's message.
 * @param error the reason the fetch rejected, an Error or any other value
 */
export function failedToSend(error: unknown): Answer<never> {
  return { ok: false, status: 0, refusal: Error.isError(error) ? error.message : String(error), unreachable: false };
}

/**
 * Read a response into an answer: its JSON on success, and the server's refusal as data otherwise.
 * @param connection the connection the call went to, or null when there is none
 * @param response the answer from the server to read
 */
export async function answerOf<T>(connection: ViewConnection | null, response: Response): Promise<Answer<T>> {
  const body = await jsonBodyOf(response);
  if (body === null) return { ok: false, status: response.status, refusal: NOT_JSON, unreachable: isUnreachable(connection, response.status, NOT_JSON) };
  const { value } = body;
  if (response.ok) return { ok: true, data: value as T };
  const refusal = refusalOf(value, response);
  const unreachable = isUnreachable(connection, response.status, refusal);
  const lastKnown = unreachable ? lastKnownOf<T>(value) : undefined;
  return { ok: false, status: response.status, refusal, unreachable, ...(lastKnown === undefined ? {} : { lastKnown }) };
}

/** The JSON of `response`, or null when it cannot be read as JSON. */
async function jsonBodyOf(response: Response): Promise<JsonBody | null> {
  try {
    return { value: JSON.parse(await response.text()) };
  } catch {
    return null;
  }
}

/**
 * The `lastKnown` a proxy's "cannot reach" answer carries: its value and when it was read, or undefined when the answer has none.
 * @param value the parsed JSON of the failed answer
 */
function lastKnownOf<T>(value: unknown): LastKnown<T> | undefined {
  const kept = typeof value === "object" && value !== null ? (value as LastKnownHolder).lastKnown : undefined;
  if (typeof kept !== "object" || kept === null || !("value" in kept)) return undefined;
  const { value: data, readAt } = kept as KeptValue<T>;
  return typeof readAt === "string" ? { data, readAt } : undefined;
}

/**
 * The refusal in a failed answer's JSON: its `error` sentence, or the status text when it names none.
 * @param value the parsed JSON of the failed answer
 * @param response the failed answer, for its status and status text
 */
function refusalOf(value: unknown, response: Pick<Response, "status" | "statusText">): string {
  const error = typeof value === "object" && value !== null ? (value as ErrorHolder).error : undefined;
  return typeof error === "string" && error !== "" ? error : response.statusText || `HTTP ${response.status}`;
}
