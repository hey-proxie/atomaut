// @ts-check
/**
 * One line for each attempt of a call to Linear (HEY-272, the owner's decision of 2026-12-22): the operation, how long it took and how long the event loop was held meanwhile, what was sent and received, and Linear's rate-limit and complexity headers.
 *
 * NOTHING SECRET IS IN IT. The request's headers are never read, so the key cannot be printed; of an address other than the API's only the host is said, because an upload's carries a signature; and of the body only
 * the operation's name and size, never its variables.
 */

import { loopDelay } from "./loop-delay.ts";

/** The response headers Linear states its limits and a query's cost in. */
const LIMIT_HEADERS = /^(x-ratelimit-|x-complexity$|retry-after$)/;

/** A call to Linear: where, with what, the `request` that makes it, and the `log` its line goes to. */
export type LoggedCall = Readonly<{ url: string; init: RequestInit; request: typeof fetch; log: (line: string) => void }>;

/** Make the `call`, and say its line when it is answered or fails. */
export async function logged(call: LoggedCall): Promise<Response> {
  const say = lineOf(call);
  const answered = async (response: Response): Promise<Response> => {
    say(`status ${response.status}, received ${(await response.clone().arrayBuffer()).byteLength} B${limitsOf(response.headers)}`);
    return response;
  };
  const unanswered = (err: unknown): never => {
    say(`no answer (${failureOf(err)})`);
    throw err;
  };
  return call.request(call.url, call.init).then(answered, unanswered);
}

/** The line of the call to `url` with `init`, timed from now and sent to `log`: what `came` of it ends it. */
function lineOf({ url, init, log }: LoggedCall): (came: string) => void {
  const started = performance.now();
  const held = loopDelay();
  const sent = typeof init.body === "string" || init.body instanceof Uint8Array ? Buffer.byteLength(init.body) : 0;
  return (came) => log(`Linear: ${operationOf(url, init)}: ${Math.round(performance.now() - started)} ms (${held()}), sent ${sent} B, ${came}`);
}

/** The code `freshFetch` gives a call that ran past its time, whose message says which phase it waited in. */
const TIMED_OUT = "UND_ERR_HEADERS_TIMEOUT";

/** Why no answer came, of `err`: a timeout's sentence, else its code or name. NEVER another error's message: the one for a bad header value quotes it, and the key is one. PURE. */
export function failureOf(err: unknown): string {
  const { name, cause } = (err ?? {}) as { name?: string; cause?: { code?: unknown; message?: string } };
  if (cause?.code === TIMED_OUT) return String(cause.message);
  return typeof cause?.code === "string" ? cause.code : String(name);
}

/** What a call to `url` asked for in `init`: the kind and first field of a GraphQL operation, with how many times a batch asks it, or else the method and the host. PURE. */
export function operationOf(url: string, init: RequestInit): string {
  const query = typeof init.body === "string" && init.body.startsWith("{") ? (JSON.parse(init.body) as { query?: unknown }).query : undefined;
  if (typeof query !== "string") return `${init.method ?? "GET"} ${new URL(url).host}`;
  const [, field, viewerField] = /\{\s*(?:\w+:\s*)?(\w+)(?:\s*\{\s*(\w+)\s*\()?/.exec(query) ?? [];
  const named = field === "viewer" && viewerField !== undefined ? `viewer.${viewerField}` : field;
  const batched = query.match(/\bk\d+: /g)?.length ?? 0;
  return `${query.startsWith("mutation") ? "mutation" : "query"} ${named}${batched > 1 ? ` x${batched}` : ""}`;
}

/** The limit headers of `headers` as `name value` pairs, empty when Linear sent none. PURE. */
const limitsOf = (headers: Headers): string => [...headers].filter(([name]) => LIMIT_HEADERS.test(name)).map(([name, value]) => `, ${name.replace(/^x-/, "")} ${value}`).join("");
