// @ts-check
/**
 * One line for each attempt of a call to Linear (HEY-272, the owner's decision of 2026-12-22): the operation, how long it took and how long the event loop was held meanwhile, what was sent and received, and Linear's rate-limit and complexity headers.
 *
 * NOTHING SECRET IS IN IT. The request's headers are never read, so the key cannot be printed; of an address other than the API's only the host is said, because an upload's carries a signature; and of the body only
 * the operation's name and size, never its variables.
 */

import { loopDelay } from "./loop-delay.ts";
import type { FetchFailure, GraphQLBody, LineEnder, LoggedCall } from "./call-line.types.ts";

/** The response headers Linear states its limits and a query's cost in. */
const LIMIT_HEADERS = /^(x-ratelimit-|x-complexity$|retry-after$)/;

/** Make the `call`, and say its line when it is answered or fails. */
export async function logged(call: LoggedCall): Promise<Response> {
  const say = lineOf(call);
  const response = await requested(call, say);
  return answered(response, say);
}

/** The answer to `call`, or the throw of a call that got none, which `say` tells first. */
async function requested(call: LoggedCall, say: LineEnder): Promise<Response> {
  try {
    return await call.request(call.url, call.init);
  } catch (error) {
    say(`no answer (${failureOf(error)})`);
    throw error;
  }
}

/**
 * `response`, said as answered with its status, the size of its body and Linear's limits.
 * @param response the answer of the call
 * @param say sends the line of the call
 */
async function answered(response: Response, say: LineEnder): Promise<Response> {
  const body = await response.clone().arrayBuffer();
  say(`status ${response.status}, received ${body.byteLength} B${limitsOf(response.headers)}`);
  return response;
}

/** The line of the call to `url` with `init`, timed from now and sent to `log`: what `came` of it ends it. */
function lineOf({ url, init, log }: LoggedCall): LineEnder {
  const started = performance.now();
  const held = loopDelay();
  const sent = typeof init.body === "string" || init.body instanceof Uint8Array ? Buffer.byteLength(init.body) : 0;
  return (came) => log(`Linear: ${operationOf(url, init)}: ${Math.round(performance.now() - started)} ms (${held()}), sent ${sent} B, ${came}`);
}

/** The code `freshFetch` gives a call that ran past its time, whose message says which phase it waited in. */
const TIMED_OUT = "UND_ERR_HEADERS_TIMEOUT";

/** Why no answer came, of `error`: a timeout's sentence, else its code or name. NEVER another error's message: the one for a bad header value quotes it, and the key is one. PURE.
 * @param error the error the call failed with
 */
export function failureOf(error: unknown): string {
  const { name, cause } = new Object(error) as FetchFailure;
  if (cause?.code === TIMED_OUT) return String(cause.message);
  return typeof cause?.code === "string" ? cause.code : String(name);
}

/** What a call to `url` asked for in `init`: the kind and first field of a GraphQL operation, with how many times a batch asks it, or else the method and the host. PURE. */
export function operationOf(url: string, init: RequestInit): string {
  const query = typeof init.body === "string" && init.body.startsWith("{") ? (JSON.parse(init.body) as GraphQLBody).query : undefined;
  if (typeof query !== "string") return `${init.method ?? "GET"} ${new URL(url).host}`;
  const [, field, viewerField] = /\{\s*(?:\w+:\s*)?(\w+)(?:\s*\{\s*(\w+)\s*\()?/.exec(query) ?? [];
  const named = field === "viewer" && viewerField !== undefined ? `viewer.${viewerField}` : field;
  const batched = query.match(/\bk\d+: /g)?.length ?? 0;
  return `${query.startsWith("mutation") ? "mutation" : "query"} ${named}${batched > 1 ? ` x${batched}` : ""}`;
}

/** The limit headers of `headers` as `name value` pairs, empty when Linear sent none. PURE. */
const limitsOf = (headers: Headers): string => [...headers].filter(([name]) => LIMIT_HEADERS.test(name)).map(([name, value]) => `, ${name.replace(/^x-/, "")} ${value}`).join("");
