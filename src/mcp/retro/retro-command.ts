// @ts-check
/**
 * `atomaut retro [--since=7d] [--until=] [--json]` (HEY-440). Read only, and a run may use it: it asks the board one read and prints it.
 * @module
 */
import { parseArgs } from "node:util";

import { retroText } from "../../ticket-mode/retro-figures/text.ts";
import { BoardRefusalError, readBoardClients } from "../board/board-client.ts";
import type { BoardClient } from "../board/board-client.types.ts";
import { timeArgument } from "../tool-arguments.ts";
import { askRetro } from "./retro-tool.ts";

const USAGE = "usage: atomaut retro [--since=7d] [--until=<time>] [--json]";

export async function fromCommandLine(): Promise<void> {
  try {
    console.log(await retroCommandAnswer(process.argv.slice(2), readBoardClients().board));
  } catch (error) {
    fail(error);
  }
}

function fail(error: unknown): void {
  const said = `atomaut retro: ${String((error as Error).message)}\n`;
  process.stderr.write(error instanceof BoardRefusalError && error.status >= 500 ? said : `${said}${USAGE}\n`);
  process.exitCode = 1;
}

/** What `atomaut retro` prints for `argv`, asked of `board` at `now`, in ms. THROWS for an argument it does not take and for a refusal of the board's. */
export async function retroCommandAnswer(argv: readonly string[], board: BoardClient, now: number = Date.now()): Promise<string> {
  const { values } = parseArgs({ args: [...argv], options: { since: { type: "string" }, until: { type: "string" }, json: { type: "boolean", default: false } } });
  const answer = await askRetro(board, { since: timeArgument(values, "since", now), until: timeArgument(values, "until", now) });
  return values.json ? JSON.stringify(answer, null, 2) : retroText(answer);
}
