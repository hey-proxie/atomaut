import type { ShellCommand } from "../shell-reading/shell-script.types.ts";
import type { Follower } from "../shell-reading/git-commands.types.ts";
import type { Filling, Variables } from "./shell-values.types.ts";

/** The host's guarded folders, as the board copies them beside a run's outcome file (HEY-482). */
export type SearchRoots = Readonly<{
  home: string;
  /** A search of one of these, or of a folder above one, is refused. */
  guarded: readonly string[];
  /** The folders whose entries make a sibling set: a partial glob directly in one of them is refused. */
  siblings: readonly string[];
  /** The clones, whose data folders are guarded at their top. */
  clones: readonly string[];
  /** The folder of all worktrees, under which a worktree's data folders are guarded at their top. */
  worktreeRoot?: string;
  /** The folder of all tickets, which the refusal names as where a ticket's record is. */
  ticketsDirectory?: string;
}>;

/** The guarded folders a hook call reads, with what it says when the copy cannot be read. */
export type SearchRootsRead = Readonly<{ roots: SearchRoots; note?: string }>;

/** One call of a tool that may search: its name, its input and the directory it runs in. */
export type SearchCall = Readonly<{ tool: string; input: Record<string, unknown>; cwd?: string }>;

/** What a call is judged against: the guarded folders, and how the disk resolves a path. */
export type SearchHost = Readonly<{ roots: SearchRoots; real?: (path: string) => string }>;

/** A search the rule refuses: the program and the folder it would read. */
export type WideSearch = Readonly<{ program: string; folder: string }>;

/** What the rule found in one call: the first wide search, and how many roots it could not read from the text. */
export type SearchJudgment = Readonly<{ found?: WideSearch; unread: number }>;

/** A search as a command's words name it: its roots as written, and whether a small depth bounds it. `fed` says another program may give it more words. */
export type Search = Readonly<{ program: string; roots: readonly string[]; shallow: boolean; fed: boolean }>;

/** The words of a program's arguments, split: each option's values under its name without dashes, and the operands. */
export type Parsed = Readonly<{ options: ReadonlyMap<string, readonly string[]>; operands: readonly string[] }>;

/** The options of a program that take a value: the letters and the long names. */
export type ValueOptions = Readonly<{ short: string; long: readonly string[] }>;

/** What a command's arguments say it searches, or undefined when they make no recursive search. */
export type SearchReader = (arguments_: readonly string[], isGiven: IsGiven) => Omit<Search, "program" | "fed"> | undefined;

/** An option's name and value, as they are added while the arguments are read. */
export type Adding = Readonly<{ takes: ValueOptions; add: (name: string, value: string) => void }>;

/** What reads each command the shell reader comes to. */
export type CommandReader = Follower["command"];

/** What one command line is judged with, and what was found in each search of it so far. */
export type Judging = Readonly<{ host: SearchHost; cwd: readonly string[] | undefined; variables: Variables; judged: SearchJudgment[]; lost: ShellCommand[] }>;

/** Whether a command is given something to read: a pipe, a redirect or a heredoc. */
export type IsGiven = () => boolean;

/** What is piped to a command, as the shell reader gives it. */
export type Upstream = Parameters<CommandReader>[1];

/** How one command's search is judged: what its words are filled in from, and against which host. */
export type Judged = Readonly<{ filling: Filling; host: SearchHost }>;
