// @ts-check
/**
 * The commands known to run one process at a time (HEY-434): a `budget run` of one that names no amount is given one core. PURE.
 *
 * WHEN IN DOUBT A COMMAND IS UNKNOWN, and is given what any other is: a shell, a script, a package script and a wrapper option that is not read here.
 */
import { basename } from "node:path";

import type { KnownCommand, Wrapper, WrapperOptions } from "./one-process.types.ts";

const TIMEOUT_OPTIONS: WrapperOptions = { flags: ["--foreground", "--preserve-status", "-v"], valued: ["-s", "-k"], attached: /^--(?:signal|kill-after)=/ };
const NICE_OPTIONS: WrapperOptions = { valued: ["-n"], attached: /^(?:-\d+|--adjustment=-?\d+)$/ };
const IONICE_OPTIONS: WrapperOptions = { valued: ["-c", "-n"], attached: /^-[cn]\d+$/ };
const ENV_OPTIONS: WrapperOptions = { flags: ["-i"], valued: ["-u", "-C"] };
const ASSIGNMENT = /^[A-Za-z_]\w*=/;

/** The command `env` starts with `words`: past its options and its assignments. PURE. */
function pastAssignments(words: readonly string[]): readonly string[] | null {
  const rest = pastOptions(words, ENV_OPTIONS);
  if (rest === null) return null;
  const first = rest.findIndex((word) => !ASSIGNMENT.test(word));
  return first === -1 ? null : rest.slice(first);
}

/** The programs that start another, which a command is read through. */
const WRAPPERS: Readonly<Record<string, Wrapper>> = {
  timeout: (words) => pastOptions(words, TIMEOUT_OPTIONS)?.slice(1) ?? null,
  nice: (words) => pastOptions(words, NICE_OPTIONS),
  ionice: (words) => pastOptions(words, IONICE_OPTIONS),
  env: pastAssignments,
  nohup: (words) => pastOptions(words, {}),
  npx: (words) => pastOptions(words, {}),
};

/** The wrappers that say how long or how gently a command runs, and change nothing of what it takes. */
const TIMING_WRAPPERS = new Set(["timeout", "nice", "ionice", "nohup"]);

/** The command of `argv` past the {@link TIMING_WRAPPERS} in front of it; one whose options are not read here is left in front. PURE. */
export function pastTimingWrappers(argv: readonly string[]): readonly string[] {
  const [path, ...words] = argv;
  const program = path === undefined ? "" : basename(path);
  const inner = TIMING_WRAPPERS.has(program) ? WRAPPERS[program]!(words) : null;
  return inner === null || inner.length === 0 ? argv : pastTimingWrappers(inner);
}

/** The words of `words` after the options that lead them, each one of the `flags`, one of the `valued` with its value, or one that looks `attached`; null when one that leads them is none of these. PURE. */
export function pastOptions(words: readonly string[], { flags = [], valued = [], attached }: WrapperOptions): readonly string[] | null {
  let at = 0;
  while (words[at]?.startsWith("-") === true) {
    const option = words[at]!;
    if (valued.includes(option)) at += 2;
    else if (flags.includes(option) || attached?.test(option) === true) at += 1;
    else return null;
  }
  return words.slice(at);
}

/** Python's options that may stand before `-m`: those of one word, and those that take the next. */
const PYTHON_FLAGS = new Set(["-u", "-B"]);
const PYTHON_VALUED = new Set(["-W", "-X"]);

/** `python -m unittest`: `program` is the interpreter under any of its names, and `words` what it is given. PURE. */
const pythonUnittest: KnownCommand = (program, words) => {
  if (!/^python(?:3(?:\.\d+)?)?$/.test(program)) return null;
  let at = 0;
  while (PYTHON_FLAGS.has(words[at]!) || PYTHON_VALUED.has(words[at]!)) at += PYTHON_VALUED.has(words[at]!) ? 2 : 1;
  return words[at] === "-m" && words[at + 1] === "unittest" ? `${program} -m unittest` : null;
};

