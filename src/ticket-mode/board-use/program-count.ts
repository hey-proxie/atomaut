// @ts-check
/**
 * The programs the board's process started, by name (HEY-677). Node's `child_process` diagnostics channel tells of each asynchronous start on the thread that listens; the program thread's are counted where they are
 * asked for. Left out: programs the board's other threads start, synchronous spawns, and what a started script starts itself.
 */
import type { ChildProcess } from "node:child_process";
import { subscribe } from "node:diagnostics_channel";
import { basename } from "node:path";

import type { StartedMessage } from "./board-use.types.ts";

/** The most program names kept: the rest are added up under {@link OTHER}. */
export const MAX_PROGRAMS = 30;
export const OTHER = "other";
/** The options of `git` that take the next argument as their value. */
const GIT_VALUE_OPTIONS: ReadonlySet<string> = new Set(["-C", "-c", "--git-dir", "--work-tree", "--namespace"]);

const counts = new Map<string, number>();

/** The starts counted so far, by name. */
export const programStarts = (): Readonly<Record<string, number>> => Object.fromEntries(counts);

/** Count every program started on this thread from here on. The channel's message comes before the child's file is set, so the child is read once the start has run. */
export function countProgramsOfThisThread(): void {
  subscribe("child_process", (message) => {
    const { process: child } = message as StartedMessage;
    queueMicrotask(() => countStarted(child));
  });
}

function countStarted({ spawnfile, spawnargs }: ChildProcess): void {
  if (typeof spawnfile === "string") countProgramStart(spawnfile, spawnargs.slice(1));
}

/**
 * Count one start of `file`.
 * @param file the program
 * @param commandArguments its arguments
 */
export function countProgramStart(file: string, commandArguments: readonly string[]): void {
  const named = programName(file, commandArguments);
  const kept = counts.has(named) || counts.keys().filter((name) => name !== OTHER).toArray().length < MAX_PROGRAMS ? named : OTHER;
  counts.set(kept, (counts.get(kept) ?? 0) + 1);
}

/**
 * The name a start of `file` is counted under: the file's own, and for `git` its subcommand too. PURE.
 * @param file the program
 * @param commandArguments its arguments
 */
export function programName(file: string, commandArguments: readonly string[]): string {
  const name = basename(file);
  if (name !== "git") return name;
  const subcommand = gitSubcommand(commandArguments);
  return subcommand === undefined ? name : `git ${subcommand}`;
}

function gitSubcommand(commandArguments: readonly string[]): string | undefined {
  let index = 0;
  while (commandArguments[index]?.startsWith("-") === true) index += GIT_VALUE_OPTIONS.has(commandArguments[index]) ? 2 : 1;
  return /^[a-z][a-z-]*$/.exec(commandArguments[index] ?? "")?.[0];
}
