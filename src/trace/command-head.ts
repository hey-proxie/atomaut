import { checkKindOf } from "./check-kind.ts";
import { codeOf } from "./shell-code.ts";
import { ENV_ASSIGNMENT, SETUP_COMMANDS, baseName, segmentsOf, unquote } from "./shell-segments.ts";

const HEAD_WORDS = 3;
export const MAX_WORD_LENGTH = 40;

/** The programs whose next words say what they run. Of any other only the name is kept: its arguments are where a token or a password goes. */
const NAMED_BY_SUBCOMMAND = new Set(["pnpm", "npm", "npx", "yarn", "git", "gh", "node", "agent-org", "rstest", "vitest", "eslint", "tsc"]);

const PACKAGE_RUNNERS = new Set(["pnpm", "npm", "npx", "yarn"]);
const RUNNER_VALUE_FLAGS = new Set(["--dir", "-C", "--filter", "-F", "--prefix", "--workspace", "-p", "--package"]);

/** The commands that only run the one after them, each with its flags that take a value. */
const WRAPPERS = new Map([
  ["timeout", new Set(["-k", "--kill-after", "-s", "--signal"])],
  ["time", new Set<string>()],
  ["env", new Set(["-u", "--unset", "-C", "--chdir"])],
  ["nice", new Set(["-n", "--adjustment"])],
  ["ionice", new Set(["-c", "-n"])],
  ["nohup", new Set<string>()],
]);

/** The shell's own words that stand before a command. */
const KEYWORDS = new Set(["if", "then", "else", "elif", "while", "until", "do", "!", "{"]);

/** An assignment whose value is the output of the command that follows its `$(` or backtick. */
const ASSIGNS_OUTPUT = /^[A-Za-z_][A-Za-z0-9_]*=(?:\$\(|`)/;

/** A word the head stops before: a quoted body (it holds a space), a `=` value, a redirection, or a URL with a login in it. */
const NOT_A_NAME = /\s|=|^[0-9]*[<>]|:\/\/[^/]*@/;

/** Where a redirection is written against the word before it (`lint>out`). */
const BEFORE_REDIRECTION = /(?<=[^0-9<>])(?=[0-9]*[<>])/;

/**
 * What a trace turn stores of a Bash command (`toolCall.commands`, HEY-134): the head of its first command that runs a check, else of its first command that is not setup; `""` when none
 * can be read. A head is the program by its file name and, for the programs their subcommand names, up to 2 words more. Never the arguments past those: a command line holds paths,
 * comment bodies and tokens, and the store is kept for months. A check is looked for past the first command because half the check time measured on the host ran behind another one
 * (`git add -A && pnpm run check:changed`).
 * @param command a `Bash` call's `command` input
 */
export function commandHead(command: string): string {
  let first = "";
  for (const head of headsOf(command)) {
    if (checkKindOf(head) !== null) return head;
    first ||= head;
  }
  return first;
}

/** The head of each command of the line `command` that is not setup, up to the first that cannot be read. */
function* headsOf(command: string): Generator<string> {
  for (const segment of segmentsOf(codeOf(command))) {
    if (segment === null) return;
    yield* headOfSegment(segment);
  }
}

/** The head of the command of `segment`, none when it is setup or runs nothing. */
function headOfSegment(segment: string[]): string[] {
  const words = programWords(segment);
  return isCommand(words) ? [headOf(words)] : [];
}

const isCommand = (words: string[]) => words.length > 0 && !SETUP_COMMANDS.has(words[0]);

/** The words of `segment` from the program it runs: none when it runs none. */
function programWords(segment: string[]): string[] {
  let words = pastAssignments(segment.map((word, at) => (at === 0 ? word.replace(/^\(+/, "") : word)).filter((word) => word !== ""));
  while (words.length > 0 && standsBefore(words[0])) words = pastAssignments(commandBehind(words));
  return words;
}

const standsBefore = (word: string) => KEYWORDS.has(word) || WRAPPERS.has(baseName(word));

/** The words that `before`, a keyword or a wrapper, runs: those of `rest`, past the flags of a wrapper and, for `timeout`, the duration. */
function commandBehind([before, ...rest]: string[]): string[] {
  if (KEYWORDS.has(before)) return rest;
  const wrapped = pastFlags(rest, WRAPPERS.get(baseName(before)) as Set<string>);
  return baseName(before) === "timeout" ? wrapped.slice(1) : wrapped;
}

/** `words` past their leading flags; a flag in `valued` takes the word after it. */
function pastFlags(words: string[], valued: Set<string>): string[] {
  let at = 0;
  while (at < words.length && words[at].startsWith("-")) at += valued.has(words[at]) ? 2 : 1;
  return words.slice(at);
}

/** `words` past their leading `VAR=value` assignments. */
function pastAssignments(words: string[]): string[] {
  const at = words.findIndex((word) => !ENV_ASSIGNMENT.test(word) || isUnclosed(word));
  return at === -1 ? [] : commandFrom(words.slice(at));
}

/**
 * The command that starts at `word`, with the `rest` of its words: `word` itself, or the one whose output it assigns (`out=$(pnpm test`). None when `word` opens any other value it does not
 * close, because the words after it are the inside of that value.
 */
function commandFrom([word, ...rest]: string[]): string[] {
  if (!ENV_ASSIGNMENT.test(word)) return [word, ...rest];
  return ASSIGNS_OUTPUT.test(word) ? [word.replace(ASSIGNS_OUTPUT, ""), ...rest].filter((part) => part !== "") : [];
}

const occurrences = (word: string, character: string) => word.split(character).length - 1;

const isUnclosed = (word: string) => occurrences(word, "(") > occurrences(word, ")") || occurrences(word, "`") % 2 === 1;

/** The head of a command from its `words`, the program first. */
function headOf(words: string[]): string {
  const [program, ...args] = words.flatMap(atRedirections).map((word) => unquote(word).replace(/\)+$/, ""));
  const name = baseName(program);
  const kept = NAMED_BY_SUBCOMMAND.has(name) ? namesOf(PACKAGE_RUNNERS.has(name) ? runnerWords(args) : args) : [];
  return [name, ...kept].slice(0, HEAD_WORDS).map((word) => word.slice(0, MAX_WORD_LENGTH)).join(" ");
}

const atRedirections = (word: string): string[] => (/^["']/.test(word) ? [word] : word.split(BEFORE_REDIRECTION));

/** A package runner's `args` without the flags before what it runs, so `pnpm -s run --dir ui test` reads as `pnpm run test`. */
function runnerWords(args: string[]): string[] {
  const [verb, ...rest] = pastFlags(args, RUNNER_VALUE_FLAGS);
  if (verb === undefined) return [];
  return verb === "run" || verb === "exec" ? [verb, ...pastFlags(rest, RUNNER_VALUE_FLAGS)] : [verb, ...rest];
}

/** `args` up to the first that is not a name. */
function namesOf(args: string[]): string[] {
  const stop = args.findIndex((word) => NOT_A_NAME.test(word));
  return args.slice(0, stop === -1 ? args.length : stop);
}
