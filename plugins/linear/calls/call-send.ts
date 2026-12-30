/**
 * How a call reaches Linear: the request that sends it through the board's outside client, and the call made once. The key never leaves the Linear plugin: it is sent only to api.linear.app and uploads.linear.app. Workers write nothing, and a new-ticket run files its own ticket through its own tracker tools, not through these modules.
 */
import type { ServiceCall } from "../../../src/plugins/manifest/dependencies.types.ts";
import type { Client, Operation } from "../index.types.ts";
import { failureOf, logged } from "./call-line.ts";
import type { FetchFailure } from "./call-line.types.ts";
import { describeCounts } from "./call-log.ts";
import type { Sent } from "./call-send.types.ts";

/**
 * An error that carries the HTTP `status` the server answered with, as data, so the board tries a 5xx again without reading the message.
 * @param message the text of the error
 * @param status the HTTP status the server answered with
 */
export const answered = (message: string, status: number): Error => Object.assign(new Error(message), { status });

/**
 * A call made once, with nothing to time, retry or class it: what a source made without the board's client does (onboard's key check, which has its own time, and a process that is not the board). The attempt
 * is still told, so the log doctor reads counts it: a throw as a failed attempt, an answer as a good one.
 * @param attempt the call to make, given the signal that cuts it
 * @param options the attempt's options, which hold onAttempt
 */
export const once: ServiceCall = async (attempt, options = {}) => {
  try {
    const value = await attempt(new AbortController().signal);
    return reportAnswered(value, options.onAttempt);
  } catch (error) {
    options.onAttempt?.({ failed: true, failure: error, kind: null, threw: true, retryInMs: null });
    throw error;
  }
};

/**
 * Reports to `onAttempt` that an attempt answered, and passes its `value` on.
 * @param value the answer, passed on as it is
 * @param onAttempt told that the attempt answered
 */
function reportAnswered<T>(value: T, onAttempt: NonNullable<Parameters<ServiceCall>[1]>["onAttempt"]): T {
  onAttempt?.({ failed: false, failure: null, kind: null, threw: false, retryInMs: null });
  return value;
}

/** The reason an attempt that did not answer failed, of its error `error`: the sentence of a timeout, else the code `fetch failed` carries in its cause, such as `ECONNRESET`, the status Linear answered with, or the error's own message.
 * @param error the error the attempt failed with
 */
const reasonOf = (error: unknown): string => {
  const code = ((error as FetchFailure | null)?.cause)?.code;
  return typeof code === "string" ? failureOf(error) : String((error as Error)?.message ?? error);
};

/**
 * Send one call to Linear through the board's outside client, which owns when it is tried again: a call that fails to reach Linear, runs past its time, or is answered with a 429 or a 5xx is tried again on a new connection, and a refusal (a 4xx, an error in a 200) is not. A mutation is tried again too: the board's mutations are each safe to repeat, because a state set twice is the same state and a comment or a ticket is created with an id of its own, which Linear holds once ({@link createOnce}). Every attempt is counted in the call log doctor reads (but an error thrown before Linear was asked), and a failed one that is tried again is logged with the rate; the board's own figure counts the call once, in the client. An error of this process's own (a bad body, a programming error) is not a call that Linear failed, so doctor's rate does not count it.
 * @param client the Linear client that sends the call
 * @param sent the call's address and request
 * @param sent.url the address the call goes to
 * @param sent.init the request's options, such as its method and body
 * @param sent.unanswered told of an attempt that got no answer
 */
export const send = (client: Client, { url, init, unanswered }: Sent): Promise<Response> => client.outside((signal) => logged({ url, init: { ...init, signal }, request: client.request, log: client.log }), {
  statusOf: (response) => response.status,
  release: (response) => response.arrayBuffer(),
  onAttempt: ({ failed, failure, kind, threw, retryInMs }) => {
    if (threw && kind === "refused") return;
    if (threw || kind === "server") unanswered?.();
    const counts = client.calls.record(failed);
    if (retryInMs !== null) client.log(`Linear: a call failed (${reasonOf(failure)}), trying again on a new connection in ${retryInMs} ms; ${describeCounts(counts)}`);
  },
});

/**
 * A GraphQL call: the operation, its text and variables, posted to Linear with the key of client, telling `unanswered` as {@link send} does. The key is the person's own, not an app's: a Linear agent app is installed by a workspace admin, which a person on a work account cannot do.
 * @param client the Linear client whose key is sent
 * @param operation the GraphQL operation
 * @param operation.text its query text
 * @param operation.variables its variables
 * @param operation.unanswered told of an attempt that got no answer
 */
export const post = (client: Client, { text, variables, unanswered }: Operation): Promise<Response> => send(client, {
  url: client.endpoint,
  init: { method: "POST", headers: { "Content-Type": "application/json", Authorization: client.key }, body: JSON.stringify({ query: text, variables }) },
  unanswered,
});
