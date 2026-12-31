/**
 * `atomaut monitoring logs|figures …` (HEY-592): the stored log lines and figures of every host that ships to the monitoring store.
 *
 * Read only, and a run may use it: it asks the board one read and prints it, so a worker is given no address and no token. Exit 0: answered. Exit 1: an argument it does not take. Exit 3: it could not answer.
 * @module
 */
import { parseArgs } from "node:util";

import { BoardRefusalError, readBoardClients } from "../board/board-client.ts";
import type { BoardClient } from "../board/board-client.types.ts";
import { timeArgument } from "../tool-arguments.ts";
import type { MonitoringAsk, MonitoringCommandAsk, MonitoringFailure } from "./monitoring.types.ts";
import { monitoringText } from "./monitoring-text.ts";
import { askMonitoring } from "./monitoring-tool.ts";

const USAGE = "usage: atomaut monitoring logs [--host=] [--unit=] [--level=info|warn|error] [--match=] [--since=1h] [--until=] [--limit=] [--json]\n"
  + "       atomaut monitoring figures --query=<MetricsQL> [--since=1h] [--until=] [--step=<seconds>] [--json]";

const SHARED = { since: { type: "string" }, until: { type: "string" }, json: { type: "boolean", default: false } } as const;
const OPTIONS = {
  logs: { ...SHARED, host: { type: "string" }, unit: { type: "string" }, level: { type: "string" }, match: { type: "string" }, limit: { type: "string" } },
  figures: { ...SHARED, query: { type: "string" }, step: { type: "string" } },
} as const;

/** An argument the command does not take. */
class ArgumentRefusalError extends Error {
  override name = "ArgumentRefusalError";
}

export async function fromCommandLine(): Promise<void> {
  try {
    console.log(await monitoringAnswer(process.argv.slice(2), readBoardClients().board));
  } catch (error) {
    printFailure(monitoringFailure(error));
  }
}

function printFailure({ said, code }: MonitoringFailure): void {
  process.stderr.write(said);
  process.exitCode = code;
}

/** What stderr says of `error`, with the usage line when the arguments are at fault. PURE. */
export function monitoringFailure(error: unknown): MonitoringFailure {
  const said = `atomaut monitoring: ${String((error as Error).message)}\n`;
  const isArgument = error instanceof ArgumentRefusalError || (error instanceof BoardRefusalError && error.status === 400);
  return isArgument ? { said: `${said}${USAGE}\n`, code: 1 } : { said, code: 3 };
}

/** What the command prints for `argv`, asked of `board` at `now`, in ms. THROWS for an argument it does not take and for a read that cannot be answered. */
export async function monitoringAnswer(argv: readonly string[], board: BoardClient, now: number = Date.now()): Promise<string> {
  const { ask, json } = parsed(argv, now);
  const read = await askMonitoring(board, ask);
  if (json) return JSON.stringify(read, null, 2);
  const { head, lines } = monitoringText(read);
  return [head, ...lines].join("\n");
}

/** The ask `argv` names at `now`. THROWS an {@link ArgumentRefusalError} for an argument it does not take. */
function parsed(argv: readonly string[], now: number): MonitoringCommandAsk {
  try {
    return askedBy(argv, now);
  } catch (error) {
    throw new ArgumentRefusalError(String((error as Error).message));
  }
}

function askedBy([read, ...rest]: readonly string[], now: number): MonitoringCommandAsk {
  if (read !== "logs" && read !== "figures") throw new Error("say what to read: logs or figures");
  const values = parseArgs({ args: rest, options: OPTIONS[read] }).values as Readonly<Record<string, string | boolean | undefined>>;
  const { json } = values;
  const fields = Object.fromEntries(Object.entries(values).filter(([name]) => !["json", "since", "until"].includes(name))) as Partial<MonitoringAsk>;
  return { ask: { ...fields, read, since: timeArgument(values, "since", now), until: timeArgument(values, "until", now) }, json: json === true };
}
