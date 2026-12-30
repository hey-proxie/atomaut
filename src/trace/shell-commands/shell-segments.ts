import type { TokenRead } from "./shell-segments.types.ts";

/**
 * A shell line read as its simple commands: enough to name what a Bash call ran, never a shell's reading of it. This module imports nothing at run time (its one type import is erased), because `store.ts` reads it through
 * `command-head.ts` while `growth.ts`, which names a request's command with it, imports `store.ts`.
 */
const WORD = /(?:[0-9]*[<>]+&[0-9-]*|\\[\s\S]|"(?:[^"\\]|\\[\s\S])*"|'[^']*'|[^\s"'\\|;&])+/y;
const OPERATOR = /\|\||&&|[|;&\n]/y;
const SPACE = /[ \t]*/y;
export const ENV_ASSIGNMENT = /^[A-Za-z_][A-Za-z0-9_]*=/;

/** The commands that only prepare the shell for the one after them. */
export const SETUP_COMMANDS = new Set(["cd", "pushd", "export", "set"]);

/** `word` without its quotes and escapes (enough for a command's name, not a shell's reading of it). */
export const unquote = (word: string): string => word.replaceAll(/\\([\s\S])/g, "$1").replaceAll(/["']/g, "");

/** The file's own name in `path`, so `/usr/bin/git` and `git` are one command. */
export const baseName = (path: string): string => path.slice(path.lastIndexOf("/") + 1);

/**
 * The simple commands of a shell `line` in order, each as its words, split at `|`, `||`, `&`, `&&`, `;` and newline outside quotes. Lazy, so a later segment is read only if the earlier ones were setup.
 * Yields null, once, when a quote is left open or a character is neither a word nor an operator.
 */
export function* segmentsOf(line: string): Generator<string[] | null> {
  const words: string[] = [];
  for (const token of shellTokens(line.replaceAll('\\\n', " ").trim())) {
    if (token === NOT_A_TOKEN) return void (yield null);
    if (token === END_OF_COMMAND) yield words.splice(0);
    else words.push(token);
  }
  yield words;
}

const END_OF_COMMAND = Symbol("an operator between two commands");
const NOT_A_TOKEN = Symbol("an open quote, or a character that is neither a word nor an operator");
export type ShellToken = string | typeof END_OF_COMMAND | typeof NOT_A_TOKEN;

function* shellTokens(text: string): Generator<ShellToken> {
  for (let read = tokenAt(text, 0); read !== null; read = tokenAt(text, read.end)) yield read.token;
}

/** The token of `text` past the space at `at`, and where it ends: a word, an operator, or {@link NOT_A_TOKEN} for what is neither, which ends the text. `null` altogether past the end. */
function tokenAt(text: string, at: number): TokenRead | null {
  if (at >= text.length) return null;
  SPACE.lastIndex = at;
  SPACE.exec(text);
  WORD.lastIndex = SPACE.lastIndex;
  const word = WORD.exec(text)?.[0];
  if (word !== undefined) return { token: word, end: WORD.lastIndex };
  OPERATOR.lastIndex = SPACE.lastIndex;
  return OPERATOR.test(text) ? { token: END_OF_COMMAND, end: OPERATOR.lastIndex } : { token: NOT_A_TOKEN, end: text.length };
}
