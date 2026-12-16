import { checkKindOf } from "./check-kind.ts";
import { ENV_ASSIGNMENT, SETUP_COMMANDS, baseName, segmentsOf, unquote } from "./shell-segments.ts";

const HEAD_WORDS = 3;
export const MAX_WORD_LENGTH = 40;
export const MAX_HEAD_LENGTH = 100;

/** The commands that only run the one after them, each with its flags that take a value. */
const WRAPPERS = new Map([
  ["timeout", new Set(["-k", "--kill-after", "-s", "--signal"])],
  ["time", new Set<string>()],
  ["env", new Set(["-u", "--unset", "-C", "--chdir"])],
  ["nice", new Set(["-n", "--adjustment"])],
]);

/** A whole line that is a shell comment, which would otherwise read as the first command. */
const COMMENT_LINE = /^[ \t]*#.*$/gm;

/** A word the head stops before: a quoted body (it holds a space), a `=` value, a redirection, or a URL with a login in it. */
const NOT_A_NAME = /\s|=|^[0-9]*[<>]|:\/\/[^/]*@/;

/** A word that opens a heredoc (`<<EOF`, not `<<<`): the lines after its command are text, not commands. */
const OPENS_HEREDOC = /^[0-9]*<<(?!<)/;

/**
 * What a trace turn stores of a Bash command (`toolCall.commands`, HEY-134): the first words of its first command that runs a check, else of its first command that is not setup, the
 * program by its file name; `""` when none can be read. A check is looked for past the first command because half the check time measured on the host ran behind another one
 * (`git add -A && pnpm run check:changed`). Enough words to tell one check from another and never the arguments past them: a command line holds paths, comment bodies and tokens,
 * and the store is kept for months.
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

/** The head of each command of the line `command` that is not setup, up to the first it cannot read or the first that opens a heredoc. */
function* headsOf(command: string): Generator<string> {
  for (const segment of segmentsBeforeText(command)) {
    const words = programWords(segment);
    if (isCommand(words)) yield headOf(words);
  }
}

/** The segments of `command` that are commands: up to the first it cannot read, and no further than the one that opens a heredoc. */
function* segmentsBeforeText(command: string): Generator<string[]> {
  for (const segment of segmentsOf(command.replace(COMMENT_LINE, ""))) {
    if (segment !== null) yield segment;
    if (segment === null || opensHeredoc(segment)) return;
  }
}

const opensHeredoc = (segment: string[]) => segment.some((word) => OPENS_HEREDOC.test(word));

const isCommand = (words: string[]) => words.length > 0 && !SETUP_COMMANDS.has(words[0]);

/** The words of `segment` from the program it runs: none when it runs none. */
function programWords(segment: string[]): string[] {
  let words = withoutAssignments(segment.map((word, at) => (at === 0 ? word.replace(/^\(+/, "") : word)).filter((word) => word !== ""));
  while (words.length > 0 && WRAPPERS.has(baseName(words[0]))) words = withoutAssignments(wrappedWords(words));
  return words;
}

/**
 * `words` past their leading `VAR=value` assignments; none when a value opens a `$(` or backtick it does not close, because the words after it are the inside of that value.
 */
function withoutAssignments(words: string[]): string[] {
  const at = words.findIndex((word) => !ENV_ASSIGNMENT.test(word));
  const assignments = at === -1 ? words : words.slice(0, at);
  return assignments.some(isUnclosed) ? [] : words.slice(assignments.length);
}

const occurrences = (word: string, character: string) => word.split(character).length - 1;

const isUnclosed = (word: string) => occurrences(word, "(") > occurrences(word, ")") || occurrences(word, "`") % 2 === 1;

/** The words that `wrapper` runs: those of `rest` past the wrapper's flags and, for `timeout`, the duration. */
function wrappedWords([wrapper, ...rest]: string[]): string[] {
  const valued = WRAPPERS.get(baseName(wrapper)) as Set<string>;
  let at = 0;
  while (at < rest.length && rest[at].startsWith("-")) at += valued.has(rest[at]) ? 2 : 1;
  return rest.slice(baseName(wrapper) === "timeout" ? at + 1 : at);
}

function headOf(words: string[]): string {
  const [program, ...args] = words.slice(0, HEAD_WORDS).map((word) => unquote(word).replace(/\)+$/, ""));
  const stop = args.findIndex((word) => NOT_A_NAME.test(word));
  return [baseName(program), ...args.slice(0, stop === -1 ? args.length : stop)].map((word) => word.slice(0, MAX_WORD_LENGTH)).join(" ").slice(0, MAX_HEAD_LENGTH);
}
