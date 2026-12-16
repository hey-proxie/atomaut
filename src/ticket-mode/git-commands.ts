/**
 * What the `git` calls in a Bash command do and where they run, as the ticket-mode hook's push gates read them (A11-86, HEY-137).
 *
 * The two gates read a command differently. {@link gitSubcommands} reads every `git` in the text, quoted or not, so the pre-PR review gate does not miss one that a quote hides. {@link pushesOf} reads what the shell
 * would run, so the `check:changed` gate does not hold a command that only mentions a push, such as a search for one or a message about one.
 *
 * @module
 */
import { homedir } from "node:os";
import { isAbsolute, resolve } from "node:path";

/** The git subcommands that make a commit, or bring one in: a push after one of them would send what no review and no check has seen. */
export const COMMIT_SUBCOMMANDS: ReadonlySet<string> = new Set(["commit", "merge", "rebase", "cherry-pick", "am", "revert", "pull"]);

/** The options git takes before its subcommand whose value is the next word. */
const GIT_VALUE_OPTIONS: ReadonlySet<string> = new Set(["-C", "-c", "--git-dir", "--work-tree", "--namespace", "--exec-path", "--config-env"]);
/** The options of `git push` under which it sends no commit. */
const SENDS_NOTHING: ReadonlySet<string> = new Set(["--delete", "-d", "--dry-run", "-n"]);

