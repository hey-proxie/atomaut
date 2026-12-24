/**
 * Whether the reader followed everything a Bash command runs, and what the guards hold when it did not (HEY-304): then a command that names a held call in its text is held as well, as every guard did
 * before it read calls. The reader is sure only when each piece of text that could be a script was read as one, or went to a program known to do no more than read or print it.
 *
 * @module
 */
import { followCommands, type Follower } from "./git-commands.ts";
import { baseName, GIT, handedScripts, OPENERS, programAt, runPositions, SHELL } from "./shell-handoffs.ts";
import type { ShellCommand } from "./shell-syntax.ts";

/** The programs that do not run the text they are given in ordinary use. A program is added only when that holds of it. */
export const KNOWN_READERS: ReadonlySet<string> = new Set([
  "grep", "egrep", "fgrep", "rg", "sed", "cat", "echo", "printf", "head", "tail", "less", "wc", "sort", "uniq", "cut", "tr", "diff", "jq", "tee", "ls", "test", "[", "[[", "cd", "pushd", "true", "false",
]);
/** The same for the subcommands of `git` and `gh`: others, as `git config` and `gh alias`, can store a call and run it later. */
const KNOWN_SUBCOMMANDS: Readonly<Record<string, ReadonlySet<string>>> = {
  git: new Set(["grep", "log", "show", "diff", "blame", "shortlog", "status", "commit", "tag", "notes", "merge", "revert", "cherry-pick", "stash"]),
  gh: new Set(["pr", "issue", "api", "release", "run", "search"]),
};
/** The options before a subcommand whose value is the next word. */
const VALUE_OPTIONS: ReadonlySet<string> = new Set(["-C", "-c", "-R", "--repo", "--git-dir", "--work-tree", "--namespace", "--exec-path", "--config-env"]);
/** The option of `git grep` that runs what it is given. */
const OPENS_IN_PAGER = /^(?:-\w*O|--open-files-in-pager)/;
/** The programs that write a file their words name. */
const FILE_WRITERS: ReadonlySet<string> = new Set(["tee", "cp", "mv", "install", "dd", "ln"]);
const SOURCES = /^(?:source|\.)$/;
const ASSIGNMENT = /^\w+\+?=/;
const PHRASE = /\s/;
const EXPANDED = /[$`]/;
/** A substitution in a word: what it runs is read on its own, so its spaces make no phrase of the word. */
const SUBSTITUTION = /\$\([^)]*\)|`[^`]*`/g;

type Seen = Readonly<{ command: ShellCommand; upstream: () => readonly ShellCommand[] }>;

/** What the reader came to: the commands, the texts it read as scripts, and why it gave up on each script it did not read. */
type Recorded = Readonly<{ seen: Seen[]; scripts: Set<string>; givenUp: string[] }>;

/** What the commands judged so far leave behind: the texts read as scripts, the files written, and whether a variable was given a phrase. */
type Judged = { readonly scripts: ReadonlySet<string>; readonly written: Set<string>; readonly assignedPhrases: string[] };

/** What the guards read of one command: the calls it runs, and whether that is surely all of them. */
export type Reading = Readonly<{ calls: readonly string[]; sure: boolean }>;

/** A held call, as it is listed among the calls and as the text of a command names it. */
export type Held = Readonly<{ call: (call: string) => boolean; text: RegExp }>;

/** Read `command` once, for every rule asked of it. PURE. */
export function readCommand(command: string): Reading {
  const record: Recorded = { seen: [], scripts: new Set(), givenUp: [] };
  const calls = followCommands(command, recorderInto(record));
  const judged: Judged = { scripts: record.scripts, written: new Set(), assignedPhrases: [] };
  return { calls, sure: record.givenUp.length === 0 && record.seen.every((each) => judge(each, judged)) };
}

/** A follower that keeps in `record` what the reader tells it. */
const recorderInto = (record: Recorded): Follower => ({
  command: (command, upstream) => record.seen.push({ command, upstream }),
  script: (text) => record.scripts.add(text),
  gaveUp: () => record.givenUp.push("too many handed-on scripts"),
});

/** Whether `command`, as `reading` has it, runs the `held` call, or may run it: the reader is not sure, and the text names it. PURE. */
export const mayRun = (command: string, reading: Reading, held: Held): boolean => reading.calls.some(held.call) || (!reading.sure && held.text.test(command));

/** Judge the command `seen`: false when not all it runs was read, and else true, adding what it leaves behind to `judged`. */
function judge(seen: Seen, judged: Judged): boolean {
  const { command } = seen;
  const { words } = command;
  if (command.unfollowed.length > 0 || runsByName(words) || runsWrittenFile(command, judged)) return false;
  judged.assignedPhrases.push(...assignedBy(words).filter((value) => PHRASE.test(value.replace(SUBSTITUTION, ""))));
  if (!isOnlyAssignments(words) && words.length > 0 && !takesOnlyText(seen, judged)) return false;
  writtenBy(command).forEach((file) => judged.written.add(file));
  return true;
}

/** Whether the program of `words` is named by a variable or a substitution, or an alias may stand in for one. */
function runsByName(words: readonly string[]): boolean {
  const leading = runPositions(words).map((at) => words[at]).filter((word) => !ASSIGNMENT.test(word) && !word.startsWith("-"));
  return leading.some((word) => EXPANDED.test(word) || word === "alias");
}

/** Whether `words` run no program: assignments, after any `{` or `then`. */
const isOnlyAssignments = (words: readonly string[]): boolean => words.some((word) => ASSIGNMENT.test(word)) && words.every((word) => ASSIGNMENT.test(word) || OPENERS.has(word));

/** What `words` put in variables: assignments that run no program, or what `printf -v` prints. */
function assignedBy(words: readonly string[]): readonly string[] {
  if (isOnlyAssignments(words)) return words;
  return programOf(words) === "printf" && words.includes("-v") ? words : [];
}

const programOf = (words: readonly string[]): string => baseName(words[programAt(words)] ?? "");

/** Whether `command` runs a file among those this same Bash command `written`, or one a shell reads that the reader did not. */
function runsWrittenFile(command: ShellCommand, { written }: Judged): boolean {
  if (written.size === 0) return false;
  const { words, reads } = command;
  if (written.has(programOf(words)) || shellReadsUnread(command)) return true;
  if (isKnown(words)) return false;
  return [...words, ...reads].some((word) => written.has(baseName(word.slice(word.indexOf("=") + 1))));
}

/** Whether a shell, `source` or `.` among `words`, or a shell an unknown program is told to start (`find -exec sh`), runs a file, or an input that its `heredocs` and `hereStrings` do not hold. */
function shellReadsUnread({ words, heredocs, hereStrings }: ShellCommand): boolean {
  const run = runPositions(words).find((at) => SHELL.test(words[at]) || SOURCES.test(words[at]));
  const shell = run ?? (isKnown(words) ? -1 : words.findIndex((word) => SHELL.test(word)));
  if (shell < 0 || handedScripts(words).length > 0) return false;
  const namesFile = words.slice(shell + 1).some((word) => !word.startsWith("-"));
  return namesFile || heredocs.length + hereStrings.length === 0;
}

/** The base names of the files `command` writes. */
export function writtenBy(command: ShellCommand): string[] {
  return writtenPaths(command).map(baseName);
}

/** The files a command writes, as it spells them: its `writes`, and those its `words` have a program write. */
export function writtenPaths({ words, writes }: ShellCommand): string[] {
  const after = words.slice(programAt(words) + 1);
  const operands = FILE_WRITERS.has(programOf(words)) ? after.filter((word) => !word.startsWith("-")).map((word) => word.replace(/^of=/, "")) : [];
  return [...writes, ...operands, ...outputsOf(words)].filter((file) => !file.startsWith("/dev/"));
}

/** The files an option of `words` names as output: `--output=`, and `sort -o`. */
function outputsOf(words: readonly string[]): string[] {
  const sorted = programOf(words) === "sort" ? words.filter((_, at) => words[at - 1] === "-o") : [];
  return [...sorted, ...words.flatMap((word) => /^--output=(.+)/.exec(word)?.[1] ?? [])];
}

/** Whether the program of `words` is one known not to run its text. */
function isKnown(words: readonly string[]): boolean {
  const program = programOf(words);
  if (KNOWN_READERS.has(program) || isReadOnlyQuery(program, words)) return true;
  return Object.hasOwn(KNOWN_SUBCOMMANDS, program) && KNOWN_SUBCOMMANDS[program].has(words[subcommandAt(words, programAt(words))] ?? "");
}

/** Whether `program`, given `words`, is `sqlite3` only reading: `-readonly`, and no dot command but those that print the schema, so none that writes a file or runs a program. */
export const isReadOnlyQuery = (program: string, words: readonly string[]): boolean =>
  program === "sqlite3" && words.includes("-readonly") && !words.some((word) => /(?:^|\n)\s*\.(?!tables\b|schema\b)[a-z]/.test(word));

/** Where the first of `words` after the program at `at` stands that is no option or option's value. */
function subcommandAt(words: readonly string[], at: number): number {
  let next = at + 1;
  while (next < words.length && words[next].startsWith("-")) next += VALUE_OPTIONS.has(words[next]) ? 2 : 1;
  return next;
}

/** Whether no phrase that could be a script reaches a program that might run it unread: by `command`, through its pipes from `upstream`, or out of what it substitutes. The `scripts` were read, and `assignedPhrases` are in variables. */
function takesOnlyText({ command, upstream }: Seen, { scripts, assignedPhrases }: Judged): boolean {
  const { words } = command;
  const isUnread = (text: string): boolean => PHRASE.test(text) && !scripts.has(text);
  if (isKnown(words)) return !runnableWords(words).some(isUnread);
  if (assignedPhrases.length > 0 && words.some((word) => EXPANDED.test(word))) return false;
  const fed = [...upstream(), ...command.substituted.flatMap((script) => script.filter((step) => typeof step !== "string"))];
  return ![...givenWords(words), ...bodiesOf(command), ...fed.flatMap((before) => [...before.words, ...bodiesOf(before)])].some(isUnread);
}

/** Those of the `words` of a known program that it may still run: a `git -c` value, `git grep`'s pager, and what is set in front of `git` or `gh`, which run pagers and editors. */
function runnableWords(words: readonly string[]): string[] {
  const at = programAt(words);
  if (!GIT.test(words[at]) && programOf(words) !== "gh") return [];
  const verb = subcommandAt(words, at);
  const settings = words.slice(at + 1, verb).filter((_, index, before) => before[index - 1] === "-c");
  const pager = words[verb] === "grep" ? words.slice(verb + 1).filter((word) => OPENS_IN_PAGER.test(word)) : [];
  return [...words.slice(0, at).filter((word) => ASSIGNMENT.test(word)), ...settings, ...pager];
}

/** Those of the `words` of an unknown program that may be run: all of them, but for `pr:open`, which `node` runs, those before it. */
function givenWords(words: readonly string[]): readonly string[] {
  const opens = words.findIndex((word) => baseName(word) === "pr:open");
  return opens === -1 ? words : words.slice(0, opens);
}

const bodiesOf = ({ hereStrings, heredocs }: ShellCommand): string[] => [...hereStrings, ...heredocs.map(({ body }) => body)];
