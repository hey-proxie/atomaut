// @ts-check
import type { Readable } from "node:stream";

import { runningToolVersion } from "../install/tool-copy/tool-versions.ts";
import { refuseUnknownFlags } from "../lib/cli-flags.ts";
import { CommandStopError } from "../lib/processes/command-end.ts";
import { actionTools } from "./action-tools.ts";
import { readBoardClients } from "./board/board-client.ts";
import type { BoardClient, BoardClients } from "./board/board-client.types.ts";
import { checkHereTools } from "./check-here/check-here-tool.ts";
import { checkInTools } from "./check-in/check-in-tool.ts";
import { filingTools } from "./filing/filing-tools.ts";
import { writerTools } from "./filing/writer-tool.ts";
import { budgetTools } from "./host-tools/budget-tool.ts";
import { configTools } from "./host-tools/config-tools.ts";
import { doctorTools } from "./host-tools/doctor-tool.ts";
import { maxTools } from "./host-tools/max-tool.ts";
import { repositoryFileTools } from "./host-tools/repository-file-tool.ts";
import { repositoryHoldTools } from "./host-tools/repository-hold-tool.ts";
import { hostServices, restartTools } from "./host-tools/restart-tool.ts";
import { errorTools } from "./logs/errors-tool.ts";
import { logTools } from "./logs/log-tools.ts";
import { monitoringTools } from "./logs/monitoring-tool.ts";
import { paneInputTools } from "./panes/pane-input-tool.ts";
import { paneTools } from "./panes/pane-tool.ts";
import { serveStdio } from "./protocol.ts";
import type { Tool } from "./protocol.types.ts";
import { armTools } from "./pull-requests/arm-tool.ts";
import { disarmTools } from "./pull-requests/disarm-tool.ts";
import { followTools } from "./pull-requests/follow-tool.ts";
import { holdTools } from "./pull-requests/hold-tools.ts";
import { pullRerunTools } from "./pull-requests/pull-rerun-tools.ts";
import { pullTools } from "./pull-requests/pull-tools.ts";
import { readTools } from "./read-tools.ts";
import { retroTools } from "./retro/retro-tool.ts";
import type { BoardToolOptions } from "./server.types.ts";
import { checkNowTools } from "./tickets/check-now-tool.ts";
import { moveTools } from "./tickets/move-tool.ts";
import { pairTools } from "./tickets/pair-tool.ts";
import { recordCheckTools } from "./tickets/record-check-tool.ts";
import { startAnywayTools } from "./tickets/start-anyway-tool.ts";
import { trackerTools } from "./tickets/tracker-tools.ts";
import { MCP_SERVER_NAME } from "./tool-names.ts";

/** A page client for a caller that names none: every call is refused, saying so, and nothing is sent. */
const refuseNoPage = async (): Promise<never> => { throw new Error("this server was given no client of the board's page"); };
const NO_PAGE: BoardClient = { read: refuseNoPage, send: refuseNoPage };

/** A wait of `ms`, for the restart's wait on the board and arm's wait for the merge queue. */
const sleep = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms));

/**
 * Every tool, `check_in` first and then the read tools (the board's log, a run's pane, a host setting, the doctor and the host's budget among them), then the board's actions with its restart and `set_max`, the tracker's writes, the pull request tools, the ask to the arm bot (A11-506), a repository's file (A11-505) and the pairing code,
 * over `board`, with `now` as the clock. `page` is the client of the board's page, which only `pair_code` calls (A11-480), then the following of a pull request no run opened, typing into a run's pane (HEY-5), and last a pull request's checks rerun and a dependency bot asked to rebase (A11-555). `services` are the host's services, which only `restart_board` restarts (A11-504).
 */
export const boardTools = (board: BoardClient, { now = Date.now, page = NO_PAGE, services = hostServices() }: BoardToolOptions = {}): Tool[] =>
  [...checkInTools({ board, now }), ...readTools({ board, now }), ...logTools({ board, now }), ...errorTools({ board, now }), ...monitoringTools({ board, now }), ...retroTools({ board, now }), ...budgetTools({ board }), ...paneTools({ board, now }), ...configTools({ board }), ...doctorTools({ board }), ...actionTools({ board }),
    ...startAnywayTools({ board }), ...restartTools({ board, services, sleep, now }), ...maxTools({ board }), ...trackerTools({ board }), ...writerTools({ board }), ...checkNowTools({ board }), ...recordCheckTools({ board }), ...checkHereTools({ board }), ...pullTools({ board }), ...armTools({ board, sleep }), ...disarmTools({ board }), ...holdTools({ board }), ...repositoryFileTools({ board }), ...pairTools({ board, page, now }), ...followTools({ board }), ...paneInputTools({ board }), ...moveTools({ board }), ...pullRerunTools({ board }), ...repositoryHoldTools({ board }), ...filingTools({ board, now })];

/**
 * `atomaut mcp` itself: the board's tools served on stdin and stdout, unless the arguments, the environment or the board's key refuse the start.
 * It acts as the person, so a run must never reach it. Three locks keep runs out: it refuses to start under `ATOMAUT_TICKET`, the ticket hook refuses a Bash command that starts it, and the hook refuses its tool names (`tool-names.ts`) whatever `tickets.connectors` allows.
 *
 * @param input what the messages are read from, this process's stdin unless a test hands another
 */
export async function serveFromCommandLine(input: Readable = process.stdin): Promise<void> {
  refuseUnknownFlags([], { entry: new URL("../commands/mcp/server-cli.ts", import.meta.url).href, command: "atomaut mcp" });
  const refusal = startRefusal(process.env);
  if (refusal !== null) stopSaying(refusal);
  const clients = boardClientsOrStop();
  await serveStdio({ input, output: process.stdout, tools: boardTools(clients.board, { now: Date.now, page: clients.page }), info: { name: MCP_SERVER_NAME, version: versionWords() } });
}

/**
 * Why the server will not start in this environment, or null: a ticket run (`ATOMAUT_TICKET`) acts for a ticket, never as the person whose key this server uses. PURE.
 * @param environment the environment variables, as process.env has them
 */
export function startRefusal(environment: Record<string, string | undefined>): string | null {
  const ticket = environment.ATOMAUT_TICKET;
  return ticket === undefined || ticket === "" ? null
    : `refused: atomaut mcp acts with the person's board key, and this is the run of ticket ${ticket} (ATOMAUT_TICKET is set): a run never drives the board`;
}

/** This machine's board clients, or the stop with the reader's own sentence when they cannot be read. */
function boardClientsOrStop(): BoardClients {
  try {
    return readBoardClients();
  } catch (error) {
    return stopSaying(String((error as Error)?.message ?? error));
  }
}

/** Stop with `why`, said on stderr, and code 1: stdout stays the protocol's. */
function stopSaying(why: string): never {
  throw new CommandStopError(`atomaut mcp: ${why}`, 1);
}

/** The version `initialize` answers: the release this runs from, or `checkout` for a checkout, which has no tool folder. */
function versionWords(): string {
  try {
    return runningToolVersion() ?? "checkout";
  } catch {
    return "checkout";
  }
}
