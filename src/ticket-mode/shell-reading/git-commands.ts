/**
 * What the calls in a Bash command do and where they run, as the ticket-mode hook's gates read them (A11-86, HEY-137, HEY-299).
 *
 * Every gate reads what the shell would run, so none holds a command that only mentions a call, such as a search for one or a message about one. {@link commandsRun} serves the pull request gates and
 * the planning refusals, {@link gitSubcommands} the commit reading and {@link pushesOf} the `check:changed` gate; they share one reader, so a quoted `git` word or a heredoc handed to a shell is found
 * by all. A script is read where a shell or a program that runs what it is given would get it. Code in another language (`node -e`, `python -c`) is not read:
 * `unread-commands.ts` says when a command holds such text.
 *
 * @module
 */
import { homedir } from "node:os";
import { isAbsolute, resolve } from "node:path";
import { fedScripts, GIT, gitScripts, handedScripts, OPENERS, pipedReaderAt, type Given } from "./shell-handoffs.ts";
import { parseShell, type ShellCommand, type ShellScript } from "./shell-syntax.ts";

/** The git subcommands that make a commit, or bring one in: a push after one of them would send what no review and no check has seen. */
export const COMMIT_SUBCOMMANDS: ReadonlySet<string> = new Set(["commit", "merge", "rebase", "cherry-pick", "am", "revert", "pull"]);

/** The options git takes before its subcommand whose value is the next word. */
const GIT_VALUE_OPTIONS: ReadonlySet<string> = new Set(["-C", "-c", "--git-dir", "--work-tree", "--namespace", "--exec-path", "--config-env"]);
/** The options of `git push` under which it sends no commit. */
const SENDS_NOTHING: ReadonlySet<string> = new Set(["--delete", "-d", "--dry-run", "-n"]);

const GH = /^(?:\S*\/)?gh$/;
const PR_OPEN = /^(?:\S*\/)?pr:open$/;

/** One `git`, `gh` or `pr:open` call: its subcommand, the words after it, and the directory changes it runs under, each `cd` before it and then its own `-C`s. A `remote` one runs on another machine. */
type Call = Readonly<{ program: "git" | "gh" | "pr:open"; subcommand: string; args: readonly string[]; options?: readonly string[]; moves: readonly string[]; remote: boolean; fed?: boolean }>;

/** One `gh pr ready` call: the pull requests its words name, every option it is given, and whether `xargs` or `parallel` may give it more words. */
export type ReadyCall = Readonly<{ operands: readonly string[]; options: readonly string[]; fed: boolean }>;

/** A program that runs another with words this command's text does not hold in the call. */
const SUPPLIES_ARGUMENTS = /^(?:\S*\/)?(?:xargs|parallel)$/;

/** Where a script runs: the directory changes before it, which a `cd` in it adds to, and whether that is another machine. */
type Scope = { moves: string[]; remote: boolean; fed: boolean; mayRead: () => boolean; follower: Follower };

/** What is told as the reader goes: each command it comes to, with those before it in its pipe, each text it reads as a script, and that it gave up on one. */
export type Follower = Readonly<{ command: (command: ShellCommand, upstream: () => readonly ShellCommand[]) => void; script: (text: string) => void; gaveUp: () => void }>;

const UNFOLLOWED: Follower = { command: () => {}, script: () => {}, gaveUp: () => {} };

/** How many handed-on scripts of one command are read: scripts nested in one another are read over and over, more times with each level, and no real command comes near this. */
const MAX_HANDED_SCRIPTS = 500;

/** One push a command makes: the directory it runs in, undefined when that cannot be told, and whether the command commits before it. */
export type Push = Readonly<{ directory: string | undefined; afterCommit: boolean }>;

/**
 * The calls `command` makes of `git`, `gh` and `pr:open`, each as the program and its subcommand alone (`git push`, `gh pr create`, `pr:open create`): no path, no options and no arguments, so a rule
 * matched against one cannot match inside what the call was given. Text that only names a command, in a quoted phrase or a heredoc body no shell reads, is not a call. PURE.
 */
export function commandsRun(command: string): string[] {
  return callsOf(command).map(named);
}

/** The git subcommand each `git` the shell would run in `command` runs, after git's own options, a script handed to `bash -c` or `eval` included. A word only searched for, as in `git grep commit`, is not one. PURE. */
export function gitSubcommands(command: string): string[] {
  return gitCalls(command).map(({ subcommand }) => subcommand);
}

/**
 * The pushes `command`, run in `cwd`, makes, as far as its text shows them: each `git push` the shell would run, but not one that only deletes or rehearses. A push's directory is undefined when it runs on
 * another machine, or when there is no `cwd` and the command names no absolute path; one a variable names is a directory that is not there. PURE.
 */
export function pushesOf(command: string, cwd: string | undefined): Push[] {
  const calls = gitCalls(command);
  return calls.flatMap((call, at) => {
    if (call.subcommand !== "push" || sendsNothing(call.args)) return [];
    const directory = call.remote ? undefined : directoryAfter(call.moves, cwd);
    return [{ directory, afterCommit: calls.slice(0, at).some(({ subcommand }) => COMMIT_SUBCOMMANDS.has(subcommand)) }];
  });
}