/** Node's options that take the next word, which is then not the first file. */
const NODE_VALUED = new Set(["--import", "--require", "-r", "--loader", "--env-file", "-C", "--conditions", "--test-name-pattern", "--test-reporter", "--test-reporter-destination", "--test-concurrency"]);

/** Whether no `--test-concurrency` anywhere among `words` says other than one: an option not read here may hide a later one from {@link nodeOptions}. PURE. */
const isNeverWider = (words: readonly string[]): boolean =>
  words.every((word, at) => !word.startsWith("--test-concurrency") || word === "--test-concurrency=1" || (word === "--test-concurrency" && words[at + 1] === "1"));

/** `node --test` held to one test file at a time: the `program` `node`, with both among its own `words`. PURE. */
const nodeTest: KnownCommand = (program, words) => {
  if (program !== "node") return null;
  const options = nodeOptions(words);
  const isHeldToOne = options.includes("--test-concurrency=1") && isNeverWider(words);
  return isHeldToOne && options.includes("--test") ? "node --test --test-concurrency=1" : null;
};

/** Node's own options among `words`, those before the first file: each as `name=value` when it takes the next word. PURE. */
export function nodeOptions(words: readonly string[]): readonly string[] {
  const options: string[] = [];
  for (let at = 0; words[at]?.startsWith("-") === true && words[at] !== "--"; at++) {
    const option = words[at]!;
    options.push(NODE_VALUED.has(option) ? `${option}=${words[++at] ?? ""}` : option);
  }
  return options;
}

/** The options that may stand before pnpm's verb, those that name where it runs. One that is none of these leaves the command unknown. */
export const PNPM_OPTIONS: WrapperOptions = { valued: ["--dir", "-C", "--filter", "-F"], attached: /^--(?:dir|filter)=/ };

/** `pnpm install`, under either of its names: the `program` `pnpm`, whose verb among `words` is that. PURE. */
const pnpmInstall: KnownCommand = (program, words) => {
  if (program !== "pnpm") return null;
  const verb = pastOptions(words, PNPM_OPTIONS)?.[0];
  return verb === "i" || verb === "install" ? "pnpm install" : null;
};

/** The TypeScript compiler, the `program` `tsc`. PURE. */
const typescriptCompiler: KnownCommand = (program) => (program === "tsc" ? "tsc" : null);

/** THE LIST of the commands known to run one process at a time. */
const KNOWN_COMMANDS: readonly KnownCommand[] = [pythonUnittest, nodeTest, pnpmInstall, typescriptCompiler];

/** The words that name the command of `argv`, read through what stands in front of it, when it is known to run one process at a time; else null. PURE. */
export function oneProcessCommand(argv: readonly string[]): string | null {
  const [path, ...words] = argv;
  if (path === undefined) return null;
  const program = basename(path);
  const wrapper = wrapperOf(program, words);
  if (wrapper !== undefined) return startedCommand(wrapper(words));
  for (const known of KNOWN_COMMANDS) {
    const named = known(program, words);
    if (named !== null) return named;
  }
  return null;
}

/** The command of `argv` past every wrapper in front of it, or null when a wrapper does not read what follows it. PURE. */
export function pastWrappers(argv: readonly string[]): readonly string[] | null {
  const [path, ...words] = argv;
  const wrapper = path === undefined ? undefined : wrapperOf(basename(path), words);
  if (wrapper === undefined) return argv;
  const inner = wrapper(words);
  return inner === null ? null : pastWrappers(inner);
}

/** {@link oneProcessCommand} of `inner`, the words a wrapper starts, or null when the wrapper does not read them. PURE. */
const startedCommand = (inner: readonly string[] | null): string | null => (inner === null ? null : oneProcessCommand(inner));

/** How `program` reads the command it starts from `words`, when it is a wrapper; undefined for a program that is none. PURE. */
function wrapperOf(program: string, words: readonly string[]): Wrapper | undefined {
  if (program === "pnpm" && words[0] === "exec") return (all) => pastOptions(all.slice(1), {});
  return Object.hasOwn(WRAPPERS, program) ? WRAPPERS[program] : undefined;
}
