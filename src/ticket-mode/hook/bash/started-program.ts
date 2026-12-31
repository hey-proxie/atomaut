/**
 * The program a command of the shell reader's really starts (HEY-608): past its openers, assignments and wrappers, and past `npx`, `pnpm … exec` and `env -S`, which the shared reader does not take for wrappers.
 *
 * @module
 */
import { baseName, programAt, runPositions, wrappersBefore } from "../../shell-reading/shell-handoffs.ts";

/** How many of `npx`, `pnpm exec` and `env -S` are unwrapped: each copies the words after it, so a long chain would stall the hook. */
const MAX_ROUNDS = 20;

/** The options of each launcher that take the next word. */
const NPX_VALUE_OPTIONS = /^(?:-[^-]*[pw]|--(?:package|workspace|prefix|registry|cache|loglevel))$/;
const PNPM_VALUE_OPTIONS = /^(?:-[^-]*[CF]|--(?:dir|filter|filter-prod|loglevel|reporter|workspace-concurrency))$/;
/** The option of `env` whose value is split into the command it runs; `sudo -S` is another option. */
const SPLIT_STRING = /^(?:-[^-uCPa]*S|--split-string(?:=[\s\S]*)?)$/;
/** The options of `command` under which it prints where a program is, and runs none. */
const LOOKS_UP = /^-p*[vV]/;

/** The words from the program `words` start, none when they start no program, or null when there are too many launchers to unwrap, `rounds` of them unwrapped before. PURE. */
export function startedWords(words: readonly string[], rounds = 0): readonly string[] | null {
  const inner = unwrapped(words);
  if (inner === null) return isLookedUp(words) ? [] : fromProgram(words);
  return rounds < MAX_ROUNDS ? startedWords(inner, rounds + 1) : null;
}

/** Whether `command -v` or `-V` only prints where the program of `words` is. */
const isLookedUp = (words: readonly string[]): boolean => optionPlace(words, "command", LOOKS_UP) !== undefined;

/** Where the wrapper `wrapper` is given an option `option` matches, before the program of `words`. */
function optionPlace(words: readonly string[], wrapper: string, option: RegExp): number | undefined {
  const wrappers = wrappersBefore(words);
  return runPositions(words).find((at) => option.test(words[at]) && baseName(words[wrappers[at]] ?? "") === wrapper);
}

/** What one launcher of `words` runs, or null when they hold none. */
function unwrapped(words: readonly string[]): readonly string[] | null {
  if (isLookedUp(words)) return null;
  const split = optionPlace(words, "env", SPLIT_STRING);
  return split === undefined ? launched(words) : splitAt(words, split);
}

/** `words` from their program on, or none when no program is among them. */
function fromProgram(words: readonly string[]): readonly string[] {
  const program = programAt(words);
  return program === -1 ? [] : words.slice(program);
}

/** What `env` runs of `words` when its option at `at` splits a string: that string's words, then those after it. */
function splitAt(words: readonly string[], at: number): readonly string[] {
  const equals = words[at].indexOf("=");
  const value = equals === -1 ? (words[at + 1] ?? "") : words[at].slice(equals + 1);
  return ["env", ...value.split(/\s+/).filter((word) => word !== ""), ...words.slice(at + (equals === -1 ? 2 : 1))];
}

/** The words `npx` or `pnpm exec` runs, when the program of `words` is one of them, or else null. */
function launched(words: readonly string[]): readonly string[] | null {
  const [program = "", ...arguments_] = fromProgram(words);
  const name = baseName(program);
  if (name === "npx") return arguments_.slice(operandAt(arguments_, NPX_VALUE_OPTIONS));
  if (name !== "pnpm") return null;
  const subcommand = operandAt(arguments_, PNPM_VALUE_OPTIONS);
  if (arguments_[subcommand] !== "exec") return null;
  const executed = arguments_.slice(subcommand + 1);
  return executed.slice(operandAt(executed, PNPM_VALUE_OPTIONS));
}

/**
 * Where the first of `arguments_` that is neither an option nor the value of one stands, or their length.
 * @param arguments_ the words after a program
 * @param valued the options that take the next word
 */
export function operandAt(arguments_: readonly string[], valued: RegExp): number {
  let at = 0;
  while (at < arguments_.length && arguments_[at].startsWith("-")) at += valued.test(arguments_[at]) ? 2 : 1;
  return at;
}