/** Each `gh pr ready` the shell would run in `command`. PURE. */
export function readyCallsOf(command: string): ReadyCall[] {
  return callsOf(command).filter((call) => named(call) === "gh pr ready").map(({ args, options = [], fed = false }) => ({ operands: args, options, fed }));
}

const callsOf = (command: string, follower = UNFOLLOWED): Call[] => callsIn(parseShell(command), { moves: [], remote: false, fed: false, mayRead: budgetOf(MAX_HANDED_SCRIPTS), follower });

/** {@link commandsRun} of `command`, telling `follower` what the reader comes to on the way. */
export const followCommands = (command: string, follower: Follower): string[] => callsOf(command, follower).map(named);

const named = ({ program, subcommand }: Call): string => `${program} ${subcommand}`;

/** A function that answers true `size` times, and false from then on. */
function budgetOf(size: number): () => boolean {
  let left = size;
  return () => left-- > 0;
}

const gitCalls = (command: string): Call[] => callsOf(command).filter(({ program }) => program === "git");

/** The calls the shell makes running `script` under `outer`. A `cd` inside parentheses ends with them. */
function callsIn(script: ShellScript, outer: Scope): Call[] {
  const scopes: Scope[] = [copyOf(outer)];
  const readerAt = pipedReaderAt(script);
  const reader = script[readerAt] as ShellCommand | undefined;
  return script.flatMap((step, at) => callsOfStep(step, { scopes, reader: at < readerAt ? reader : undefined, upstream: () => upstreamOf(script, at) }));
}

/** The words that end a compound command, whose whole output a pipe after it carries. */
const CLOSERS: ReadonlySet<string> = new Set(["}", "done", "fi", "esac"]);

/** The words that open a compound command: one that is piped to is fed all through, past any `;` in it. */
const GROUP_OPENERS: ReadonlySet<string> = new Set(["{", "if", "for", "while", "until", "case"]);

/** The commands whose output reaches the one at `at` of `script` through pipes: all before it, once one of them is a compound command. */
function upstreamOf(script: ShellScript, at: number): readonly ShellCommand[] {
  if ((script[at] as ShellCommand).piped === true) return writersBefore(script, at);
  return followsPipedGroup(script, at) ? commandsIn(script.slice(0, at)) : [];
}

/** Whether a compound command before the step at `at` of `script` is piped to, so the step may stand in it. */
const followsPipedGroup = (script: ShellScript, at: number): boolean =>
  script.slice(0, at).some((step, index) => typeof step !== "string" && step.piped === true && (GROUP_OPENERS.has(step.words[0]) || script[index - 1] === "("));

/** The commands of `script` whose output is piped to the step at `at`, gathered in one pass back from it: a long pipeline is gathered for each of its commands. */
function writersBefore(script: ShellScript, at: number): readonly ShellCommand[] {
  const found: ShellCommand[] = [];
  let before = at - 1;
  while (before >= 0 && !endsCompound(script[before])) before = gather(script, before, found);
  return [...commandsIn(script.slice(0, before + 1)), ...found.reverse()];
}

const endsCompound = (step: ShellScript[number]): boolean => step === ")" || (typeof step !== "string" && CLOSERS.has(step.words[0]));

/** Add the step at `at` of `script` to `found`, and give the place of the one piped into it, or -1 when none is. */
function gather(script: ShellScript, at: number, found: ShellCommand[]): number {
  const step = script[at];
  if (typeof step === "string") return at - 1;
  found.push(step);
  return step.piped === true ? at - 1 : -1;
}

const commandsIn = (script: ShellScript): ShellCommand[] => script.filter((step): step is ShellCommand => typeof step !== "string");

const copyOf = (scope: Scope): Scope => ({ ...scope, moves: [...scope.moves] });

/** Where a step of a script stands: the scopes it is in, and the shell further down a pipe that may read what it writes. */
type Place = Readonly<{ scopes: Scope[]; reader: ShellCommand | undefined; upstream: () => readonly ShellCommand[] }>;

/** The calls of one `step` of a script at `place`, which may open or leave a scope. */
function callsOfStep(step: ShellScript[number], place: Place): Call[] {
  const { scopes } = place;
  if (step !== "(" && step !== ")") return callsOfCommand(step, scopes[scopes.length - 1], place);
  if (step === "(") scopes.push(copyOf(scopes[scopes.length - 1]));
  else closeScope(scopes);
  return [];
}

/** Leave the innermost of `scopes`, never the outermost: a lone `)`, as in a `case`, closes nothing. */
function closeScope(scopes: Scope[]): void {
  if (scopes.length > 1) scopes.pop();
}

