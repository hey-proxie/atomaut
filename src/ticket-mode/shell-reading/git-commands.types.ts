import type { ScopedMap } from "./scoped-map.ts";
import type { ShellCommand } from "./shell-script.types.ts";

/** One `git`, `gh` or `pr:open` call: its subcommand, the words after it, and the directory changes it runs under, each `cd` before it and then its own `-C`s. A `remote` one runs on another machine. */
export type Call = Readonly<{ program: "git" | "gh" | "pr:open"; subcommand: string; args: readonly string[]; options?: readonly string[]; moves: readonly string[]; remote: boolean; fed?: boolean }>;

/** One `gh pr ready` call: the pull requests its words name, every option it is given, and whether `xargs` or `parallel` may give it more words. */
export type ReadyCall = Readonly<{ operands: readonly string[]; options: readonly string[]; fed: boolean }>;

/**
 * Where a script runs: the directory changes before it, which a `cd` in it adds to, and whether that is another machine. The shells of a line share `moves`, cut back to `base` on leaving one, and
 * `seen`, never cut back, where this shell's start at `seenBase`. A `bracketed` one is closed by a `)`.
 */
export type Scope = { moves: string[]; base: number; seen: string[]; seenBase: number; bracketed: boolean; remote: boolean; contained?: boolean; fed: boolean; mayRead: () => boolean; follower: Follower; functions: ScopedMap<string, readonly string[]>; unsettled: string[] };

/** Where one command runs: whether that is another machine or a container. */
export type CommandPlace = Readonly<{ remote: boolean }>;

/** What is told as the reader goes: each command it comes to, with those before it in its pipe, each text it reads as a script, that it gave up on one, each shell of its own it enters and leaves, each call of a function, and each move of the directory. */
export type Follower = Readonly<{ command: (command: ShellCommand, upstream: () => readonly ShellCommand[], place: CommandPlace) => void; script: (text: string) => void; gaveUp: () => void; enter?: () => void; leave?: () => void; called?: () => void; moved?: (move: string) => void }>;

/** One push a command makes: the directory it runs in, undefined when that cannot be told, and whether the command commits before it. */
export type Push = Readonly<{ directory: string | undefined; afterCommit: boolean }>;

/** What one `git push` sends: from where, and the source of each refspec it names. */
export type Sent = Readonly<{ directory: string | undefined; sources: readonly string[] }>;

/** Where a step of a script stands: the scopes it is in, and the shell further down a pipe that may read what it writes. */
export type Place = Readonly<{ scopes: Scope[]; reader: ShellCommand | undefined; upstream: () => readonly ShellCommand[] }>;

/** A function that answers true as many times as its budget allows, and false from then on. */
export type Budget = () => boolean;
