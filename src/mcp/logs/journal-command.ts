// @ts-check
/**
 * `atomaut ticket:journal --host=<name> --match=<text> --since=<time> [--until=<time>] [--unit=<name>] [--json]` (HEY-582): the lines of one host in the monitoring store that hold a text, at any level.
 *
 * Read only, and a run may use it: it asks the board one read, so a verifier sees another host's journal without the store's port. Exit 0: read, and the store has the host's lines for the whole window. Exit 1: an argument it
 * does not take. Exit 3: it cannot answer, or the window has a gap, so finding nothing proves nothing.
 * @module
 */
import { parseArgs } from "node:util";

import { journalText } from "../../ticket-mode/failure-alerts/journal.ts";
import type { JournalRead } from "../../ticket-mode/failure-alerts/journal.types.ts";
import { BoardRefusalError, readBoardClients } from "../board/board-client.ts";
import type { BoardClient } from "../board/board-client.types.ts";
import { timeArgument } from "../tool-arguments.ts";
import type { JournalAnswer, JournalArguments, JournalCommandAsk, JournalFailure } from "./journal-command.types.ts";

const USAGE = "usage: atomaut ticket:journal --host=<name> --match=<text> --since=<time> [--until=<time>] [--unit=<name>] [--json]";

const OPTIONS = { host: { type: "string" }, match: { type: "string" }, since: { type: "string" }, until: { type: "string" }, unit: { type: "string" }, json: { type: "boolean", default: false } } as const;

/** An argument the command does not take. */
class ArgumentRefusalError extends Error {
  override name = "ArgumentRefusalError";
}

export async function fromCommandLine(): Promise<void> {
  try {
    await printAnswer(process.argv.slice(2));
  } catch (error) {
    printFailure(journalFailure(error));
  }
}

async function printAnswer(argv: readonly string[]): Promise<void> {
  const { text, code } = await journalAnswer(argv, readBoardClients().board);
  console.log(text);
  process.exitCode = code;
}

function printFailure({ said, code }: JournalFailure): void {
  process.stderr.write(said);
  process.exitCode = code;
}

/** What stderr says of `error`, with the usage line when the arguments are at fault. PURE. */
export function journalFailure(error: unknown): JournalFailure {
  const said = `atomaut ticket:journal: ${String((error as Error).message)}\n`;
  const isArgument = error instanceof ArgumentRefusalError || (error instanceof BoardRefusalError && error.status === 400);
  return isArgument ? { said: `${said}${USAGE}\n`, code: 1 } : { said, code: 3 };
}

/** What the command prints for `argv`, asked of `board` at `now`, in ms. THROWS for an argument it does not take and for a search that cannot be answered. */
export async function journalAnswer(argv: readonly string[], board: BoardClient, now: number = Date.now()): Promise<JournalAnswer> {
  const { query, json } = askOf(argv, now);
  const read = (await board.read(`/api/monitoring/journal?${query}`)) as JournalRead;
  return { text: json ? JSON.stringify(read, null, 2) : journalText(read), code: read.gaps.length === 0 ? 0 : 3 };
}

/** The query `argv` names at `now`. THROWS an {@link ArgumentRefusalError} for an argument it does not take. */
function askOf(argv: readonly string[], now: number): JournalCommandAsk {
  try {
    return askedBy(argv, now);
  } catch (error) {
    throw new ArgumentRefusalError(String((error as Error).message));
  }
}

function askedBy(argv: readonly string[], now: number): JournalCommandAsk {
  const { values } = parseArgs({ args: [...argv], options: OPTIONS });
  const { host, match, json } = values;
  const sinceMs = timeArgument(values, "since", now);
  if (host === undefined || match === undefined || sinceMs === undefined) throw new Error("--host, --match and --since are required");
  return { query: queryOf({ host, match, sinceMs, untilMs: timeArgument(values, "until", now), unit: values.unit }), json };
}

function queryOf({ host, match, sinceMs, untilMs, unit }: JournalArguments): URLSearchParams {
  return new URLSearchParams({ host, match, since: String(sinceMs), ...(untilMs !== undefined && { until: String(untilMs) }), ...(unit !== undefined && { unit }) });
}