/** The calls of one `command` under `scope`: what it substitutes, then what it runs itself or hands on to be run, then what its input, or `reader` down its pipe, gives a shell to run. `upstream` is what reaches it through pipes. Under `outer`, `xargs` or `parallel` in the command marks every call as fed. */
function callsOfCommand(command: ShellCommand, outer: Scope, { reader, upstream }: Place): Call[] {
  const scope = command.words.some((word) => SUPPLIES_ARGUMENTS.test(word)) ? { ...outer, fed: true } : outer;
  const substituted = command.substituted.flatMap((script) => callsIn(script, scope));
  scope.follower.command(command, upstream);
  const handed = handedScripts(command.words);
  const own = handed.length > 0 ? callsGiven(handed, scope) : ownCalls(command.words, scope);
  return [...substituted, ...own, ...callsGiven(fedScripts(command, reader), scope)];
}

/** The calls of the scripts `given` to be run under `scope`. */
function callsGiven(given: readonly Given[], scope: Scope): Call[] {
  return given.flatMap(({ text, remote }) => {
    if (!scope.mayRead()) {
      scope.follower.gaveUp();
      return [];
    }
    scope.follower.script(text);
    return callsIn(parseShell(text), { ...scope, remote: scope.remote || remote });
  });
}

/** The calls the `words` of a command name themselves, adding to `scope` the directory it moves to for the commands after it. */
function ownCalls(words: readonly string[], scope: Scope): Call[] {
  scope.moves.push(...cdTarget(words));
  return [...gitCallsIn(words, scope), ...ghCallsIn(words, scope), ...openCallsIn(words, scope)];
}

/** The call each `git` in `words` makes under `scope`, as in `find -exec git ... -exec git ...`, and those of the scripts it has git run. */
function gitCallsIn(words: readonly string[], scope: Scope): Call[] {
  return words.flatMap((word, at) => {
    if (!GIT.test(word)) return [];
    const call = callOf(words.slice(at + 1), scope);
    return [call, ...callsGiven(gitScripts(call.subcommand, call.args, words.slice(at + 1)), scope)];
  });
}

/** The call each `gh` in `words` makes under `scope`, as in `find -exec gh ... -exec gh ...`. */
function ghCallsIn(words: readonly string[], scope: Scope): Call[] {
  return words.flatMap((word, at) => (GH.test(word) ? [ghCallOf(oneCall(words.slice(at + 1)), scope)] : []));
}

/** Those of `words` before the `;` that ends one of `find`'s commands. */
function oneCall(words: readonly string[]): readonly string[] {
  const end = words.indexOf(";");
  return end === -1 ? words : words.slice(0, end);
}

/** The call `gh` makes of `after`, the words after it, under `scope`: its command, and for `pr` the one under it. */
function ghCallOf(after: readonly string[], scope: Scope): Call {
  const operands = after.filter((word, at) => !word.startsWith("-") && after[at - 1] !== "-R" && after[at - 1] !== "--repo");
  const length = operands[0] === "pr" ? 2 : 1;
  const options = after.filter((word) => word.startsWith("-"));
  return { program: "gh", subcommand: operands.slice(0, length).join(" "), args: operands.slice(length), options, moves: [...scope.moves], remote: scope.remote, fed: scope.fed };
}

function openCallsIn(words: readonly string[], scope: Scope): Call[] {
  const after = wordsAfter(words, PR_OPEN);
  return after === null ? [] : [{ program: "pr:open", subcommand: after[0] ?? "", args: after.slice(1), moves: [...scope.moves], remote: scope.remote }];
}

/** The words after the first of `words` that names `program`, or null when none does. */
function wordsAfter(words: readonly string[], program: RegExp): readonly string[] | null {
  const at = words.findIndex((word) => program.test(word));
  return at === -1 ? null : words.slice(at + 1);
}

/** The directory the command `words` changes to, as a list of one, or of none. */
function cdTarget(words: readonly string[]): string[] {
  const from = words.findIndex((word) => !OPENERS.has(word));
  if (words[from] !== "cd" && words[from] !== "pushd") return [];
  const target = words.slice(from + 1).find((word) => word !== "--");
  return target === undefined ? [] : [target];
}

/** The call `git` makes of `words`, those after it, under the `scope` before it. */
function callOf(words: readonly string[], scope: Scope): Call {
  const moves = [...scope.moves];
  let next = 0;
  for (; next < words.length && words[next].startsWith("-"); next += GIT_VALUE_OPTIONS.has(words[next]) ? 2 : 1) {
    if (words[next] === "-C" && words[next + 1] !== undefined) moves.push(words[next + 1]);
  }
  return { program: "git", subcommand: words[next] ?? "", args: words.slice(next + 1), moves, remote: scope.remote };
}

/** Whether a push with these `args` sends no commit: it deletes, or only rehearses. */
function sendsNothing(args: readonly string[]): boolean {
  const refspecs = args.filter((word) => !word.startsWith("-")).slice(1);
  return args.some((word) => SENDS_NOTHING.has(word)) || (refspecs.length > 0 && refspecs.every((word) => word.startsWith(":")));
}

/** Where `moves`, applied in order from `cwd`, end up. */
function directoryAfter(moves: readonly string[], cwd: string | undefined): string | undefined {
  return moves.reduce<string | undefined>((from, move) => {
    const to = move.replace(/^~(?=$|\/)/, homedir());
    if (isAbsolute(to)) return to;
    return from === undefined ? undefined : resolve(from, to);
  }, cwd);
}
