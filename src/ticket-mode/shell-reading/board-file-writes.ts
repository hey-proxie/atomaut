/**
 * Whether a Bash command may write one of the board's files (HEY-332). A command may read or name them; what is refused is a write, as far as the command's text can show one:
 *
 * 1. a redirection or a known writer whose output is the file;
 * 2. a program not known to only read that is given the file as a path;
 * 3. either of those through a variable that holds the path;
 * 4. code no reader here reads (`python3 -c`, a heredoc for `node`, a command the reader is not sure of) that names the file, in a command that reaches the board's own folders, by naming them or by a `cd` into or above them. A board file lifts a refusal only at its real place, so the same
 *    text in a worktree writes nothing that matters.
 *
 * The board's database, which holds the queue, is judged the same way but by its path alone (HEY-310): `board.db` is a name a repository may use, so only the one in the run's `<stateDir>/tickets` is refused.
 *
 * A path built from pieces passes: the guard stops a run's mistakes and shortcuts, not a determined evasion.
 *
 * @module
 */
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, resolve, sep } from "node:path";
import { escapeRegExp } from "../../lib/escape-regexp.ts";
import { followCommands } from "./git-commands.ts";
import { DATABASE_FILE } from "../queue-store/outside-file.ts";
import { baseName, handedScripts, programAt } from "./shell-handoffs.ts";
import type { ShellCommand } from "./shell-syntax.ts";
import { isReadOnlyQuery, KNOWN_READERS, writtenPaths } from "./unread-commands.ts";

/** Where the run is: its ticket folder, and the directory its command runs in. */
export type RunPlace = Readonly<{ ticketDir?: string; cwd?: string }>;

/** What is asked of one command: the board files' names, whether the reader followed all the command runs, and where the run is. */
export type BoardFileQuestion = Readonly<{ files: readonly string[]; sure: boolean; place: RunPlace }>;

