// @ts-check
/** The types of `shell-command-fix.ts`: the settings of a fix, what it did, and the start-up file edit it makes. */
import type { ShellReading } from "./shell-command.types.ts";

/** The settings a fix runs with: the home folder, the bin folder and the installed tool, the clock, whether an org host owns the launcher, and the shell's check of an edited file. */
export type FixDependencies = Readonly<{
  home: string;
  binDir: string;
  tool: string;
  now: () => Date;
  /** The host declares a project, so `host:install` owns the launcher in `binDir`. */
  orgHost: boolean;
  /** Whether the shell accepts the edited start-up file as a script. */
  accepts: (file: string) => boolean;
}>;

/** What the fix did: a line for each change, and why it left the rest (null when it left nothing). */
export type FixResult = Readonly<{ done: string[]; refused: string | null }>;

/** A definition found in a start-up file: the file as named and where it really lives, its first line's index, and the `file:line` a person is told. */
export type DefinitionToComment = Readonly<{ file: string; real: string; start: number; kind: "alias" | "function"; where: string }>;

/** A start-up file's edit: the file at `real`, its bytes before and its text after, where the copy of it is kept, and the `file:line` a person is told. */
export type Edit = Readonly<{ real: string; original: Buffer; edited: string; backup: string; where: string }>;

/** The lines of a start-up file, and where the definition starts in them and what it defines. */
export type CommentedLinesInput = Readonly<{ lines: readonly string[]; start: number; kind: "alias" | "function" }>;

/** The lines a definition takes, from its first line to its last, by index. */
export type LineSpan = { end: number };

/** A reading that names where its command is defined, so the definition can be commented out. */
export type DefinedReading = Extract<ShellReading, { defined: unknown }>;
