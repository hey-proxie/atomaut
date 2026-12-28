// @ts-check
/**
 * `ticket` with `keys`: several tickets in one call, one line each, in the order asked. A ticket with no run on the board is read from the tracker; one that cannot be read says so in its line.
 */
import { pullLabel } from "../../ticket-mode/board-view/pull-label.ts";
import { runStatus } from "../../ticket-mode/board-view/pull-status-and-notes/status-and-holds.ts";
import type { ViewEntry } from "../../ticket-mode/board-view/view-types-and-filters.ts";
import { pullsOf } from "../../ticket-mode/board-view/view-types-and-filters.ts";
import { failureText } from "../board/board-client.ts";
import type { BoardClient } from "../board/board-client.types.ts";
import { runOrNone } from "../board/board-reads.ts";
import type { EntryRead } from "../board/board-reads.types.ts";
import { detailText, oneLine } from "../cap.ts";
import type { TrimmableList } from "../cap.types.ts";
import type { ToolAnswer } from "../protocol.types.ts";
import { isDetailWanted, keysArgument, optionalFlag } from "../tool-arguments.ts";
import type { Arguments } from "../tool-arguments.types.ts";
import type { KeyRead } from "./ticket-keys.types.ts";
import { readTicketText } from "./ticket-text.ts";

/** The most keys one call takes. */
export const KEYS_MAX = 20;

export const KEYS_SCHEMA = { type: "array", items: { type: "string" }, minItems: 1, maxItems: KEYS_MAX, description: `in place of key: up to ${KEYS_MAX} tickets, answered one line each in the order asked` } as const;

const TITLE_CHARS = 90;
const REASON_CHARS = 80;

const EACH_TICKET: TrimmableList = { path: [], drop: "back", keyOf: (item) => (item as KeyRead).key, get: () => "ticket with each key under keys" };

/** Whether `arguments_` are for `keys` rather than one `key`: `keys` given, or neither given, which {@link manyTickets} refuses. PURE. */
export const isForMany = (arguments_: Arguments): boolean => arguments_.keys !== undefined || arguments_.key === undefined;

/**
 * `ticket(keys, detail?)`. THROWS the refusal of arguments that name no list of tickets, before anything is read.
 * @param board the board the tickets are read from
 * @param arguments_ the call's arguments
 */
export async function manyTickets(board: BoardClient, arguments_: Arguments): Promise<ToolAnswer> {
  const keys = checkedKeys(arguments_);
  const reads = await Promise.all(keys.map((key) => readKey(board, key)));
  if (isDetailWanted(arguments_)) return { text: detailText(reads, [EACH_TICKET], "ticket with fewer keys") };
  return { text: reads.map(keyLine).join("\n") };
}

/** The keys of `arguments_`. THROWS the refusal of `key` with `keys`, of neither, of too many and of `text`. */
function checkedKeys(arguments_: Arguments): string[] {
  if ((arguments_.key === undefined) === (arguments_.keys === undefined)) throw new Error(`give key, for one ticket, or keys, for up to ${KEYS_MAX}, and not both`);
  const keys = keysArgument(arguments_);
  if (keys.length > KEYS_MAX) throw new Error(`keys takes at most ${KEYS_MAX} keys, not ${keys.length}`);
  if (optionalFlag(arguments_, "text") === true) throw new Error("text is for one ticket: give key, not keys");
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
function keyLine({ key, run, ticket, error = "" }: KeyRead): string {
  if (run !== undefined) return runLine(run.entry);
  if (ticket !== undefined) return `${key}: ${oneLine(ticket.title, TITLE_CHARS)} | no run on the board; tracker: ${ticket.status}`;
  return `${key}: not read: ${oneLine(error, 160)}`;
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
  const isOpened = outcome.kind === "ready-pr" || outcome.kind === "draft-pr";
  return isOpened || !outcome.reason ? outcome.kind : `${outcome.kind}: ${oneLine(outcome.reason, REASON_CHARS)}`;
}
