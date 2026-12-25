// @ts-check
/** Everything here crosses a `postMessage`, which structured-clones it, so it stays plain data with no functions. */
import type { ReadPaths } from "./read-routes.types.ts";
import type { BoardSnapshot, Known, KnownCopies } from "./thread-messages.types.ts";
import type { Queue } from "./queue/queue-entries-and-outcomes.ts";
import type { Json } from "./board-routes/local-http.types.ts";
import type { TicketSettings } from "./settings/index.types.ts";

/** The code a request thread exits with when it cannot listen (the port is taken): the instance then refuses to start, and stops at once. */
export const LISTEN_FAILED = 3;

/** What a request thread's `workerData` says it is, so the module starts serving only in the worker `serve()` made. */
export const REQUEST_THREAD = "atomaut request thread";

/**
 * What the request thread starts with: the settings, the key, the files the reads open, the first snapshot, this instance's claimant, and the facts the Plugins and Settings reads
 * would otherwise run a program for, read once on the board thread: the tool's version as the Plugins section names it, and the release the plugins' contracts are checked against.
 * The claimant is read there too, since the first read of it writes the instance's id.
 */
export type RequestThreadData = Readonly<{
  role: typeof REQUEST_THREAD;
  settings: TicketSettings;
  claimant: string;
  key: string;
  paths: ReadPaths;
  snapshot: BoardSnapshot;
  toolVersion: string;
  agentOrgVersion: string | null;
}>;

/**
 * The tickets a request's body names, whose copies travel with it: its `keys`, its `key`, and that ticket's sub-issues the page holds a copy of, as the parent's copy lists them
 * or as their own copies name their parent, since Queue children queues the page's copy of each. PURE.
 * @param body the request's parsed JSON body, with its `keys` and `key`
 * @param known the board's copies of tickets, read for a parent's sub-issues
 */
export function namedKeys(body: Json, known: Pick<Known, "tickets">): string[] {
  const keys = Array.isArray(body.keys) ? body.keys.map(String) : [];
  const key = typeof body.key === "string" ? [body.key] : [];
  const listed = key.flatMap((parent) => known.tickets.get(parent)?.children ?? []);
  const children = known.tickets.values().filter((ticket) => typeof ticket.parent === "string" && key.includes(ticket.parent)).map((ticket) => ticket.key).toArray();
  return [...new Set([...keys, ...key, ...listed, ...children])];
}

/** The copies `known` holds of `keys`, null for each it has none of. PURE. */
export function copiesOf(known: Known, keys: readonly string[]): KnownCopies {
  return { tickets: keys.map((key) => [key, known.tickets.get(key) ?? null] as const), claims: keys.map((key) => [key, known.claims.get(key) ?? null] as const) };
}

/** Puts `copies` in `known`: a copy replaces the board's own, and a null takes the board's away, so both boards hold the same for those tickets. */
export function applyCopies(known: Known, copies: KnownCopies): void {
  for (const [key, ticket] of copies.tickets) {
    if (ticket === null) known.tickets.delete(key);
    else known.tickets.set(key, ticket);
  }
  for (const [key, claimant] of copies.claims) {
    if (claimant === null) known.claims.delete(key);
    else known.claims.set(key, claimant);
  }
}
