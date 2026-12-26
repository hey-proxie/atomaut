#!/usr/bin/env node
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// command: ticket:paperwork -- print what a pull request's paperwork is missing, as JSON: `ticket:paperwork <pull request url> [--ticket <KEY>]` (HEY-375)
/**
 * The Region is the ticket's and its plans' when a run holds the pull request (`--ticket`, else `ATOMAUT_TICKET`), else the body's own `## Region` section.
 * Exit 1 means the facts could not be read, and 2 means wrong arguments. It runs no acceptance command.
 */
import { execFile } from "node:child_process";
import { realpathSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { sandboxGitEnvironment } from "../lib/git-environment.ts";
import { activatePlugins, realPluginDependencies } from "../plugins/active.ts";
import { gateHelpers } from "../plugins/reviewing-gate.ts";
import { defaultCatalog } from "../plugins/registry.ts";
import { readSides } from "../test-titles/test-titles-cli-program.ts";
import { readPaperwork } from "./paperwork/read.ts";
import type { ReadSeams } from "./paperwork/read.types.ts";
import { gateReviewJudge, loadReviewerGate } from "./reviewer-port/reviewer-port.ts";
import type { TicketSettings } from "./settings/index.types.ts";
import { ticketPaperworkOf } from "./pull-opening/pr-open-ticket.ts";
import { hostSettingsOf, TICKET_ENV } from "./worktree-command.ts";
import type { PaperworkAsk } from "./paperwork-command.types.ts";

const PULL_URL = /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/\d+$/;
const GIT_MS = 60_000;
const USAGE = "usage: ticket:paperwork https://github.com/<owner>/<repo>/pull/<number> [--ticket <KEY>]\n";

const git: ReadSeams["git"] = async (clone, arguments_) => {
  const { stdout } = await promisify(execFile)("git", ["-C", clone, ...arguments_], { encoding: "utf8", env: sandboxGitEnvironment(), timeout: GIT_MS, maxBuffer: 64 * 1024 * 1024 });
  return stdout;
};

async function main(argv: readonly string[]): Promise<number> {
  const asked = askedOf(argv, process.env);
  if (asked !== null) return printPaperwork(asked);
  process.stderr.write(USAGE);
  return 2;
}

/**
 * The arguments `argv` as a pull request and a ticket key ("" for none, `environment` naming the run's), or null when they are wrong. PURE.
 * @param argv the command's arguments
 * @param environment the variables the run's ticket key is read from
 */
function askedOf(argv: readonly string[], environment: NodeJS.ProcessEnv): PaperworkAsk | null {
  const [url = "", flag, key, ...rest] = argv;
  const isKeyed = flag === "--ticket" && key !== undefined && rest.length === 0;
  const isUnderstood = PULL_URL.test(url) && (flag === undefined || isKeyed);
  return isUnderstood ? { url, ticket: key ?? environment[TICKET_ENV.key] ?? "" } : null;
}

async function printPaperwork({ url, ticket }: PaperworkAsk): Promise<number> {
  try {
    process.stdout.write(`${JSON.stringify(await paperworkOf(url, ticket))}\n`);
    return 0;
  } catch (error) {
    process.stderr.write(`ticket:paperwork: ${Error.isError(error) ? error.message.split("\n", 1)[0] : String(error)}\n`);
    return 1;
  }
}

/** The paperwork of the pull request `url`, read for the ticket `ticket` through the run's host settings. */
async function paperworkOf(url: string, ticket: string) {
  return readPaperwork(url, await seamsOf(ticket, hostSettingsOf(process.env)));
}

async function seamsOf(ticket: string, settings: TicketSettings): Promise<ReadSeams> {
  await loadReviewerGate();
  const dependencies = realPluginDependencies({ reviewing: gateHelpers(), env: process.env, stateDir: settings.stateDir, pick: settings.pick, clones: settings.clones, review: gateReviewJudge });
  const active = await activatePlugins(settings.providers, defaultCatalog(), { deps: dependencies, blocks: ticket === "" ? ["codeHost"] : ["codeHost", "tracker"] });
  const host = active.codeHost();
  return {
    git, clones: settings.clones, titles: readSides,
    state: (address) => host.readReviewState(address, { fresh: true }),
    ticket: async () => (ticket === "" ? null : await ticketPaperworkOf(ticket, settings, () => active.tracker())),
  };
}

if (import.meta.url === pathToFileURL(process.argv[1] ? realpathSync(process.argv[1]) : "").href) process.exit(await main(process.argv.slice(2)));
