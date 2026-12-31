/**
 * A worker ends its round at the push: a run that waited on CI after its push sat idle for 10 to 25 minutes. The board already reads the checks and the review of a
 * finished run, so the run ends and is woken.
 */

import type { CiReadTest } from "./ci-wait.types.ts";
export const END_AT_PUSH = "**End the round at the push.** Push, write the outcome file, and end your turn. Do not wait on CI and do not wait for the review: the board watches both, and wakes this run with a new round on a red required check (a check that failed for the infrastructure's reason is rerun first) and on review feedback. The hook refuses `gh pr checks … --watch`, `gh run watch`, a `sleep` over 60 seconds, and a pause of 10 seconds or more before a read of CI or of the pull request's state, and says so. Another run you need, such as a release the ticket asks you to confirm, is a `ciRun` wait you declare in the outcome file, below.";

/** The longest a `sleep` may run in a worker's command, in seconds: a pause between two reads, not a wait for CI. */
export const LONGEST_SLEEP_SECONDS = 60;

/** A `sleep` this long or longer, in one command line with a read of CI or of the pull request's state, is a wait on CI: a retry takes a few seconds, and each wait seen under the limit above paused 20 or more. */
export const PAUSE_BEFORE_READ_SECONDS = 10;

/** What a long sleep with no read of CI is told: the wait is most often on the worker's own test run, and a turn ended to wait for that is read as a run that stopped. */
const LONG_SLEEP_WHY = "is longer than a pause between two reads: wait on a process you started yourself in the foreground, with a blocking command, keeping each Bash call under 10 minutes, or arm a `Monitor` on one you started detached, and never end your turn to wait for it (if CI or the review is what you wait for, push, write the outcome file and end your turn, since the board watches both; another run you need is a `ciRun` wait declared in the outcome file)";

/** What a refused wait is told: the run ends at its push and the board wakes it. */
export const CI_WAIT_WHY = "the board watches the checks and the review, and wakes this run with a new round on a red required check and on review feedback: push, write the outcome file and end your turn instead of waiting on CI (another run you need is a `ciRun` wait declared in the outcome file)";

const SECONDS_PER_UNIT: Readonly<Record<string, number>> = { "": 1, s: 1, m: 60, h: 3600, d: 86_400 };

/** Words that lead a command without being it: a loop's or a conditional's keyword, and the wrappers that run the command after them. */
const LEADING_WORDS = new Set(["do", "then", "else", "elif", "if", "until", "while", "!", "{", "time", "nohup", "exec", "command", "builtin", "env", "nice", "setsid"]);

/** The `gh pr view --json` fields that say where a pull request stands with its checks and its review. A read of any other field waits on neither. */
const PULL_REQUEST_STATE_FIELDS = new Set(["statusCheckRollup", "mergeStateStatus", "mergeable", "reviewDecision", "reviews", "latestReviews"]);

/** The `gh <group> <verb>` commands that read CI or a pull request's state, each with what makes a use of it such a read. A finished run's log is not one. */
const CI_READS = new Map<string, CiReadTest>([
  ["pr checks", () => true],
  ["run list", () => true],
  ["run view", (words) => words.every((word) => !/^--log(?:-failed)?(?:=|$)/.test(word))],
  ["pr view", (words) => jsonFields(words).some((field) => PULL_REQUEST_STATE_FIELDS.has(field))],
]);

/** A `gh api` path that answers with checks, runs, statuses or reviews. */
const CI_API_PATH = /check-runs|check-suites|actions\/runs|\/(?:status(?:es)?|reviews)(?=[/?]|$)/;

/** The `gh api` flags whose next word is their value, so that it is not taken for the path. */
const API_VALUE_FLAGS = /^(?:-[fFHqtXp]|--(?:field|raw-field|header|jq|template|method|input|preview|cache|hostname))$/;

/** A heredoc: its opening line is the command, and its body up to the terminator is text. */
const HEREDOC = /<<-?\s*\\?(['"]?)([\w-]+)\1[^\n]*\n[\s\S]*?\n[ \t]*\2(?=\n|$)/g;

/** A backslash with its character, a quoted string or a comment, matched in one pass, so that an apostrophe inside double quotes or inside a comment opens no string. */
const ESCAPE_QUOTE_OR_COMMENT = /\\[\s\S]|'([^']*)'|"((?:[^"\\]|\\[\s\S])*)"|(?<=^|\s)#[^\n]*/g;

/** A `$(...)` with no parenthesis inside, which the shell runs: its body is a command of its own. `$((...))` is arithmetic and does not match. */
const SUBSTITUTION = /(?<!\\)\$\(([^()]*)\)/g;

