// @ts-check
/** The types of `shell-command.ts` and its test: what the shell says `atomaut` is, the seams that read it, and the row it judges into. */
import type { CopyComparison } from "../tool-copy/index.types.ts";
import type { Env as Environment } from "../paths.types.ts";

/** The row: doctor's `Check`, restated here so this module (which `bin.ts` loads) does not import doctor's whole closure. */
export type CommandCheck = Readonly<{ name: string; ok: boolean; detail: string; fix: string | null; warning?: true }>;

/** Where a definition is: a start-up file and the 1-based line, or (for a file on PATH) the file alone. */
export type Definition = Readonly<{ file: string; line: number | null }>;

/** What the shell runs for `atomaut`. `launcher` is the file on PATH (or the one an alias names); `copyRoot` the root of the tool it ends in, when that could be told. */
export type ShellReading =
  | Readonly<{ kind: "unreadable"; reason: string }>
  | Readonly<{ kind: "absent" }>
  | Readonly<{ kind: "alias" | "function" | "file"; said: string; launcher: string | null; copyRoot: string | null; defined: Definition | null; comparison: CopyComparison | null;
    /** This machine has no installed tool (no `current`), so there is nothing to compare the command with. */
    noInstall: boolean }>;

/** A reading that names a copy of the tool, so it has a `copyRoot` to compare. */
export type CopiedReading = Extract<ShellReading, { copyRoot: string | null }>;

/** A reading that names where its command is defined, so the definition can be commented out. */
export type DefinedReading = Extract<ShellReading, { defined: unknown }>;

/** The seams a reading is made with: what the shell answers, the files and links it reads, the PATH to search, and the installed tool. */
export type ShellDependencies = Readonly<{
  env: Environment;
  home: string;
  /** Runs `<shell> -lic 'type atomaut'`: its text, or null when the shell could not be run or timed out. */
  type: (shell: string) => string | null;
  read: (path: string) => string | null;
  /** A symlink's target, or null when `path` is not one. */
  readlink: (path: string) => string | null;
  which: (name: string) => string | null;
  compare: (copyRoot: string) => CopyComparison;
  /** Whether `<tool>/current` names a tool that can run. */
  hasInstall: () => boolean;
}>;

/** What following a launcher needs: the files and links it reads, and what `~` and `$HOME` in it stand for. */
export type LauncherReads = Pick<ShellDependencies, "read" | "readlink" | "home" | "env">;

/** What `atomaut` is in the shell, as `type atomaut` said it: an alias, a function, or a file. */
export type Said = Readonly<{ kind: "alias"; command: string } | { kind: "function"; body: string; from: string | null } | { kind: "file"; path: string }>;

/** The `src/bin.ts` a command line runs, and the launcher file it was found in, when it was found in one. */
export type BinAndLauncher = { bin: string | null; launcher: string | null };

/** Where to look for the definitions of an alias or function: the start-up file, what kind of definition, the seams, and how deep the reading has gone. */
export type DefinitionSearch = { file: string; kind: "alias" | "function"; deps: ShellDependencies; depth?: number };

/** What the judgement needs besides the reading. `devTool` is host.json's setting; `binDir` is where the shim lives. */
export type ShellContext = Readonly<{ tool: string; binDir: string; devTool: string | null; home: string;
  /** The host file declares a project: `atomaut host:install` owns the launcher in `binDir`, and onboard and `command:check` leave it to it. */
  orgHost: boolean }>;

/** The launcher a failing reading is written over: its folder, the home, the installed tool, and what the copy runs. */
export type LauncherFailureInput = { binDir: string; home: string; current: string; runs: string };

/** The shim a failing reading is replaced with: the reading, the context, the installed tool, and what the copy runs. */
export type ShimFailureInput = { reading: CopiedReading; context: ShellContext; current: string; runs: string };

/** The settings of a test's shell: what `compare` answers for the installed tool, and the environment the shell runs in. */
export type ShellOptions = { compare?: ShellDependencies["compare"]; environment?: Record<string, string | undefined> };

/** Whether a test's confirmation is given: true, false, or null when none is asked for. */
export type Confirm = () => boolean | null;

/** The options of a `command:check` run in a test: whether it fixes the file, and whether it asks first. */
export type CheckOptions = { fix: boolean; ask: boolean };

/** A row of the wordings `type atomaut` may print, and the kind of reading it gives. */
export type WordingCase = { name: string; typed: string; kind: string };

/** A case of an edit the fix refuses or makes, with the words its refusal says. */
export type FixCase = { name: string; rc: string; typed: string; why: RegExp };
