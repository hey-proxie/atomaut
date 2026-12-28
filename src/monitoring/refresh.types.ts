import type { Place } from "./install.types.ts";

/** What a refresh runs through, for tests to replace: the commands, the messages it says, and the wait before a collector is believed. */
export interface RefreshSeams {
  /** Runs `command` with `arguments_`. It throws, with what the command printed, when the command fails. */
  run(command: string, arguments_: readonly string[]): void;
  say(line: string): void;
  /** Waits long enough for a collector that cannot run to have stopped. */
  settle(): void;
  /** The file a hand-set memory limit of the collector is in. Only the live seams set it, so no test reaches the real one. */
  handSetLimit?: string;
}

/** One installed file of the collector: its path, what it holds now (null when it is missing) and what this release renders for it. */
export type ConfigFile = Readonly<{ path: string; installed: string | null; rendered: string }>;

/** Where a refresh validates its new files: the installed Vector binary, the note that a restart is owed, and the unit when it is to be replaced too. */
export type ValidationTarget = Readonly<{ binary: string; owed: string; unit: ConfigFile | null }>;

/** Asks the installed Vector to validate the new files, and throws for a refused one. */
export type Validation = () => void;

/** A memory limit that was set by hand: its file, and what it held. */
export type HandSetLimit = Readonly<{ path: string; text: string }>;

/** What a failed restart is recovered from: the files it replaced, the note that a restart is owed, whether the collector was running, whether systemd was to read the unit again, and the hand-set limit that was removed. */
export type RecoverInput = Readonly<{ replaced: readonly ConfigFile[]; owed: string; wasRunning: boolean; isUnitDue: boolean; removedLimit: HandSetLimit | null }>;

/** What a restart goes by: whether systemd is to read the units again, and whether the collector was running. */
export type Restart = Readonly<{ isUnitDue: boolean; wasRunning: boolean }>;

/** A collector's installed files beside what this release renders: its configurations, and its unit. */
export type ReleaseFiles = Readonly<{ configs: ConfigFile[]; unitFile: ConfigFile }>;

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

/** A collector installed with the unit of the release before: the installed collector, its unit's path, the unit's old and released text, and the file of a limit set by hand. */
export type OldUnitCollector = Readonly<{ place: Place; unit: string; old: string; released: string; current: string; handSetLimit: string }>;

/** What a unit held and whether the limit set by hand was there, at one command. */
export type UnitSeen = [words: string, unit: string, isLimitSet: boolean];

/** Validated configurations that are to take their place: the files beside them, the note that a restart is owed, and the unit when it is to be replaced too. */
export type Validated = Readonly<{ configs: readonly ConfigFile[]; beside: readonly string[]; owed: string; unit: ConfigFile | null }>;