/** The programs that only read, beside {@link KNOWN_READERS}. `git` and `gh` count as readers here: what they write by an option is an output. */
const MORE_READERS: ReadonlySet<string> = new Set(["stat", "file", "git", "gh"]);
/** The actions under which `find` does more than read. */
const FIND_ACTS = /^-(?:delete|exec|execdir|ok|okdir|fprint|fprintf|fprint0|fls)$/;
/** The builtins that only give a variable its value. */
const ASSIGNERS: ReadonlySet<string> = new Set(["export", "declare", "local", "readonly", "typeset", "for"]);
const ASSIGNMENT = /^(\w+)\+?=([\s\S]*)$/;
/** `$F`, `${F}`, and `${F:?}` or `${F:-x}`, which give the value of a variable that has one. */
const VARIABLE = /\$\{(\w+)(?::?[-?=][^}]*)?\}|\$(\w+)/g;
/** A substitution whose output is the paths its words name. */
const GIVES_PATHS = /^(?:\$\(|`)\s*(?:find|ls|realpath|readlink|echo|printf)\b/;
/** A substitution with none inside it. */
const INNERMOST_SUBSTITUTION = /\$\([^()]*\)|`[^`]*`/g;
/** The programs whose `-o` names the file they write. */
const SHORT_OUTPUT: Readonly<Record<string, RegExp>> = { sort: /^-[a-zA-Z]*?o(.*)$/, less: /^-[oO](.*)$/ };
const DIRECTORY_CHANGERS: ReadonlySet<string> = new Set(["cd", "pushd"]);
const IN_PLACE = /^(?:-[a-zA-Z]*i|--in-place)/;
/** A word that is one path, not text that holds one: no space, quote or parenthesis, or a whole absolute path with spaces. */
const PLAIN_PATH = /^(?:[^\s"'();]*|[~/$][^"'();\n]*)$/;
const GLOB = /[*?[{]/;
/** The database and the files SQLite keeps beside it. */
const DATABASE_NAMES: ReadonlySet<string> = new Set(["", "-wal", "-shm", "-journal"].map((suffix) => `${DATABASE_FILE}${suffix}`));
/** A path's opening `~` or `$HOME`. */
const HOME_PREFIX = /^(?:~|\$HOME|\$\{HOME\})(?=$|\/)/;

/** The board's names as judged: whether a word is one's path, and whether a text names one. */
type Names = Readonly<{ isPath: (word: string) => boolean; named: RegExp }>;

type Seen = Readonly<{ command: ShellCommand; upstream: () => readonly ShellCommand[] }>;

/** What the commands judged so far leave behind: the texts read as scripts, and the variables that hold a board file's path. */
type Judged = Readonly<{ names: Names; scripts: ReadonlySet<string>; variables: Map<string, string> }>;

/** A command as its program is given it: its words with the variables filled in. */
type Given = Readonly<{ program: string; words: readonly string[]; seen: Seen }>;

/** A text that names one of `files`, whatever it does with it. PURE. */
export const namesPattern = (files: readonly string[]): RegExp => new RegExp(`\\b(?:${files.map(escapeRegExp).join("|")})\\b`);

/** Whether `command` may write one of `files`; `sure` says the reader followed all it runs, and `place` is where the run is. PURE. */
export function mayWriteBoardFile(command: string, { files, sure, place }: BoardFileQuestion): boolean {
  const named = namesPattern([...files, DATABASE_FILE]);
  if (!named.test(command)) return false;
  const { seen, scripts } = commandsOf(command);
  const folders = foldersEntered(seen, place.cwd);
  const isDatabase = (path: string): boolean => isBoardDatabase(path, { ticketDir: place.ticketDir, folders, command });
  const names = namesOf(files, { named, isDatabase });
  const judged: Judged = { names, scripts, variables: new Map() };
  const given = seen.map((each) => noteAndFill(each, judged));
  if (given.some((each) => writesByPath(each, judged))) return true;
  return (!sure || isGivenCode(given, judged)) && reachesBoardFolders({ command, folders }, names, place.ticketDir);
}

/** The commands `command` runs, in reading order, and the texts the reader read as scripts. */
function commandsOf(command: string): Readonly<{ seen: readonly Seen[]; scripts: ReadonlySet<string> }> {
  const seen: Seen[] = [];
  const scripts = new Set<string>();
  followCommands(command, { command: (each, upstream) => seen.push({ command: each, upstream }), script: (text) => scripts.add(text), gaveUp: () => {} });
  return { seen, scripts };
}

function namesOf(files: readonly string[], { named, isDatabase }: Readonly<{ named: RegExp; isDatabase: (path: string) => boolean }>): Names {
  const isPath = (word: string): boolean => {
    const path = word.replace(/^[\w-]*=/, "").replace(/\/+$/, "");
    if (!PLAIN_PATH.test(withoutSubstitutions(path))) return false;
    if (isDatabase(path)) return true;
    return files.includes(baseName(path)) || (GLOB.test(path) && files.some((file) => namesPattern([file]).test(baseName(path))));
  };
  return { isPath, named };
}

/**
 * Whether `path`, used from one of `folders`, is the database of the board that the run of `ticketDir` belongs to, or a file beside it. A folder written with a variable or a substitution cannot be
 * told, so it counts when the `command` it is in reaches the board's folders.
 */
export function isBoardDatabase(path: string, { ticketDir, folders = [], command = "" }: Readonly<{ ticketDir?: string; folders?: readonly string[]; command?: string }>): boolean {
  const name = baseName(path);
  const isDatabaseName = DATABASE_NAMES.has(name) || (GLOB.test(name) && name.startsWith(DATABASE_FILE));
  if (ticketDir === undefined || !isDatabaseName) return false;
  const state = stateFolderOf(ticketDir);
  const folder = dirname(path.replace(HOME_PREFIX, homedir()));
  if (/[$`]/.test(folder)) return namesStatePath(command, state) || folders.some((from) => leadsToBoard(from, state));
  return (isAbsolute(folder) ? [sep] : folders).some((from) => resolve(from, folder) === join(state, "tickets"));
}

/** `text` with every substitution gone, those inside another first. */
function withoutSubstitutions(text: string): string {
  const inner = text.replace(INNERMOST_SUBSTITUTION, "");
  return inner === text ? text : withoutSubstitutions(inner);
}

/** Note in `variables` those `seen` sets to one of the board's `names`, and give what its program is given, the variables filled in. */
function noteAndFill(seen: Seen, { names, variables }: Judged): Given {
  const { words } = seen.command;
  const at = programAt(words);
  const filled = words.map((word) => fill(word, variables));
  const program = at < 0 ? "" : baseName(words[at]);
  const assigned = program === "read" ? readFrom(seen, filled) : assignmentsIn(filled, at);
  assigned.forEach(([name, value]) => holdPath({ name, value }, { names, variables }));
  return { program, words: filled, seen };
}

/** Note in `variables` that `name` holds a board file's path, when its `value` is one of the `names` or a substitution that gives one. */
function holdPath({ name, value }: Readonly<{ name: string; value: string }>, { names, variables }: Pick<Judged, "names" | "variables">): void {
  if (names.isPath(value)) variables.set(name, value);
  else if (GIVES_PATHS.test(value)) names.named.exec(value)?.forEach((file) => variables.set(name, file));
}

/** Each variable a `read` of `words` sets, to each word `seen` is fed by a pipe or a here-string. */
function readFrom(seen: Seen, words: readonly string[]): (readonly [string, string])[] {
  const variables = words.slice(words.findIndex((word) => baseName(word) === "read") + 1).filter((word) => /^\w+$/.test(word));
  const fed = [...seen.command.hereStrings, ...seen.upstream().flatMap((before) => before.words)];
  return variables.flatMap((name) => fed.map((value) => [name, value] as const));
}

const fill = (word: string, variables: ReadonlyMap<string, string>): string => word.replace(VARIABLE, (written, braced: string, bare: string) => variables.get(braced ?? bare) ?? written);

/** Each variable `words` set and to what, the program standing at `at`: assignments, `export` and its kind, `for` and `printf -v`. */
function assignmentsIn(words: readonly string[], at: number): (readonly [string, string])[] {
  const program = at < 0 ? "" : words[at];
  if (program === "for") return words.slice(at + 3).map((value) => [words[at + 1], value] as const);
  if (program === "printf" && words[at + 1] === "-v") return [[words[at + 2] ?? "", words[words.length - 1]]];
  const assigning = at < 0 || ASSIGNERS.has(program) ? words : words.slice(0, at);
  return assigning.flatMap((word) => {
    const found = ASSIGNMENT.exec(word);
    return found === null ? [] : [[found[1], found[2]] as const];
  });
}

/** Whether `program`, given `words`, may do more than read. */
const mayAct = ({ program, words }: Given): boolean => program !== "" && !ASSIGNERS.has(program) && !onlyReads(program, words);

const onlyReads = (program: string, words: readonly string[]): boolean =>
  program === "find" ? !words.some((word) => FIND_ACTS.test(word)) : KNOWN_READERS.has(program) || MORE_READERS.has(program) || isReadOnlyQuery(program, words);

/** Rules 1 to 3: `given` writes one of the board's `names` it has as a path, or as what `variables` hold. */
function writesByPath(given: Given, { names, variables }: Judged): boolean {
  const { command } = given.seen;
  const writes = command.writes.map((target) => fill(target, variables));
  if (writes.some(names.isPath)) return true;
  if (writtenPaths({ ...command, words: [...given.words], writes: [] }).some(names.isPath)) return true;
  return writesByProgram(given, names);
}

function writesByProgram(given: Given, names: Names): boolean {
  const { program, words } = given;
  if ([...lockFile(words), ...optionOutputs(program, words)].some(names.isPath)) return true;
  if (program === "sed") return sedWrites(words, names);
  if (program === "uniq") return uniqOutput(words).some(names.isPath);
  return mayAct(given) && pathsGiven(given).some(names.isPath);
}

/** The file `flock` creates to lock on: its first operand in `words`, which the reader takes for an argument of a wrapper. */
function lockFile(words: readonly string[]): readonly string[] {
  const at = words.findIndex((word) => baseName(word) === "flock");
  return at === -1 ? [] : words.slice(at + 1).filter((word) => !word.startsWith("-")).slice(0, 1);
}

/** The files an option of `words` gives `program` to write, where it is not joined by `=`. */
function optionOutputs(program: string, words: readonly string[]): readonly string[] {
  const long = words.filter((_, at) => words[at - 1] === "--output");
  if (!Object.hasOwn(SHORT_OUTPUT, program)) return long;
  const short = words.flatMap((word, at) => {
    const found = SHORT_OUTPUT[program].exec(word);
    return found === null ? [] : [found[1] || (words[at + 1] ?? "")];
  });
  return [...long, ...short];
}

/** `sed` writes the files its `words` edit in place, told by `isPath`, and the one a `w` of its script has `named`. */
function sedWrites(words: readonly string[], { isPath, named }: Names): boolean {
  if (words.some((word) => IN_PLACE.test(word)) && words.some(isPath)) return true;
  const written = new RegExp(`(?:^|[\\s;{}/\\d$gp])[wW]\\s+[^;\\n]*${named.source}`);
  return words.some((word) => written.test(word));
}

/** The second file `uniq` is given in `words` is its output. */
const uniqOutput = (words: readonly string[]): readonly string[] => words.slice(programAt(words) + 1).filter((word) => !word.startsWith("-")).slice(1);

/** The `words` a program is given as its own, not as a script it hands on; through `xargs`, what `seen` has piped to it too. */
function pathsGiven({ words, seen }: Given): readonly string[] {
  const handed = handedScripts(words).map(({ text }) => text);
  const own = words.filter((word) => !handed.some((text) => text.includes(word)));
  return words.some((word) => baseName(word) === "xargs") ? [...own, ...seen.upstream().flatMap((before) => before.words)] : own;
}

/** Whether a program of `given` that may run it is given text that has one of the board's `names`, is no plain path and is not among the `scripts` read. What is piped to a command is walked only when some command holds such text: the walk grows with the square of a pipeline's length. */
function isGivenCode(given: readonly Given[], { names, scripts }: Judged): boolean {
  const isCode = (text: string): boolean => names.named.test(text) && !names.isPath(text) && !scripts.has(text);
  const textsOf = ({ words, hereStrings, heredocs }: ShellCommand): string[] => [...words, ...hereStrings, ...heredocs.map(({ body }) => body)];
  const coded = new Set(given.map(({ seen }) => seen.command).filter((command) => textsOf(command).some(isCode)));
  return coded.size > 0 && given.some((each) => mayAct(each) && (coded.has(each.seen.command) || each.seen.upstream().some((before) => coded.has(before))));
}

/** The folders the command runs in: `cwd`, and each that a `cd` or `pushd` among `seen` moves to from the one before it. */
function foldersEntered(seen: readonly Seen[], cwd: string | undefined): readonly string[] {
  const entered = cwd === undefined ? [] : [cwd];
  for (const { command } of seen) entered.push(...folderAfter(command.words, entered[entered.length - 1]));
  return entered;
}

/** The folder `words` move to from `from`, as a list of one; none when they are no `cd`, or go to a relative folder from an unknown one. */
function folderAfter(words: readonly string[], from: string | undefined): readonly string[] {
  const at = programAt(words);
  if (!DIRECTORY_CHANGERS.has(words[at] ?? "")) return [];
  const target = words.slice(at + 1).find((word) => !word.startsWith("-")) ?? "~";
  const path = target.replace(HOME_PREFIX, homedir());
  if (isAbsolute(path)) return [resolve(path)];
  return from === undefined ? [] : [resolve(from, path)];
}

/** Whether unread code in `command`, which has a board file `named`, can reach it at its real place from one of the `folders` it runs in, by the run of `ticketDir`. With no ticket folder to tell by, it may. */
function reachesBoardFolders({ command, folders }: Readonly<{ command: string; folders: readonly string[] }>, { named }: Names, ticketDir: string | undefined): boolean {
  if (ticketDir === undefined) return true;
  const state = stateFolderOf(ticketDir);
  const goesUp = new RegExp(`\\.\\./[^\\s'"]*${named.source}`);
  const inTicket = new RegExp(`(?<![\\w.-])${escapeRegExp(basename(ticketDir))}/${named.source}`);
  return namesStatePath(command, state) || goesUp.test(command) || inTicket.test(command) || folders.some((folder) => leadsToBoard(folder, state));
}

/** The folder whose `tickets` the ticket folder stands in, or `ticketDir` itself when it stands in none. */
function stateFolderOf(ticketDir: string): string {
  const full = resolve(ticketDir);
  const parts = full.split(sep);
  const at = parts.lastIndexOf("tickets");
  return at === -1 ? full : parts.slice(0, at).join(sep);
}

/** Whether `command` names the `state` folder or a path in it, but not one in the runs' worktrees. A folder under the home is told by its path from there, however the home is written. */
function namesStatePath(command: string, state: string): boolean {
  const home = homedir();
  const told = state.startsWith(`${home}${sep}`) ? state.slice(home.length + 1) : state;
  return new RegExp(`${escapeRegExp(told)}(?![\\w.-])(?!/tickets/worktrees(?![\\w.-]))`).test(command);
}

/** Whether a relative path from `folder` may be a board file's: it is in the `state` folder, outside the worktrees, or above it. */
function leadsToBoard(folder: string, state: string): boolean {
  const full = resolve(folder);
  const isWithin = (path: string, parent: string): boolean => `${path}${sep}`.startsWith(parent.endsWith(sep) ? parent : `${parent}${sep}`);
  return isWithin(state, full) || (isWithin(full, state) && !isWithin(full, resolve(state, "tickets", "worktrees")));
}