/** What in a quoted string would read as more than one word, or as more than text, once its quotes are gone. */
const SHELL_SIGNIFICANT = /[\s;&|()<>`#'"\\]+/g;

/**
 * The program a simple command's `words` run, by its file name: `/usr/bin/gh` is `gh`. PURE.
 * @param words the words of a simple command
 */
const programOf = (words: readonly string[]): string => (words[0] ?? "").split("/").pop() ?? "";

/**
 * Why the Bash `command` is refused for how it waits, or null when it is not: `gh pr checks ... --watch`, `gh run watch`, a `sleep` over
 * {@link LONGEST_SLEEP_SECONDS} seconds, or a `sleep` of {@link PAUSE_BEFORE_READ_SECONDS} seconds or more with a read of CI in the same command line.
 * Only a line that watches or reads CI is told it waits on CI.
 * Each simple command of the line is read without the text of heredocs and comments, and a quoted string is one word of it ({@link bare}). PURE.
 * @param command the Bash command line
 */
export function ciWaitRefusal(command: string): string | null {
  const commands = simpleCommands(command).map(programWords);
  const waiting = blockingWait(commands) ?? pauseBeforeRead(commands);
  if (waiting === null) return null;
  return commands.some(touchesCi) ? `${waiting} waits on CI: ${CI_WAIT_WHY}` : `${waiting} ${LONG_SLEEP_WHY}`;
}

/**
 * Whether the `words` of a simple command watch or read CI or a pull request's state. PURE.
 * @param words the words of a simple command
 */
function touchesCi(words: readonly string[]): boolean {
  return ciRead(words) !== null || (programOf(words) === "gh" && ghWait(words) !== null);
}

/**
 * What the first of `commands` that is a wait by itself is called in a refusal: a watch, or a sleep over the limit. Null when none is. PURE.
 * @param commands the simple commands of a line, each as its words
 */
function blockingWait(commands: readonly string[][]): string | null {
  for (const words of commands) {
    const waiting = waitOf(words);
    if (waiting !== null) return waiting;
  }
  return null;
}

function waitOf(words: readonly string[]): string | null {
  const program = programOf(words);
  if (program === "gh") return ghWait(words);
  return program === "sleep" && sleepSeconds(words.slice(1)) > LONGEST_SLEEP_SECONDS ? `a sleep over ${LONGEST_SLEEP_SECONDS} s` : null;
}

/**
 * What a pause and a read of CI among the `commands` of one line are called in a refusal, in whichever order they stand (a loop reads, then pauses). Null without both. PURE.
 * @param commands the simple commands of a line, each as its words
 */
function pauseBeforeRead(commands: readonly string[][]): string | null {
  const pause = commands.find((words) => programOf(words) === "sleep" && sleepSeconds(words.slice(1)) >= PAUSE_BEFORE_READ_SECONDS);
  const read = commands.map(ciRead).find((name) => name !== null);
  return pause === undefined || read === undefined ? null : `\`${["sleep", ...pause.slice(1)].join(" ")}\` then \`${read}\``;
}

/**
 * What the `words` of a `gh [flags] pr checks ... --watch` or `gh [flags] run watch` are called in a refusal: GitHub's own blocking waits on a pull request's checks and on a run. Null for any other `gh` command. PURE.
 * @param words the words of a simple command
 */
function ghWait(words: readonly string[]): string | null {
  const [group, verb] = ghVerbs(words);
  if (group === "run" && verb === "watch") return "gh run watch";
  const isWatching = group === "pr" && verb === "checks" && words.some((word) => word === "--watch" || word.startsWith("--watch="));
  return isWatching ? "gh pr checks --watch" : null;
}

/**
 * Those `words` of a `gh` command that are neither a flag nor the repository or host a flag names: its group, its verb and their arguments. PURE.
 * @param words the words of a `gh` command
 */
function ghVerbs(words: readonly string[]): string[] {
  return words.slice(1).filter((word, at, rest) => !word.startsWith("-") && !/^(?:-R|--repo|--hostname)$/.test(rest[at - 1] ?? ""));
}

/**
 * What the `words` of a command that reads CI or a pull request's state are called in a refusal (`gh run list`), or null for any other command. PURE.
 * @param words the words of a simple command
 */
function ciRead(words: readonly string[]): string | null {
  if (programOf(words) !== "gh") return null;
  const [group, verb] = ghVerbs(words);
  if (group === "api") return CI_API_PATH.test(apiPath(words)) ? "gh api" : null;
  const name = `${group} ${verb}`;
  return CI_READS.get(name)?.(words) === true ? `gh ${name}` : null;
}

/**
 * The path the `words` of a `gh api` command ask for: the first word after `api` that is neither a flag nor a flag's value. PURE.
 * @param words the words of a `gh api` command
 */
function apiPath(words: readonly string[]): string {
  const arguments_ = words.slice(words.indexOf("api") + 1);
  return arguments_.find((word, at) => !word.startsWith("-") && !API_VALUE_FLAGS.test(arguments_[at - 1] ?? "")) ?? "";
}

/**
 * The field names `--json` asks for among a command's `words`, as `--json a,b` or `--json=a,b`. A space after a comma inside quotes is `_` by now ({@link bare}), and no field holds one. PURE.
 * @param words the words of a command
 */
function jsonFields(words: readonly string[]): string[] {
  const lists = words.map((word, at) => (word === "--json" ? (words[at + 1] ?? "") : (/^--json=(.*)$/.exec(word)?.[1] ?? "")));
  return lists.flatMap((list) => list.split(/[,_]+/));
}

