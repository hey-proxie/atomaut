#!/usr/bin/env node
// @ts-check
/**
 * `atomaut errors [--since=1h] [--host=] [--unit=] [--json]`: the units that failed or restarted and the errors that repeat, from the monitoring store (HEY-289), or from the board's own
 * host's journal where the board has no store (HEY-321).
 *
 * Read only, and a run may use it, unlike `atomaut mcp`: it asks the board one read and prints it, so a worker sees what the dashboard shows without the store's ports or Grafana's password.
 * @module
 */
import { realpathSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { errorsText } from "../ticket-mode/failure-alerts/errors.ts";
import { timeArgument } from "./tool-arguments.ts";
import { BoardRefusal, readBoardClients } from "./board-client.ts";
import type { BoardClient } from "./board-client.types.ts";
import { askErrors } from "./errors-tool.ts";

const HOUR_MS = 3_600_000;
const USAGE = "usage: atomaut errors [--since=1h] [--host=<name>] [--unit=<name>] [--json]";

async function fromCommandLine(): Promise<void> {
  try {
    console.log(await errorsAnswer(process.argv.slice(2), readBoardClients().board));
  } catch (error) {
    process.stderr.write(failureText(error));
    process.exitCode = 1;
  }
}

/** What stderr says of `error`. The usage line follows unless the board failed (a status of 500 or more) or has nothing to answer from (404), where the arguments are not at fault. PURE. */
export function failureText(error: unknown): string {
  const said = `atomaut errors: ${String((error as Error).message)}\n`;
  return error instanceof BoardRefusal && isNotTheArguments(error.status) ? said : `${said}${USAGE}\n`;
}

const isNotTheArguments = (status: number): boolean => status === 404 || status >= 500;

/** What `atomaut errors` prints for `argv`, asked of `board` at `now`, in ms. THROWS for an argument it does not take and for a refusal of the board's. */
export async function errorsAnswer(argv: readonly string[], board: BoardClient, now: number = Date.now()): Promise<string> {
  const { values } = parseArgs({ args: [...argv], options: { since: { type: "string" }, host: { type: "string" }, unit: { type: "string" }, json: { type: "boolean", default: false } } });
  const sinceMs = timeArgument(values, "since", now) ?? now - HOUR_MS;
  const read = await askErrors(board, { sinceMs, host: values.host, unit: values.unit });
  return values.json ? JSON.stringify(read, null, 2) : errorsText(read);
}

if (import.meta.url === pathToFileURL(process.argv[1] ? realpathSync(process.argv[1]) : "").href) await fromCommandLine();
