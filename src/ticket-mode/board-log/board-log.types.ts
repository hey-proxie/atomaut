// @ts-check
/** The types of the board's log reader: its lines, what a read asks and answers, and what it reads through. */
import type { Env as Environment } from "../../install/paths.types.ts";
import type { LogKind } from "./board-log-kinds.ts";
import type { LogUnit } from "./board-log-kinds.types.ts";

/** One line of the board's log: when (null when its log does not say), whose, its kinds, and its text with the unit's own prefix and time taken off. */
export type BoardLogLine = Readonly<{ at: number | null; unit: LogUnit; kinds: readonly LogKind[]; text: string }>;

/** What a read asks: the lines after `sinceMs`, of `kind` when one is named. */
export type BoardLogAsk = Readonly<{ sinceMs: number; kind?: LogKind }>;

/** Where a read stopped short of `since`: the most lines it reads, and the time of the oldest line it read (null when that line has none). */
export type LogCut = Readonly<{ limit: number; reachesBackTo: number | null }>;

/** What a read answers: the lines, newest last; how many of them have no time; what was read (the command or the files); and where the read stopped short, or null when it reached `since`. */
export type BoardLogRead = Readonly<{ lines: readonly BoardLogLine[]; unknownTimes: number; source: string; cut: LogCut | null }>;

/** What the reader runs and reads through: the platform, `journalctl` with the arguments given (answering its stdout, throwing its first stderr line), a file's text (null when there is none), and where the agent-org home is. */
export type LogDependencies = Readonly<{
  platform: NodeJS.Platform;
  journal: (commandArguments: readonly string[]) => Promise<string>;
  read: (path: string) => string | null;
  home: string;
  env: Environment;
}>;

/** The lines of a launchd log file's last lines, and whether the file held more than those. */
export type FileLines = Readonly<{ lines: BoardLogLine[]; more: boolean }>;

/** One case of the kinds a line's text is read as: its name, its unit, its text and the kinds it must have. */
export type KindCase = { name: string; unit: LogUnit; text: string; kinds: LogKind[] };

/** What a recorded reader answers `journalctl` with, and the recorded files it reads. */
export type RecordedOptions = Readonly<{ journal?: string | Error; files?: Readonly<Record<string, string>> }>;
