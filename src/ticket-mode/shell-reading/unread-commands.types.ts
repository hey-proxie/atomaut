import type { ShellCommand } from "./shell-script.types.ts";

/** A command the reader saw, with the commands before it in its pipe, and whether it runs on another machine or in a container. */
export type Seen = Readonly<{ command: ShellCommand; upstream: () => readonly ShellCommand[]; remote: boolean }>;

/** The words of one command the reader saw, and whether it runs on another machine or in a container. */
export type Command = Readonly<{ words: readonly string[]; remote: boolean }>;

/** What the reader came to: the commands, the texts it read as scripts, and why it gave up on each script it did not read. */
export type Recorded = Readonly<{ seen: Seen[]; scripts: Set<string>; givenUp: string[] }>;

/** What the commands judged so far leave behind: the texts read as scripts, the files written, the phrases given to variables, and the phrases they held that were not read. */
export type Judged = { readonly scripts: ReadonlySet<string>; readonly written: Set<string>; readonly assignedPhrases: string[]; readonly earlierPhrases: string[] };

/** What the guards read of one command: the calls it runs, each command it is made of, and whether that is surely all of them. */
export type Reading = Readonly<{ calls: readonly string[]; commands: readonly Command[]; sure: boolean }>;

/** A held call, as it is listed among the calls and as the text of a command names it. */
export type Held = Readonly<{ call: (call: string) => boolean; text: RegExp }>;
