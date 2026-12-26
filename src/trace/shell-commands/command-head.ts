import { redact } from "../../messaging/ledger/ledger.ts";
import { checkKindOf } from "./check-kind.ts";
import { codeOf } from "./shell-code.ts";
import { ENV_ASSIGNMENT, SETUP_COMMANDS, baseName, segmentsOf, unquote } from "./shell-segments.ts";

const HEAD_WORDS = 3;
export const MAX_WORD_LENGTH = 40;

/** The programs whose subcommand says what they run. */
const NAMED_BY_SUBCOMMAND = new Set(["git", "gh", "agent-org"]);
const PACKAGE_MANAGERS = new Set(["pnpm", "npm", "yarn"]);
/** The package manager's verbs whose next word is what they run. */
const RUNS_THE_NEXT_WORD = new Set(["run", "exec", "dlx"]);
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
 * can be read. A head is at most 3 words: the program by its file name, and only the words that name what it runs (`namingWords`). Never an argument of a program no subcommand names, and
 * never a word shaped like a token: a command line holds paths, comment bodies and tokens, and the store is kept for months.
 * A check is looked for past the first command because half the check time measured on the host ran behind another one (`git add -A && pnpm run check:changed`).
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
  const segments = segmentsOf(codeOf(command));
  for (const segment of segments) {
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
  while (words.length > 0 && isKeywordOrWrapper(words[0])) words = pastAssignments(commandBehind(words));
  return words;
}

const isKeywordOrWrapper = (word: string) => KEYWORDS.has(word) || WRAPPERS.has(baseName(word));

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
  const [program, ...commandArguments] = words.flatMap(atRedirections).map((word) => unquote(word).replace(/\)+$/, ""));
  const name = baseName(program);
  return namesOf([name, ...namingWords(name, commandArguments)]).slice(0, HEAD_WORDS).map((word) => word.slice(0, MAX_WORD_LENGTH)).join(" ");
}

const atRedirections = (word: string): string[] => (/^["']/.test(word) ? [word] : word.split(BEFORE_REDIRECTION));

/**
 * The words of `commandArguments` that name what `program` runs: none for a program no subcommand names, whose arguments are where a token or a password goes.
 * @param program the program's base name
 * @param commandArguments the words after the program
 */
function namingWords(program: string, commandArguments: string[]): string[] {
  if (PACKAGE_MANAGERS.has(program)) return managerWords(commandArguments);
  if (program === "npx") return npxWords(commandArguments);
  return NAMED_BY_SUBCOMMAND.has(program) ? commandArguments : [];
}

/**
 * The verb in a package manager's `commandArguments` and, when the verb runs it, the word after: `pnpm -s run --dir ui test x` names `run test`.
 * @param commandArguments the words after the package manager
 */
function managerWords(commandArguments: string[]): string[] {
  const [verb, ...rest] = pastFlags(commandArguments, RUNNER_VALUE_FLAGS);
  if (verb === undefined) return [];
  return RUNS_THE_NEXT_WORD.has(verb) ? [verb, ...pastFlags(rest, RUNNER_VALUE_FLAGS).slice(0, 1)] : [verb];
}

/**
 * The program that `npx`, given `commandArguments`, runs, then the words that name what that one runs.
 * @param commandArguments the words after the runner
 */
function npxWords(commandArguments: string[]): string[] {
  const [target, ...rest] = pastFlags(commandArguments, RUNNER_VALUE_FLAGS);
  return target === undefined ? [] : [target, ...namingWords(target, rest)];
}

/** `words` up to the first that is not a name: a body, a value, a redirection, a login, or what the tool's redactor takes for a secret. */
function namesOf(words: string[]): string[] {
  const stop = words.findIndex((word) => NOT_A_NAME.test(word) || redact(word) !== word);
  return words.slice(0, stop === -1 ? words.length : stop);
}
