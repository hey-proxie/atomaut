/**
 * The worker eval's command line: its options and words, the refusals that name them, and the two runs a `compare` or a `bar` names.
 */
export const USAGE = [
  "usage: run-eval --set <name|file.json> [--only A11-1,...] [--model M] [--effort E] [--key <switch>=on|off] [--replace]  (each also as --flag=value)",
  "       run-eval compare --set <name|file.json> <A> <B>  (a run is a sha or its start, with @<switch>=on|off when it set a key)",
  "       run-eval bar --set <name|file.json> <off> <on>  (tickets.localReview off and on at one sha, against the epic's bar)",
].join("\n");

/** The options that take a value, and the one that takes none. */
const VALUED = new Set(["set", "only", "model", "effort", "key"]);
const FLAGS = new Set(["replace"]);

/** The options and the words a command line is taken into. */
type Taken = { options: Map<string, string>; words: string[] };

/** The set and the two runs a `compare` or a `bar` names. */
export type TwoRuns = { name: string; refs: [string, string] };

/**
 * The first line of an error's message, as a refusal names it. PURE.
 * @param error the thrown value
 */
export const firstLine = (error: unknown): string => String((error as Error)?.message ?? error).split("\n")[0];

/**
 * The set and the two runs a `compare` or a `bar` names, or why they are refused. PURE.
 * @param argv the command line's arguments
 * @param command the command's name, for its refusal
 */
export function twoRuns(argv: readonly string[], command: string): TwoRuns | string {
  const parsed = parseArgs(argv);
  if (typeof parsed === "string") return `REFUSED ${parsed}\n${USAGE}`;
  const { options, words } = parsed;
  if (words.length !== 2 || options.size !== 1) return `REFUSED: ${command} takes --set and two runs\n${USAGE}`;
  return { name: options.get("set") as string, refs: [words[0], words[1]] };
}

/**
 * The arguments: the options, and the words that are not options (a compare's two runs). Or a refusal. PURE.
 * @param argv the command line's arguments
 */
export function parseArgs(argv: readonly string[]): { options: Map<string, string>; words: string[] } | string {
  const into: Taken = { options: new Map<string, string>(), words: [] };
  let at = 0;
  let refusal: string | null = null;
  while (at < argv.length && refusal === null) {
    [at, refusal] = takeArgument(argv, at, into);
  }
  return refusal ?? (into.options.has("set") ? into : "--set is required");
}

/**
 * Takes the argument at `at`, a word, a flag or an option with its value, and says where the next one is. Returns that index and the refusal, or null.
 * @param argv the command line's arguments
 * @param at the index of the argument to take
 * @param into the options and the words taken so far
 */
function takeArgument(argv: readonly string[], at: number, into: Taken): [number, string | null] {
  const arg = argv[at];
  const found = /^--([a-z]+)(?:=(.*))?$/.exec(arg);
  if (found === null) return [at + 1, keepWord(into, arg)];
  if (FLAGS.has(found[1]) && found[2] === undefined) return [at + 1, keepOption(into, found[1], "")];
  if (!VALUED.has(found[1])) return [at + 1, `unknown or incomplete argument: ${arg}`];
  const value = found[2] ?? argv[at + 1];
  if (value === undefined) return [at + 1, `unknown or incomplete argument: ${arg}`];
  return [found[2] === undefined ? at + 2 : at + 1, keepOption(into, found[1], value)];
}

/**
 * Keeps a word that is not an option.
 * @param into the options and the words taken so far
 * @param word the argument that is not an option
 */
function keepWord(into: Taken, word: string): null {
  into.words.push(word);
  return null;
}

/**
 * Keeps an option with its value.
 * @param into the options and the words taken so far
 * @param name the option's name
 * @param value the option's value
 */
function keepOption(into: Taken, name: string, value: string): null {
  into.options.set(name, value);
  return null;
}

/**
 * Say why the command refuses, and return its exit code, 2.
 * @param err where the refusal is written
 * @param why the refusal's words
 */
export function refuse(err: (text: string) => void, why: string): number {
  err(`${why}\n`);
  return 2;
}