/**
 * The seconds `sleep` pauses for its arguments `commandArguments`: the sum of its durations, as GNU `sleep` adds them. 0 when one of them is not a plain duration, as such a sleep is not judged. PURE.
 * @param commandArguments the arguments of a `sleep` command, each a duration
 */
function sleepSeconds(commandArguments: readonly string[]): number {
  const seconds = commandArguments.map(secondsOf);
  const known = seconds.filter((each): each is number => each !== null);
  return known.length < seconds.length ? 0 : known.reduce((sum, each) => sum + each, 0);
}

/**
 * The seconds a `sleep` `argument` names, or null for one that is not a plain duration (`$N` and `$(...)` are not judged; `infinity` is as long as can be). PURE.
 * @param argument one argument of a `sleep` command
 */
function secondsOf(argument: string): number | null {
  if (argument === "infinity") return Infinity;
  const match = /^(\d+(?:\.\d+)?)([smhd]?)$/.exec(argument);
  return match === null ? null : Number(match[1]) * SECONDS_PER_UNIT[match[2]];
}

/**
 * The `words` of a simple command without the variable assignments, loop keywords and wrappers (`timeout 30`) in front of the program. PURE.
 * @param words the words of a simple command
 */
function programWords(words: readonly string[]): string[] {
  let at = 0;
  while (at < words.length) {
    const word = words[at];
    if (/^\w+=/.test(word) || LEADING_WORDS.has(word)) at += 1;
    else if (word === "timeout") at = afterTimeout(words, at + 1);
    else break;
  }
  return words.slice(at);
}

/**
 * Where the command in `words` begins after `timeout`, searching from index `from`: past its options (`-s KILL`, `--kill-after=5`) and its duration. PURE.
 * @param words the words of a simple command
 * @param from the index to search from, just after `timeout`
 */
function afterTimeout(words: readonly string[], from: number): number {
  let at = from;
  while (words[at]?.startsWith("-")) at += /^(?:-[sk]|--signal|--kill-after)$/.test(words[at]) ? 2 : 1;
  return at + 1;
}

/**
 * The simple commands of a command `line`, each as its words: split at `;`, `&`, `|`, a newline, a subshell's parenthesis and a backtick. A `$(...)` is a command
 * after the line's own, and one word where it stood, so that it cuts no flag or path off the command that holds it. PURE.
 * @param line the Bash command line
 */
function simpleCommands(line: string): string[][] {
  const text = bare(line);
  const substituted = Array.from(text.matchAll(SUBSTITUTION), (match) => match[1]);
  return [text.replaceAll(SUBSTITUTION, () => "$_"), ...substituted].join("\n").split(/[;&|\n`()]+/).map((part) => part.trim().split(/\s+/).filter((word) => word !== ""));
}

/**
 * The `command` line as the words the shell would see, without what only holds text: heredoc bodies, comments and redirections (`2>&1`, `> file`, `< file`), so that
 * `sleep 300 2>&1` is the `sleep` it names. A quoted string stays as ONE word ({@link replacementFor}): a `--json` list or a `gh api` path is often quoted, while a commit
 * message, a pull request body or a `grep` pattern is an argument and never a command. A command in a quoted string, as `bash -c '...'` holds one, is not seen,
 * but the `$(...)` of a double-quoted one is, as the shell runs it. PURE.
 * @param command the Bash command line
 */
function bare(command: string): string {
  return command
    .replaceAll(HEREDOC, (heredoc) => heredoc.slice(0, heredoc.indexOf("\n")))
    .replaceAll(ESCAPE_QUOTE_OR_COMMENT, replacementFor)
    .replaceAll(/(?:(?<!\d)\d+)?>>?&?\d+|(?:(?<!\d)\d+)?>>?\s*[^\s;&|]+|<{1,3}\s*[^\s;&|]*/g, "");
}

/**
 * What one {@link ESCAPE_QUOTE_OR_COMMENT} `match` becomes: a comment goes, a line continuation joins its lines, another escape stays, and a quoted string, whose text is `single` or `double` by its quotes, is one word ({@link oneWord}). PURE.
 * @param match the text one escape, comment or quoted string matched
 * @param single the text inside single quotes, when the match is single-quoted
 * @param double the text inside double quotes, when the match is double-quoted
 */
function replacementFor(match: string, single: string | undefined, double: string | undefined): string {
  if (match.startsWith("#")) return "";
  if (match.startsWith("\\")) return match === "\\\n" ? "" : match;
  return (double === undefined ? oneWord(single ?? "") : doubleQuotedWord(double)) || '""';
}

/**
 * The `text` of a quoted string as one word. PURE.
 * @param text the text inside the quotes
 */
function oneWord(text: string): string {
  return text.replaceAll(SHELL_SIGNIFICANT, "_");
}

/**
 * The `text` of a double-quoted string as one word, with each {@link SUBSTITUTION} in it left as written. PURE.
 * @param text the text inside the double quotes
 */
function doubleQuotedWord(text: string): string {
  return text.split(/((?<!\\)\$\([^()]*\))/).map((part, at) => (at % 2 === 1 ? part : oneWord(part))).join("");
}
