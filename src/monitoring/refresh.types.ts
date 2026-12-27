import type { Place } from "./install.types.ts";

/** What a refresh runs through, for tests to replace: the commands, the messages it says, and the wait before a collector is believed. */
export interface RefreshSeams {
  /** Runs `command` with `arguments_`. It throws, with what the command printed, when the command fails. */
  run(command: string, arguments_: readonly string[]): void;
  say(line: string): void;
  /** Waits long enough for a collector that cannot run to have stopped. */
  settle(): void;
}

/** One configuration file of the collector: its path, what it holds now (null when it is missing) and what this release renders for it. */
export type ConfigFile = Readonly<{ path: string; installed: string | null; rendered: string }>;

/** Where a refresh validates its new files: the installed Vector binary, and the note that a restart is owed. */
export type ValidationTarget = Readonly<{ binary: string; owed: string }>;

/** Asks the installed Vector to validate the new files, and throws for a refused one. */
export type Validation = () => void;

/** What a failed restart is recovered from: the files it replaced, the note that a restart is owed, and whether the collector was running. */
export type RecoverInput = Readonly<{ replaced: readonly ConfigFile[]; owed: string; wasRunning: boolean }>;

/** An error from a command that failed, with what it printed on its output and its error stream. */
export type ProcessFailure = Error & { stdout?: string; stderr?: string };

/** What a test asks a place to be installed with: its unit, whether it has the door for a shipper, and its `vector.yaml`. */
export type InstalledOptions = { unit?: boolean; receive?: boolean };

/** One command a test stand-in ran, with what `vector.yaml` held when it ran. */
export type CommandRecord = { words: string; running: string };

/** Whether a command is refused, given its words and how many times it has run before. */
export type RefusalRule = (words: string, times: number) => boolean;

/** Where the collector is installed, and what a refresh runs through: each defaults to the live installation. */
export type RefreshRulesOptions = Readonly<{ place?: Place; seams?: RefreshSeams }>;

/** What a test finds after a refresh of an old dashboard: what the file holds and what was said. */
export type Refreshed = Readonly<{ dashboard: string; said: string[] }>;
