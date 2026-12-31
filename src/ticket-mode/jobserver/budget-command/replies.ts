// @ts-check
/** What `atomaut budget` answers when it does nothing: the usage, a refusal, and their exit codes. */
import type { CommandDependencies } from "../index.types.ts";

export const USAGE = [
  "usage: atomaut budget [--json]",
  "       atomaut budget acquire --name=<what> [--jobs=<n> [--min-jobs=<n>]] [--memory=<size>] [--wait]",
  "       atomaut budget release <lease>",
  "       atomaut budget run --name=<what> [--jobs=<n> [--min-jobs=<n>]] [--memory=<size>] [--single | --elastic | --wide | --suite] -- <command>",
  "       atomaut budget share --running=<n> [--jobs=<n>]",
  "       atomaut budget [<verb>] --help",
  "--min-jobs with --elastic, or around a break check, which it makes elastic, is what the lease gives cores back down to while something waits.",
  "--min-jobs under --jobs, without --elastic, also says what the command needs: it is booked that from its start, and what it does not use above it is lent.",
  "--wide is for a test suite that a script or a shell starts: it starts all its workers, and its CPU quota follows the cores it holds. A test run named on the command line does so by itself.",
  "--suite is for a test suite: it starts on 3 cores or more, never under them, in the order suites asked, and on no host under pressure. It implies --wide.",
  "--own-jobs is what atomaut's own suites and break check pass: their --jobs is no caller's, so what they do not use of it is lent.",
  "run gives one core to a command it knows runs one process at a time, when it is given no --jobs, --min-jobs, --single or --elastic.",
].join("\n");

export const REFUSED_EXIT = 1;
const USAGE_EXIT = 2;

/** Say `why` the arguments are wrong on the stderr of `dependencies`, with the usage. */
export function usage(dependencies: CommandDependencies, why: string): number {
  dependencies.err(`budget: ${why}\n${USAGE}`);
  return USAGE_EXIT;
}

/** Say `why` nothing was done on the stderr of `dependencies`. */
export function refused(dependencies: CommandDependencies, why: string): number {
  dependencies.err(`budget: ${why}`);
  return REFUSED_EXIT;
}
