import type { ShellCommand } from "./shell-script.types.ts";

/** Where the run is: its ticket folder, and the directory its command runs in. */
export type RunPlace = Readonly<{ ticketDir?: string; cwd?: string }>;

/** What is asked of one command: the board files' names, whether the reader followed all the command runs, and where the run is. */
export type BoardFileQuestion = Readonly<{ files: readonly string[]; sure: boolean; place: RunPlace }>;

/** The board's names as judged: whether a word is one's path, and whether a text names one. */
export type Names = Readonly<{ isPath: (word: string) => boolean; named: RegExp }>;

/** A command the reader saw, with the commands before it in its pipe. */
export type Seen = Readonly<{ command: ShellCommand; upstream: () => readonly ShellCommand[] }>;

/** What the commands judged so far leave behind: the texts read as scripts, and the variables that hold a board file's path. */
export type Judged = Readonly<{ names: Names; scripts: ReadonlySet<string>; variables: Map<string, string> }>;

/** A command as its program is given it: its words with the variables filled in. */
export type Given = Readonly<{ program: string; words: readonly string[]; seen: Seen }>;

/** What the commands of a text are read as: each one seen, and the texts they hand on as scripts. */
export type CommandsRead = Readonly<{ seen: readonly Seen[]; scripts: ReadonlySet<string> }>;

/** Where the board's names come from: the pattern that names a file, and whether a path is the database. */
export type NamesSource = Readonly<{ named: RegExp; isDatabase: (path: string) => boolean }>;

/** What whether a path is the board's database is asked with: the run's ticket folder, its folders and its command. */
export type DatabaseQuestion = Readonly<{ ticketDir?: string; folders?: readonly string[]; command?: string }>;

/** A variable's name and the value it holds. */
export type NameValue = Readonly<{ name: string; value: string }>;

/** What whether a command reaches the board's folders is asked with: the command's text and the folders it names. */
export type ReachesQuestion = Readonly<{ command: string; folders: readonly string[] }>;
