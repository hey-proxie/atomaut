// @ts-check
/**
 * `atomaut guidance <interview|check> [--repo <path>]`.
 */
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { parseArgs } from "node:util";

import { clackPrompts } from "../../install/prompts/prompts.ts";
import { messageOf } from "../../lib/attempt.ts";
import { checkGuidance } from "./check.ts";
import type { GuidanceAsked } from "./guidance.types.ts";
import { runInterview } from "./interview.ts";
import type { GuidanceCommand } from "./interview.types.ts";

const USAGE = "usage: atomaut guidance <interview|check> [--repo <path>]";

/**
 * Runs the command on this process's terminal and sets its exit status: 1 when `check` found something, 2 when it could not run.
 * @param arguments_ the command line after `guidance`
 */
export async function fromCommandLine(arguments_: string[]): Promise<void> {
  const isInteractive = Boolean(process.stdin.isTTY && process.stdout.isTTY);
  const command = { cwd: process.cwd(), interactive: isInteractive, prompts: clackPrompts(), today: new Date().toISOString().slice(0, 10), say: (line: string) => { console.log(line); } };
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
  const { action, repo } = asked(arguments_);
  const root = checkoutAt(resolve(command.cwd, repo));
  return action === "check" ? check(root, command) : interview(root, command);
}

/** The action and the folder that `arguments_` name; anything else is refused with the usage. */
function asked(arguments_: string[]): GuidanceAsked {
  const { values, positionals } = parseArgs({ args: arguments_, strict: true, allowPositionals: true, options: { repo: { type: "string", default: "." } } });
  const [action] = positionals;
  if (positionals.length !== 1 || !isAction(action)) throw new Error(USAGE);
  return { action, repo: values.repo };
}

const isAction = (action: string): action is GuidanceAsked["action"] => action === "interview" || action === "check";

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
