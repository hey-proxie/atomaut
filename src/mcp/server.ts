#!/usr/bin/env node
// @ts-check
// eslint-disable-next-line clean-code-book/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// command: mcp -- a stdio MCP server over this machine's board: its status, what needs attention, and its actions, as tools for any AI agent (A11-467)
/**
 * Stdout is the protocol's, so every log line goes to stderr.
 */
import { realpathSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { refuseUnknownFlags } from "../lib/cli-flags.ts";
import { runningToolVersion } from "../install/tool-versions.ts";
import { actionTools } from "./action-tools.ts";
import { armTools } from "./arm-tool.ts";
import { budgetTools } from "./budget-tool.ts";
import { type BoardClient, type BoardClients, readBoardClients } from "./board-client.ts";
import { configTools } from "./config-tools.ts";
import { doctorTools } from "./doctor-tool.ts";
import { errorTools } from "./errors-tool.ts";
import { filingTools } from "./filing-tools.ts";
import { serveStdio, type Tool } from "./protocol.ts";
import { logTools } from "./log-tools.ts";
import { pairTools } from "./pair-tool.ts";
import { paneInputTools } from "./pane-input-tool.ts";
import { paneTools } from "./pane-tool.ts";
import { readTools } from "./read-tools.ts";
import { pullRerunTools } from "./pull-rerun-tools.ts";
import { pullTools } from "./pull-tools.ts";
import { repoFileTools } from "./repo-file-tool.ts";
import { moveTools } from "./move-tool.ts";
import { repoHoldTools } from "./repo-hold-tool.ts";
import { startAnywayTools } from "./start-anyway-tool.ts";
import { hostServices, restartTools, type ServiceControl } from "./restart-tool.ts";
import { MCP_SERVER_NAME } from "./tool-names.ts";
import { trackerTools } from "./tracker-tools.ts";
import { writerTools } from "./writer-tool.ts";

/** A page client for a caller that names none: every call is refused, saying so, and nothing is sent. */
const refuseNoPage = async (): Promise<never> => { throw new Error("this server was given no client of the board's page"); };
const NO_PAGE: BoardClient = { read: refuseNoPage, send: refuseNoPage };

/** A wait of `ms`, for the restart's wait on the board and arm's wait for the merge queue. */
const sleep = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms));

/**
 * Every tool the server offers, over `board`, with `now` as the clock.
 * @param board the board's client that the tools call
 * @param now the clock, `Date.now` by default
 * @param page the client of the board's page, which pairing, typing into a run's pane and the pull request reruns and rebase ask use
 * @param services the host's services, which only the board restart uses
 */
export const boardTools = (board: BoardClient, now: () => number = Date.now, page: BoardClient = NO_PAGE, services: ServiceControl = hostServices()): Tool[] =>
  [...readTools({ board, now }), ...logTools({ board, now }), ...errorTools({ board, now }), ...budgetTools({ board }), ...paneTools({ board, now }), ...configTools({ board }), ...doctorTools({ board }), ...actionTools({ board }),
    ...startAnywayTools({ board }), ...restartTools({ board, services, sleep, now }), ...trackerTools({ board }), ...writerTools({ board }), ...pullTools({ board }), ...armTools({ board, sleep }), ...repoFileTools({ board }), ...pairTools({ board, page, now }), ...paneInputTools({ board }), ...moveTools({ board }), ...pullRerunTools({ board }), ...repoHoldTools({ board }), ...filingTools({ board, now })];

/** `atomaut mcp` itself: the board's tools served on stdin and stdout, unless the arguments, the environment or the board's key refuse the start. */
async function serveFromCommandLine(): Promise<void> {
  refuseUnknownFlags([], { entry: import.meta.url, command: "atomaut mcp" });
  const refusal = startRefusal(process.env);
  if (refusal !== null) exitSaying(refusal);
  const clients = boardClientsOrExit();
  await serveStdio({ input: process.stdin, output: process.stdout, tools: boardTools(clients.board, Date.now, clients.page), info: { name: MCP_SERVER_NAME, version: versionWords() } });
}

/**
 * Why the server will not start in this environment, or null: a ticket run (`ATOMAUT_TICKET`) acts for a ticket, never as the person whose key this server uses. PURE.
 * @param env the environment the server starts in, read for `ATOMAUT_TICKET`
 */
export function startRefusal(env: Record<string, string | undefined>): string | null {
  const ticket = env.ATOMAUT_TICKET;
  return ticket === undefined || ticket === "" ? null
    : `refused: atomaut mcp acts with the person's board key, and this is the run of ticket ${ticket} (ATOMAUT_TICKET is set): a run never drives the board`;
}

/** This machine's board clients, or the exit with the reader's own sentence when they cannot be read. */
function boardClientsOrExit(): BoardClients {
  try {
    return readBoardClients();
  } catch (error) {
    return exitSaying(String((error as Error)?.message ?? error));
  }
}

/** Say `why` on stderr and exit 1: stdout stays the protocol's. */
function exitSaying(why: string): never {
  process.stderr.write(`atomaut mcp: ${why}\n`);
  process.exit(1);
}

/** The version `initialize` answers: the release this runs from, or `checkout` for a checkout, which has no tool folder. */
function versionWords(): string {
  try {
    return runningToolVersion() ?? "checkout";
  } catch {
    return "checkout";
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ? realpathSync(process.argv[1]) : "").href) await serveFromCommandLine();
