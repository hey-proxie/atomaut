/**
 * Whether the reader followed everything a Bash command runs, and what the guards hold when it did not (HEY-304): then a command that names a held call in its text is held as well, as every guard did
 * before it read calls. The reader is sure only when each piece of text that could be a script was read as one, or went to a program known to do no more than read or print it.
 *
 * @module
 */
import { followCommands } from "./git-commands.ts";
import type { Follower } from "./git-commands.types.ts";
import { baseName, doesHandOn, doesTakeValue, GIT, OPENERS, programAt, runPositions, SHELL } from "./shell-handoffs.ts";
import type { ShellCommand } from "./shell-script.types.ts";
import type { Held, Judged, Reading, Recorded, Seen } from "./unread-commands.types.ts";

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
/** The option of `time` that names the file it writes, with the name when it is attached. */
const TIME_OUTPUT = /^(?:-[^-fo]*o|--output$)(.*)$/;
const SOURCES = /^(?:source|\.)$/;
const ASSIGNMENT = /^\w+\+?=/;
const PHRASE = /\s/;
const EXPANDED = /[$`]/;
/** A substitution in a word: what it runs is read on its own, so its spaces make no phrase of the word. */
const SUBSTITUTION = /\$\([^)]*\)|`[^`]*`/g;


/** Read `command` once, for every rule asked of it. PURE. */
export function readCommand(command: string): Reading {
  const record: Recorded = { seen: [], scripts: new Set(), givenUp: [] };
  const calls = followCommands(command, recorderInto(record));
  const judged: Judged = { scripts: record.scripts, written: new Set(), assignedPhrases: [], earlierPhrases: [] };
  const commands = record.seen.map(({ command: { words }, remote }) => ({ words, remote }));
  return { calls, commands, sure: record.givenUp.length === 0 && record.seen.every((each) => judgeInOrder(each, judged)) };
}

/** A follower that keeps in `record` what the reader tells it. */
const recorderInto = (record: Recorded): Follower => ({
  command: (command, upstream, { remote }) => { record.seen.push({ command, upstream, remote }); },
  script: (text) => record.scripts.add(text),
  gaveUp: () => { record.givenUp.push("too many handed-on scripts"); },
});

/** Whether `command`, as `reading` has it, runs the `held` call, or may run it: the reader is not sure, and the text names it. PURE. */
export const canRun = (command: string, reading: Reading, held: Held): boolean => reading.calls.some(held.call) || (!reading.sure && held.text.test(command));

/**
 * The path a word holds after its `=`, read as a base name.
 * @param word the word that may assign a path
 */
const pathOfWord = (word: string): string => baseName(word.slice(word.indexOf("=") + 1));

/** {@link judge} the command `seen`, then note in `judged` the phrases it holds, which a command after it may be fed. */
function judgeInOrder(seen: Seen, judged: Judged): boolean {
  const isJudgedSafe = judge(seen, judged);
  judged.earlierPhrases.push(...textsOf(seen.command).filter((text) => isUnreadPhrase(text, judged)));
  return isJudgedSafe;
}

/** Judge the command `seen`: false when not all it runs was read, and else true, adding what it leaves behind to `judged`. */
function judge(seen: Seen, judged: Judged): boolean {
  const { command } = seen;
  const { words } = command;
  if (command.unfollowed.length > 0 || doesRunByName(words) || doesRunWrittenFile(command, judged)) return false;
  judged.assignedPhrases.push(...assignedBy(words).filter((value) => PHRASE.test(value.replaceAll(SUBSTITUTION, ""))));
  if (!isOnlyAssignments(words) && words.length > 0 && !doesTakeOnlyText(seen, judged)) return false;
  for (const file of writtenBy(command)) judged.written.add(file);
  return true;
}

/** Whether the program of `words` is named by a variable or a substitution, or an alias may stand in for one. */
function doesRunByName(words: readonly string[]): boolean {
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
function doesRunWrittenFile(command: ShellCommand, { written }: Judged): boolean {
  if (written.size === 0) return false;
  const { words, reads } = command;
  if (written.has(programOf(words)) || doesShellReadUnread(command)) return true;
  if (isKnown(words)) return false;
  return [...words, ...reads].some((word) => written.has(pathOfWord(word)));
}

/** Whether a shell, `source` or `.` among `words`, or a shell an unknown program is told to start (`find -exec sh`), runs a file, or an input that its `heredocs` and `hereStrings` do not hold. */
function doesShellReadUnread({ words, heredocs, hereStrings }: ShellCommand): boolean {
  const run = runPositions(words).find((at) => SHELL.test(words[at]) || SOURCES.test(words[at]));
  const shell = run ?? (isKnown(words) ? -1 : words.findIndex((word) => SHELL.test(word)));
  if (shell < 0 || doesHandOn(words)) return false;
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
  return [...writes, ...operands, ...outputsOf(words), ...timedOutputs(words)].filter((file) => !file.startsWith("/dev/"));
}

/** The files an option of `words` names as output: `--output=`, and `sort -o`. */
function outputsOf(words: readonly string[]): string[] {
  const sorted = programOf(words) === "sort" ? words.filter((_, at) => words[at - 1] === "-o") : [];
  return [...sorted, ...words.flatMap((word) => /^--output=(.+)/.exec(word)?.[1] ?? [])];
}

/** The files a `time` before the program of `words` writes by its `-o`, whatever that program does. */
function timedOutputs(words: readonly string[]): string[] {
  const options = timeOptions(words);
  return options.flatMap((word, at) => {
    const found = TIME_OUTPUT.exec(word);
    return found === null ? [] : [found[1] || (options[at + 1] ?? "")];
  });
}

/** The options and their values that a `time` before the program of `words` is given, or none where there is no `time`. */
function timeOptions(words: readonly string[]): readonly string[] {
  const end = programAt(words);
  const before = words.slice(0, end < 0 ? words.length : end);
  const time = before.findIndex((word) => baseName(word) === "time");
  if (time === -1) return [];
  const after = before.slice(time + 1);
  const next = after.findIndex((word, at) => !word.startsWith("-") && !doesTakeValue("time", after[at - 1] ?? ""));
  return next === -1 ? after : after.slice(0, next);
}

/** Whether the program of `words` is one known not to run its text. */
function isKnown(words: readonly string[]): boolean {
  const program = programOf(words);
  if (KNOWN_READERS.has(program) || isReadOnlyQuery(program, words)) return true;
  return Object.hasOwn(KNOWN_SUBCOMMANDS, program) && KNOWN_SUBCOMMANDS[program].has(words[subcommandAt(words, programAt(words))] ?? "");
}

/** Whether `program`, given `words`, is `sqlite3` only reading: `-readonly`, and no dot command but those that print the schema, so none that writes a file or runs a program. */
export const isReadOnlyQuery = (program: string, words: readonly string[]): boolean =>
  program === "sqlite3" && words.includes("-readonly") && words.every((word) => !/(?:^|\n)\s*\.(?!tables\b|schema\b)[a-z]/.test(word));

/** Where the first of `words` after the program at `at` stands that is no option or option's value. */
function subcommandAt(words: readonly string[], at: number): number {
  let next = at + 1;
  while (next < words.length && words[next].startsWith("-")) next += VALUE_OPTIONS.has(words[next]) ? 2 : 1;
  return next;
}

/** Whether no phrase that could be a script reaches a program that might run it unread: by `command`, through its pipes from `upstream`, or out of what it substitutes. What is piped to it is gathered only when a command before it held such a phrase, since gathering it for each command of a long pipeline takes time that grows with the square of its length. `judged` has what the commands before it left behind. */
function doesTakeOnlyText({ command, upstream }: Seen, judged: Judged): boolean {
  const { words } = command;
  const isUnread = (text: string): boolean => isUnreadPhrase(text, judged);
  if (isKnown(words)) return !runnableWords(words).some(isUnread);
  if (judged.assignedPhrases.length > 0 && words.some((word) => EXPANDED.test(word))) return false;
  const piped = judged.earlierPhrases.length > 0 ? upstream() : [];
  const fed = [...piped, ...command.substituted.flatMap((script) => script.filter((step) => typeof step !== "string"))];
  return ![...givenWords(words), ...bodiesOf(command), ...fed.flatMap(textsOf)].some(isUnread);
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

/** Every text `command` holds: its words, and the bodies it is given as input. */
const textsOf = (command: ShellCommand): string[] => [...command.words, ...bodiesOf(command)];

/** Whether `text` is a phrase, so that it could be a script, and is not one of the `scripts` that were read. */
const isUnreadPhrase = (text: string, { scripts }: Judged): boolean => PHRASE.test(text) && !scripts.has(text);
