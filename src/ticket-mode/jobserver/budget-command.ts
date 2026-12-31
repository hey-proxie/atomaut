// @ts-check
/**
 * `atomaut budget [--json]`, `budget acquire`, `budget release <lease>`, `budget share` and `budget run --name=<what> -- <command>`: the client of the jobserver's socket, for runs and for a person's shell.
 */
import { refuseUnknownFlags } from "../../lib/cli-flags.ts";
import { ownArguments, requestOf } from "./budget-arguments.ts";
import type { Verb } from "./budget-command.types.ts";
import { acquire, release, share } from "./budget-command/lease-verbs.ts";
import { USAGE, usage } from "./budget-command/replies.ts";
import { run } from "./budget-command/run-verb.ts";
import { show } from "./budget-command/show.ts";
import type { CommandDependencies } from "./index.types.ts";
import { watchOutput } from "./leased-command/output-loss.ts";
import { liveDependencies } from "./live-dependencies.ts";

const HELP_FLAGS = new Set(["--help", "-h"]);

const FLAGS = ["--json", "--wait", "--single", "--elastic", "--wide", "--suite", "--own-jobs", "--name=", "--jobs=", "--min-jobs=", "--memory=", "--running=", "--help", "-h"];

/** `argv` as the shell gave it: a flag of `budget`'s own that it does not read is refused, and the command after `--` keeps its flags. */
export async function runFromShell(argv: readonly string[]): Promise<void> {
  refuseUnknownFlags(FLAGS, { entry: new URL("../../commands/ticket-mode/jobserver/budget-cli.ts", import.meta.url).href, command: "atomaut budget", argv: [...ownArguments(argv)] });
  const isRunning = ownArguments(argv).find((each) => !each.startsWith("-")) === "run";
  process.exitCode = await main(argv, liveDependencies(process.env, isRunning ? watchOutput() : undefined));
}

/** The command on `argv` over `dependencies`; answers its exit code. */
export async function main(argv: readonly string[], dependencies: CommandDependencies = liveDependencies()): Promise<number> {
  if (isAskingHelp(argv)) return help(dependencies);
  const request = requestOf(argv);
  if (typeof request === "string") return usage(dependencies, request);
  const [verb] = request.words;
  if (verb === undefined) return show(dependencies, request);
  const act = VERBS[verb];
  return act === undefined ? usage(dependencies, `${verb} is not a verb of budget`) : act(dependencies, request);
}

/** Whether `argv` asks for the usage: a help flag before `--`, but not beside a `run` whose command has no `--` before it, since the flag may then be the command's. PURE. */
function isAskingHelp(argv: readonly string[]): boolean {
  const own = ownArguments(argv);
  const [verb, ...more] = own.filter((each) => !each.startsWith("-"));
  return own.some((each) => HELP_FLAGS.has(each)) && !(verb === "run" && more.length > 0);
}

/** `--help`, over `dependencies`: the usage on stdout, with nothing asked of the board. */
function help(dependencies: CommandDependencies): number {
  dependencies.out(USAGE);
  return 0;
}

const VERBS: Readonly<Record<string, Verb>> = { acquire, release, run, share };
