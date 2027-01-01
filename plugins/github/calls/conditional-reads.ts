import { GhFailureError } from "../gh.ts";
import type { AsyncGh } from "../index.types.ts";
import type { CallCounter } from "./call-counter.types.ts";
import type { Fetched, Kept, ParsedReply, PlainRead, ReadThrough } from "./conditional-reads.types.ts";

/** The status GitHub answers a conditional read with when nothing changed. */
const NOT_MODIFIED = 304;

/** The most ETags kept, unless a reader asks for more; the oldest is dropped for a new one. */
const KEPT = 200;

/**
 * Whether `path` is a path to GET: not a flag, and not GraphQL's endpoint.
 * @param path the argument to check, when there is one
 */
const isPath = (path: string | undefined): path is string => path !== undefined && !path.startsWith("-") && path !== "graphql";

/**
 * `gh`, with the plain GET reads it is given sent with the ETag the last answer carried. `counter` is told of each read GitHub answered with 304.
 * GitHub does not charge the rate limit for a 304, so a repeated read is sent with `If-None-Match` and costs nothing while it is unchanged.
 * The kept ETags live in this process's memory, so a restart asks for the body once and is given the ETag again.
 * @param gh the runner the reads go through
 * @param counter told of each read GitHub answered with 304
 * @param most the most ETags kept: a reader that asks its lists in turn needs room for all of them, or none is ever unchanged
 */
export function conditionalReads(gh: AsyncGh, counter?: Pick<CallCounter, "notModified">, most: number = KEPT): AsyncGh {
  const kept = new Map<string, Kept>();
  return (arguments_) => readConditionally(arguments_, { gh, kept, counter, most });
}

async function readConditionally(arguments_: Parameters<AsyncGh>[0], { gh, kept, counter, most }: ReadThrough): Promise<string> {
  const read = plainRead(arguments_);
  if (read === null) return gh(arguments_);
  const key = `${read.headers.join(" ")} ${read.path}`;
  const fetched = await fetchWithEtag(gh, read, kept.get(key));
  if ("notModified" in fetched) {
    counter?.notModified();
    return fetched.notModified;
  }
  return keptBodyOf(fetched.text, { kept, most }, key) ?? gh(arguments_);
}

function keptBodyOf(text: string, into: Pick<ReadThrough, "kept" | "most">, key: string): string | null {
  const reply = parseReply(text);
  if (reply === null) return null;
  if (reply.etag !== null) keep(into, key, { etag: reply.etag, body: reply.body });
  return reply.body;
}

function keep({ kept, most }: Pick<ReadThrough, "kept" | "most">, key: string, value: Kept): void {
  kept.delete(key);
  kept.set(key, value);
  if (kept.size > most) kept.delete(kept.keys().next().value as string);
}

/**
 * The status, the ETag and the body of what `gh api -i` printed, or null when it printed no status line.
 * @param text what `gh api -i` printed
 */
export function parseReply(text: string): ParsedReply | null {
  const split = /\r?\n\r?\n/.exec(text);
  const head = split === null ? text : text.slice(0, split.index);
  const status = /^HTTP\/\S+ (\d{3})/.exec(head)?.[1];
  if (status === undefined) return null;
  const etag = /^etag:\s*(.+?)\s*$/im.exec(head)?.[1] ?? null;
  return { status: Number(status), etag, body: split === null ? "" : text.slice(split.index + split[0].length) };
}

/**
 * Reads `read` through `gh`, sent with the ETag of `before` when there is one. A 304 is a non-zero exit that printed the status: the body kept is the answer. Any other failure is thrown as the failure it was.
 * `gh api` has no flag for a conditional read, so the ETag goes in as a header with `-H`.
 * @param gh the runner the read goes through
 * @param read the plain GET to make
 * @param before the kept answer for the read, when there is one
 */
async function fetchWithEtag(gh: AsyncGh, read: PlainRead, before: Kept | undefined): Promise<Fetched> {
  try {
    return { text: await gh(["api", ...read.headers, ...(before === undefined ? [] : ["-H", `If-None-Match: ${before.etag}`]), "-i", read.path]) };
  } catch (error) {
    return keptOnNotModified(error, before);
  }
}

/**
 * The body kept in `before` when `error` is a 304 answer; else throws `error`.
 * `gh api` exits non-zero on a 304, so its status is read from the text the failure carries.
 * @param error what the `gh` call failed with
 * @param before the kept answer for the read, when there is one
 */
function keptOnNotModified(error: unknown, before: Kept | undefined): Fetched {
  const reply = error instanceof GhFailureError ? parseReply(error.stdout) : null;
  if (before !== undefined && reply?.status === NOT_MODIFIED) return { notModified: before.body };
  throw error;
}

/**
 * The arguments a conditional read may carry besides its path: header pairs.
 * Only a read that is nothing but a GET of a path is conditional: a call with `--jq`, `--paginate`, a method or a field, and a GraphQL call, is passed on as it was.
 * @param arguments_ the arguments of one `gh` call
 */
function plainRead(arguments_: readonly string[]): PlainRead | null {
  if (arguments_[0] !== "api" || arguments_.length < 2) return null;
  const headers: string[] = [];
  let at = 1;
  while (arguments_[at] === "-H" && arguments_[at + 1] !== undefined) {
    headers.push("-H", arguments_[at + 1]);
    at += 2;
  }
  const path = arguments_[at];
  return at === arguments_.length - 1 && isPath(path) ? { headers, path } : null;
}