const GIT = /^(?:\S*\/)?git$/;
/** A shell that runs its next argument, and the option that hands it one (`-c`, `-lc`). */
const SHELL = /^(?:\S*\/)?(?:ba|z)?sh$/;
const SCRIPT_OPTION = /^-\w*c$/;
/** The words a command may open with before the one it runs. */
const OPENERS: ReadonlySet<string> = new Set(["{", "!", "if", "then", "else", "elif", "do", "while", "until", "time"]);
/** One command with what is quoted or escaped kept whole, or a parenthesis. */
const COMMANDS = /(?:\\[\s\S]|"(?:\\[\s\S]|[^"\\])*"|'[^']*'|[^\\;|&\n()`"'])+|[()]/g;
/** A heredoc: the line that opens it, up to and after the marker, and the body it feeds that line's command. */
const HEREDOC = /^(.*?)<<-?[ \t]*(["']?)(\w+)\2(.*)\n[\s\S]*?\n[ \t]*\3[ \t]*$/gm;
const SHELL_IN_LINE = /(?:^|[\s/])(?:ba|z)?sh(?:\s|$)/;
/** A `$(...)` with no other parenthesis inside it. */
const SUBSTITUTION = /\$\(([^()]*)\)/g;

/** One `git` call: its subcommand, the words after it, and the directory changes it runs under, each `cd` before it and then its own `-C`s. */
type GitCall = Readonly<{ subcommand: string; args: readonly string[]; moves: readonly string[] }>;

/** One push a command makes: the directory it runs in, undefined when that cannot be told, and whether the command commits before it. */
export type Push = Readonly<{ directory: string | undefined; afterCommit: boolean }>;

/**
 * The git subcommand each `git` in `command` runs, after git's own options. A command is read twice, once as written and once with its quotes taken
 * off, so a push inside `bash -c '...'` is found as well. A word only searched for, as in `git grep commit`, is not one. PURE.
 */
export function gitSubcommands(command: string): string[] {
  return [...looseCalls(command), ...looseCalls(command.replace(/["']/g, ""))];
}

/**
 * The pushes `command`, run in `cwd`, makes, as far as its text shows them: each `git push` the shell would run, a `$(...)` in double quotes and a script handed to `bash -c` or `eval` included, but not one that
 * only deletes or rehearses. A push's directory is undefined when there is no `cwd` and the command names no absolute path, and one a variable names is a directory that is not there. PURE.
 */
export function pushesOf(command: string, cwd: string | undefined): Push[] {
  const calls = shellCalls(withoutHeredocText(command), []);
  return calls.flatMap((call, at) => {
    if (call.subcommand !== "push" || sendsNothing(call.args)) return [];
    return [{ directory: directoryAfter(call.moves, cwd), afterCommit: calls.slice(0, at).some(({ subcommand }) => COMMIT_SUBCOMMANDS.has(subcommand)) }];
  });
}

/** The subcommand of each `git` in `text`, cut where one command ends and the next begins, quoted or not. */
function looseCalls(text: string): string[] {
  return text.split(/&&|\|\||[;|&\n()`]/).flatMap((segment) => {
    const words = wordsOf(segment);
    return words.flatMap((word, position) => (GIT.test(word) ? [callOf(words.slice(position + 1), []).subcommand] : []));
  });
}

const wordsOf = (segment: string): string[] => segment.match(/(?:[^\s"']+|"(?:\\[\s\S]|[^"\\])*"|'[^']*')+/g) ?? [];

/** `command` without the bodies of its heredocs, which are text, unless a shell reads them. */
const withoutHeredocText = (command: string): string => command.replace(HEREDOC, (whole: string, ...[before, , , after]: string[]) => (SHELL_IN_LINE.test(before) ? whole : `${before}${after}`));

/** The `git` calls the shell runs for `script`, starting under the `outer` directory changes. A `cd` inside parentheses ends with them. */
function shellCalls(script: string, outer: readonly string[]): GitCall[] {
  const calls: GitCall[] = [];
  const scopes: string[][] = [[...outer]];
  for (const command of script.match(COMMANDS) ?? []) {
    if (command === "(") scopes.push([...scopes[scopes.length - 1]]);
    else if (command === ")") closeScope(scopes);
    else calls.push(...callsOfCommand(uncommented(wordsOf(command)), scopes[scopes.length - 1]));
  }
  return calls;
}

/** Leave the innermost of `scopes`, never the outermost: a lone `)`, as in a `case`, closes nothing. */
function closeScope(scopes: string[][]): void {
  if (scopes.length > 1) scopes.pop();
}

/** The `words` of a command up to its comment. */
function uncommented(words: readonly string[]): readonly string[] {
  const comment = words.findIndex((word) => word.startsWith("#"));
  return comment < 0 ? words : words.slice(0, comment);
}

/** The `git` calls of one command's `words`, adding to `changes` the directory it moves to for the commands after it. */
function callsOfCommand(words: readonly string[], changes: string[]): GitCall[] {
  const script = scriptOf(words);
  if (script !== null) return shellCalls(script, changes);
  const substituted = substitutions(words).flatMap((inner) => shellCalls(inner, changes));
  changes.push(...cdTarget(words));
  const at = words.findIndex((word) => GIT.test(word));
  return at < 0 ? substituted : [...substituted, callOf(words.slice(at + 1), changes)];
}

/** What `words` substitute inside double quotes, which the shell runs first. An unquoted `$(...)` is cut at its parenthesis and read as a command of its own. */
function substitutions(words: readonly string[]): string[] {
  return words.filter((word) => !word.startsWith("'")).flatMap((word) => [...word.matchAll(SUBSTITUTION)].map(([, inner]) => inner));
}

/** The script `words` hands a shell or `eval` to run, its own quotes taken off, or null when it hands none. */
function scriptOf(words: readonly string[]): string | null {
  const shell = words.findIndex((word) => SHELL.test(word));
  const option = shell < 0 ? -1 : words.findIndex((word, position) => position > shell && SCRIPT_OPTION.test(word));
  if (option >= 0) return unquoted(words[option + 1] ?? "");
  return words[0] === "eval" ? words.slice(1).map(unquoted).join(" ") : null;
}

const unquoted = (word: string): string => word.replace(/^(["'])([\s\S]*)\1$/, "$2");

/** The directory the command `words` changes to, as a list of one, or of none. */
function cdTarget(words: readonly string[]): string[] {
  const from = words.findIndex((word) => !OPENERS.has(word));
  if (words[from] !== "cd" && words[from] !== "pushd") return [];
  const target = words.slice(from + 1).find((word) => word !== "--");
  return target === undefined ? [] : [target];
}

/** The call `git` makes of `words`, those after it, under the `changes` of directory before it. */
function callOf(words: readonly string[], changes: readonly string[]): GitCall {
  const moves = [...changes];
  let next = 0;
  for (; next < words.length && words[next].startsWith("-"); next += GIT_VALUE_OPTIONS.has(words[next]) ? 2 : 1) {
    if (words[next] === "-C" && words[next + 1] !== undefined) moves.push(words[next + 1]);
  }
  return { subcommand: words[next] ?? "", args: words.slice(next + 1), moves };
}

/** Whether a push with these `args` sends no commit: it deletes, or only rehearses. */
function sendsNothing(args: readonly string[]): boolean {
  const refspecs = args.filter((word) => !word.startsWith("-")).slice(1);
  return args.some((word) => SENDS_NOTHING.has(word)) || (refspecs.length > 0 && refspecs.every((word) => unquoted(word).startsWith(":")));
}

/** Where `moves`, applied in order from `cwd`, end up. */
function directoryAfter(moves: readonly string[], cwd: string | undefined): string | undefined {
  return moves.reduce<string | undefined>((from, move) => {
    const to = unquoted(move).replace(/^~(?=$|\/)/, homedir());
    if (isAbsolute(to)) return to;
    return from === undefined ? undefined : resolve(from, to);
  }, cwd);
}
