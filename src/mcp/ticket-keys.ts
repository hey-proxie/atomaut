// @ts-check
/**
 * `ticket` with `keys`: several tickets in one call, one line each, in the order asked. A ticket with no run on the board is read from the tracker; one that cannot be read says so in its line.
 */
import { pullLabel } from "../ticket-mode/board-view/pull-label.ts";
import { runStatus } from "../ticket-mode/board-view/pull-status-and-notes.ts";
import { pullsOf, type ViewEntry } from "../ticket-mode/board-view/view-types-and-filters.ts";
import type { TicketTextRead } from "../ticket-mode/board-routes/tracker-read-route.ts";
import { keysArgument, optionalFlag, isDetailWanted } from "./tool-arguments.ts";
import type { Args } from "./tool-arguments.types.ts";
import { failureText } from "./board-client.ts";
import type { BoardClient } from "./board-client.types.ts";
import { runOrNone } from "./board-reads.ts";
import type { EntryRead } from "./board-reads.types.ts";
import { detailText, oneLine } from "./cap.ts";
import type { TrimmableList } from "./cap.types.ts";
import type { ToolAnswer } from "./protocol.types.ts";
import { readTicketText } from "./ticket-text.ts";

/** The most keys one call takes. */
export const KEYS_MAX = 20;

export const KEYS_SCHEMA = { type: "array", items: { type: "string" }, minItems: 1, maxItems: KEYS_MAX, description: `in place of key: up to ${KEYS_MAX} tickets, answered one line each in the order asked` } as const;

const TITLE_CHARS = 90;
const REASON_CHARS = 80;

/** What one key answered: its run, the tracker's ticket, or why neither was read. */
type KeyRead = Readonly<{ key: string; run?: EntryRead; ticket?: TicketTextRead; error?: string }>;

const EACH_TICKET: TrimmableList = { path: [], drop: "back", keyOf: (item) => (item as KeyRead).key, get: () => "ticket with each key under keys" };

/** Whether `args` are for `keys` rather than one `key`: `keys` given, or neither given, which {@link manyTickets} refuses. PURE. */
export const asksForMany = (args: Args): boolean => args.keys !== undefined || args.key === undefined;

/**
 * `ticket(keys, detail?)`. THROWS the refusal of arguments that name no list of tickets, before anything is read.
 * @param board the board the tickets are read from
 * @param args the call's arguments
 */
export async function manyTickets(board: BoardClient, args: Args): Promise<ToolAnswer> {
  const keys = checkedKeys(args);
  const reads = await Promise.all(keys.map((key) => readKey(board, key)));
  if (isDetailWanted(args)) return { text: detailText(reads, [EACH_TICKET], "ticket with fewer keys") };
  return { text: reads.map(keyLine).join("\n") };
}

/** The keys of `args`. THROWS the refusal of `key` with `keys`, of neither, of too many and of `text`. */
function checkedKeys(args: Args): string[] {
  if ((args.key === undefined) === (args.keys === undefined)) throw new Error(`give key, for one ticket, or keys, for up to ${KEYS_MAX}, and not both`);
  const keys = keysArgument(args);
  if (keys.length > KEYS_MAX) throw new Error(`keys takes at most ${KEYS_MAX} keys, not ${keys.length}`);
  if (optionalFlag(args, "text") === true) throw new Error("text is for one ticket: give key, not keys");
  return keys;
}

/**
 * One ticket, from the board's run or else the tracker.
 * @param board where it is read
 * @param key the ticket's key
 */
async function readKey(board: BoardClient, key: string): Promise<KeyRead> {
  try {
    const run = await runOrNone(board, key);
    return run === null ? { key, ticket: await readTicketText(board, key) } : { key, run };
  } catch (error) {
    return { key, error: failureText(error) };
  }
}

/**
 * One ticket's line. PURE.
 * @param read what the key answered
 * @param read.key the ticket's key
 * @param read.run its run, when the board has one
 * @param read.ticket the tracker's ticket, when there is no run
 * @param read.error why neither was read
 */
function keyLine({ key, run, ticket, error }: KeyRead): string {
  if (run !== undefined) return runLine(run.entry);
  if (ticket !== undefined) return `${key}: ${oneLine(ticket.title, TITLE_CHARS)} | no run on the board; tracker: ${ticket.status}`;
  return `${key}: not read: ${oneLine(error ?? "", 160)}`;
}

/**
 * The line of a ticket with a run: title, phase, status, outcome and each pull request's state. PURE.
 * @param entry the run
 */
function runLine(entry: EntryRead["entry"]): string {
  const pulls = pullsOf(entry).map(({ url }) => `${pullLabel(url)} ${entry.pullStates?.[url] ?? "state unread"}`);
  const said = [`${entry.ticket.key}: ${oneLine(String(entry.ticket.title ?? ""), TITLE_CHARS)}`, `${entry.phase}, ${runStatus(entry, [entry])}, outcome ${outcomeWords(entry)}`];
  return [...said, pulls.length === 0 ? "no pull request" : pulls.join(", ")].join(" | ");
}

/**
 * The outcome's kind, with the reason of one that opened no pull request. PURE.
 * @param entry the run
 * @param entry.outcome what the run ended with
 */
function outcomeWords({ outcome }: ViewEntry): string {
  if (outcome === undefined) return "none yet";
  const opened = outcome.kind === "ready-pr" || outcome.kind === "draft-pr";
  return opened || !outcome.reason ? outcome.kind : `${outcome.kind}: ${oneLine(outcome.reason, REASON_CHARS)}`;
}
