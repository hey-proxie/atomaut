// @ts-check
/**
 * `atomaut guidance <interview|check|proposals|accept <id>|reject <id>> [--repo <path>]`.
 */
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { parseArgs } from "node:util";

import { clackPrompts } from "../../install/prompts/prompts.ts";
import { messageOf } from "../../lib/attempt.ts";
import { readTicketSettings } from "../settings/host-file-reading.ts";
import { checkGuidance } from "./check.ts";
import type { GuidanceAsked } from "./guidance.types.ts";
import { runInterview } from "./interview.ts";
import type { GuidanceCommand } from "./interview.types.ts";
import { decideProposal, sayProposals } from "./proposal-command.ts";

const USAGE = "usage: atomaut guidance <interview|check|proposals> [--repo <path>]\n       atomaut guidance accept <id> [--repo <path>] [--paths a,b] [--labels a,b] [--review-by YYYY-MM-DD]\n       atomaut guidance reject <id>";

/**
 * Runs the command on this process's terminal and sets its exit status: 1 when `check` found something, 2 when it could not run.
 * @param arguments_ the command line after `guidance`
 */
export async function fromCommandLine(arguments_: string[]): Promise<void> {
  const isInteractive = Boolean(process.stdin.isTTY && process.stdout.isTTY);
  const command = { cwd: process.cwd(), interactive: isInteractive, prompts: clackPrompts(), today: new Date().toISOString().slice(0, 10), say: (line: string) => { console.log(line); }, host: () => readTicketSettings(), now: Date.now };
  try {
    process.exitCode = await runGuidance(arguments_, command);
  } catch (error) {
    console.error(`atomaut guidance: ${messageOf(error)}`);
    process.exitCode = 2;
  } finally {
    if (isInteractive) process.stdin.destroy();
  }
}

/**
 * The command itself; throws when it cannot run.
 * @param arguments_ the command line after `guidance`
 * @param command where it runs, how it asks and where it says
 * @returns the exit status
 */
export async function runGuidance(arguments_: string[], command: GuidanceCommand): Promise<number> {
  const request = asked(arguments_);
  if (request.action === "proposals") return sayProposals(command);
  if (request.action === "accept" || request.action === "reject") return decideProposal(request, command);
  const root = checkoutAt(resolve(command.cwd, folderOf(request)));
  return request.action === "check" ? check(root, command) : interview(root, command);
}

/** The action and the folder that `arguments_` name; anything else is refused with the usage. */
function asked(arguments_: string[]): GuidanceAsked {
  const text = { type: "string" } as const;
  const { values, positionals } = parseArgs({ args: arguments_, strict: true, allowPositionals: true, options: { repo: text, paths: text, labels: text, "review-by": text } });
  const [action, id] = positionals;
  if (!isAction(action) || positionals.length !== (NAMING_ACTIONS.has(action) ? 2 : 1)) throw new Error(USAGE);
  return { action, id, repo: values.repo, paths: listOf(values.paths), labels: listOf(values.labels), reviewBy: values["review-by"] };
}

const ACTIONS: ReadonlySet<string> = new Set(["interview", "check", "proposals", "accept", "reject"]);

const NAMING_ACTIONS: ReadonlySet<string> = new Set(["accept", "reject"]);

const isAction = (action: string): action is GuidanceAsked["action"] => ACTIONS.has(action);

const listOf = (words = ""): string[] => words.split(",").map((word) => word.trim()).filter((word) => word !== "");

const folderOf = ({ repo: folder = "." }: GuidanceAsked): string => folder;

/** Tells `say` what `check` found at `root` as of `today`: 1 when something would not reach a brief. */
async function check(root: string, { today, say }: GuidanceCommand): Promise<number> {
  const { lines, isSound } = await checkGuidance(root, today);
  for (const line of lines) say(line);
  return isSound ? 0 : 1;
}

async function interview(root: string, { interactive, prompts, say }: GuidanceCommand): Promise<number> {
  if (!interactive) throw new Error("the interview needs a terminal");
  await runInterview({ root, prompts, say });
  return 0;
}

/** The checkout that holds `folder`: the nearest one up that has a `.git`. */
function checkoutAt(folder: string): string {
  let at = folder;
  while (!existsSync(join(at, ".git"))) {
    if (isSearchOver(at)) throw new Error(`${folder} is in no git checkout: run it in one, or name it with --repo`);
    at = dirname(at);
  }
  return at;
}

const isSearchOver = (folder: string): boolean => dirname(folder) === folder || folder === homedir();
