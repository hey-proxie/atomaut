/**
 * Which text of a command another shell runs as a script (HEY-299): what a shell or a program such as `ssh`, `su` or `eval` is handed as arguments, and what a shell reads as its input.
 *
 * @module
 */
import { singleQuoted } from "../../lib/text/single-quoted.ts";
import { asOption, environmentSplit } from "./environment-split.ts";
import type { Given, OptionFinder, RunnerScript, ScriptReader } from "./shell-handoffs.types.ts";
import type { ShellCommand, ShellScript } from "./shell-script.types.ts";

/** A shell that runs its next argument, and the option that hands it one (`-c`, `-lc`, `-ce`). */
export const SHELL = /^(?:(?:\S*\/)?(?:ba|z|da|k|fi)?sh|\$\{?SHELL\}?)$/;
const SCRIPT_OPTION = /^-\w*c\w*$/;
export const GIT = /^(?:\S*\/)?git$/;
/** The words a command may open with before the one it runs. */
export const OPENERS: ReadonlySet<string> = new Set(["{", "!", "if", "then", "else", "elif", "do", "while", "until", "time"]);
/** The programs that run the command their later words name: a program is run where only these, their options and assignments stand before it. */
export const WRAPPERS: ReadonlySet<string> = new Set(["sudo", "doas", "env", "timeout", "nice", "nohup", "setsid", "exec", "command", "builtin", "xargs", "stdbuf", "ionice", "flock", "time"]);
/** A wrapper's option whose value is the next word: one of the letters `short` at the end of its cluster, or one of the `long` names without a `=`. */
const valueOption = (short: string, long: string): RegExp => new RegExp(`^(?:-[^-${short}]*[${short}]${long === "" ? "" : `|--(?:${long})`})$`);
/** The options of each wrapper that take the next word; every other option of a wrapper leaves it to be read. */
const WRAPPER_VALUE_OPTIONS: Readonly<Record<string, RegExp>> = {
  sudo: valueOption("ughpCDRTrtU", "user|group|host|prompt|close-from|chdir|chroot|role|type|other-user|command-timeout"),
  doas: valueOption("aCu", ""),
  env: valueOption("uCSPaf", "unset|chdir|split-string|argv0|file"),
  timeout: valueOption("ks", "kill-after|signal"),
  nice: valueOption("n", "adjustment"),
  exec: valueOption("a", ""),
  xargs: valueOption("adEILnPsJRS", "arg-file|delimiter|max-args|max-procs|max-chars|process-slot-var"),
  stdbuf: valueOption("ioe", "input|output|error"),
  ionice: valueOption("cnpPu", "class|classdata|pid|pgid|uid"),
  flock: valueOption("wE", "timeout|wait|conflict-exit-code"),
  time: valueOption("fo", "format|output"),
};
/** The programs besides a shell that run what their input holds. */
const READS_INPUT = /^(?:ssh|su|runuser|source|\.|at|batch)$/;
/** The options of `ssh` whose value is the next word. */
const SSH_VALUE_OPTIONS = /^-[bcDEeFIiJLlmOopQRSWw]$/;
const COMMAND_OPTION = /^(?:-\w*c|--command)$/;

/** The script each program that runs all or most of what it is given runs out of its arguments, or an empty string when it runs none. */
const RUNNERS: Readonly<Record<string, RunnerScript>> = {
  eval: (arguments_) => arguments_.join(" "),
  trap: (arguments_) => operands(arguments_)[0] ?? "",
  ssh: (arguments_) => operands(arguments_, SSH_VALUE_OPTIONS).slice(1).join(" "),
  watch: (arguments_) => operands(arguments_, /^(?:-n|--interval)$/).join(" "),
  parallel: (arguments_) => operands(arguments_).join(" ").split(":::", 1)[0],
  tmux: (arguments_) => phrases(arguments_),
  herdr: (arguments_) => phrases(arguments_),
  xterm: (arguments_) => phrases(arguments_),
};
/** The programs that run the value of one option, and that option. */
const OPTION_RUNNERS: Readonly<Record<string, RegExp>> = {
  su: COMMAND_OPTION,
  runuser: COMMAND_OPTION,
  script: COMMAND_OPTION,
  flock: COMMAND_OPTION,
  "nix-shell": /^(?:--run|--command)$/,
};

/**
 * Those of `args` that are phrases, one to a line; a call written as separate words is read where it stands.
 * @param arguments_ the arguments a program is given
 */
const phrases = (arguments_: readonly string[]): string => arguments_.filter((argument) => /\s/.test(argument)).join("\n");

/** Whether {@link handedScripts} of `words` hands on any script, building no more than the first. */
export const doesHandOn = (words: readonly string[]): boolean => handedScripts(words).next().done !== true;

/**
 * The scripts `words` hands a shell, or a program that runs what it is given, as arguments. Each is built only when it is asked for: there is one for each runner in the command, each up to as long as the
 * command, and no reader reads them all (HEY-564).
 */
export function* handedScripts(words: readonly string[]): Generator<Given, void, undefined> {
  const script = shellScriptOption(words);
  if (script === null) yield* runnerScripts(words);
  else yield { text: script, remote: false };
}

/** What a shell among `words` is given by `-c`, or null. A shell counts wherever it stands before a `git`, as in `find -exec sh -c`. */
function shellScriptOption(words: readonly string[]): string | null {
  const git = words.findIndex((word) => GIT.test(word));
  const shell = words.findIndex((word, position) => SHELL.test(word) && (git === -1 || position < git));
  const option = shell === -1 ? -1 : words.findIndex((word, position) => position > shell && SCRIPT_OPTION.test(word));
  return option < 0 ? null : (operands(words.slice(option + 1), /^[-+][oO]$/)[0] ?? "");
}

/**
 * The scripts the programs run in `words` are handed. The rest of the command is copied only for a program that reads all of it, and an option is looked for once from every place, so a long chain of wrappers
 * does not stall the hook (HEY-539). An option that several of them lead to hands its script on once.
 */
function* runnerScripts(words: readonly string[]): Generator<Given, void, undefined> {
  const scriptAt = scriptReader(words);
  const wrappers = wrappersBefore(words);
  const split = environmentSplit(words, runPositions(words.map(asOption)), (at) => baseName(words[wrappers[at]] ?? ""));
  for (const at of runPositions(words)) if (at < split.at) yield* givenBy(scriptAt(at));
  for (const given of split.given) yield* givenBy(given);
}

/** Reads the script the program at a place of `words` is handed, with no text when it is handed none. */
function scriptReader(words: readonly string[]): ScriptReader {
  const nextOption = optionFinder(words);
  const handedOptions = new Set<number>();
  return (at) => {
    const name = baseName(words[at]);
    if (Object.hasOwn(RUNNERS, name)) return { text: RUNNERS[name](words.slice(at + 1)), remote: name === "ssh" };
    const option = Object.hasOwn(OPTION_RUNNERS, name) ? nextOption(OPTION_RUNNERS[name], at + 1) : -1;
    if (option === -1 || handedOptions.has(option)) return { text: "", remote: false };
    handedOptions.add(option);
    return { text: valueAt(words, option), remote: false };
  };
}

/** What `given` hands on: nothing when it has no text. */
const givenBy = (given: Given): Given[] => (given.text === "" ? [] : [given]);

/** Finds, for an option and a place in `words`, where the option first stands from there on, or -1. Each option's places are read once, from the end backwards. */
function optionFinder(words: readonly string[]): OptionFinder {
  const found = new Map<RegExp, number[]>();
  return (option, from) => {
    let next = found.get(option);
    if (next === undefined) found.set(option, (next = nextPlaces(words, option)));
    return next[from] ?? -1;
  };
}

/** For each place in `words`, where `option` first stands from there on, or -1. */
function nextPlaces(words: readonly string[], option: RegExp): number[] {
  const next: number[] = [];
  let nearest = -1;
  for (let at = words.length - 1; at >= 0; at -= 1) {
    if (isOption(words[at], option)) nearest = at;
    next[at] = nearest;
  }
  return next;
}

const isOption = (word: string, option: RegExp): boolean => option.test(word.split("=", 1)[0]);

/** The value of the option at `at` of `words`: what follows its `=`, or the next word. */
function valueAt(words: readonly string[], at: number): string {
  const equals = words[at].indexOf("=");
  return equals === -1 ? (words[at + 1] ?? "") : words[at].slice(equals + 1);
}

/**
 * `args` from the first that is neither an option nor the value of one `takesValue` matches.
 * @param arguments_ the arguments, the options among them first
 * @param takesValue the options that take the next word as their value
 */
function operands(arguments_: readonly string[], takesValue?: RegExp): readonly string[] {
  let next = 0;
  while (next < arguments_.length && arguments_[next].startsWith("-")) next += takesValue?.test(arguments_[next]) === true ? 2 : 1;
  return arguments_.slice(next);
}

/** The places in `words` where a program may be run: each opener, assignment and wrapper with its options, up to and including the program they lead to. */
export function runPositions(words: readonly string[]): number[] {
  const end = programAt(words);
  return words.keys().toArray().slice(0, end < 0 ? words.length : end + 1);
}

/** Where the program `words` run stands, after its openers, assignments and wrappers with their options, or -1 when none does. */
export function programAt(words: readonly string[]): number {
  const wrappers = wrappersBefore(words);
  return words.findIndex((word, at) => !doesLeadOn(word) && !isWrapperArgument(words, at, wrappers[at]));
}

/** Whether `word` is one a command may hold before the program it runs. */
const doesLeadOn = (word: string): boolean => WRAPPERS.has(baseName(word)) || OPENERS.has(word) || /^\w+\+?=/.test(word);

/** The wrappers whose first operand is theirs, however it is written: `timeout` takes its duration there, and `flock` the file it locks. */
const TAKES_AN_OPERAND = /^(?:flock|timeout)$/;

/** Whether the word at `at` of `words` is the `wrapper`'s, the nearest before it: an option, its value, a duration or its operand. */
function isWrapperArgument(words: readonly string[], at: number, wrapper: number): boolean {
  if (wrapper === -1) return false;
  const name = baseName(words[wrapper]);
  const isValue = (previous: string): boolean => doesTakeValue(name, previous);
  const isOptions = (between: readonly string[]): boolean => between.every((word, index) => word.startsWith("-") || isValue(between[index - 1] ?? ""));
  return words[at].startsWith("-") || isValue(words[at - 1]) || /^[\d.]+[smhd]?$/.test(words[at]) || (TAKES_AN_OPERAND.test(name) && isOptions(words.slice(wrapper + 1, at)));
}

/** For each place in `words`, where the nearest wrapper before it stands, or -1. Read in one pass, so a long chain does not stall the hook. */
export function wrappersBefore(words: readonly string[]): number[] {
  const before = [-1];
  for (let at = 1; at < words.length; at += 1) before.push(nearestWrapper(words, at - 1, before[at - 1]));
  return before;
}

/** Where the nearest wrapper stands once the word of `words` at `at` is read, `previous` being the one before it: a word `previous`'s option takes as its value, as in `sudo -u time`, is none. */
function nearestWrapper(words: readonly string[], at: number, previous: number): number {
  if (!WRAPPERS.has(baseName(words[at])) || /^-|^\w+\+?=/.test(words[at])) return previous;
  const isValue = previous !== -1 && doesTakeValue(baseName(words[previous]), words[at - 1]);
  return isValue ? previous : at;
}

/** Whether `option` of the wrapper `name` takes the next word as its value. */
export const doesTakeValue = (name: string, option: string): boolean => Object.hasOwn(WRAPPER_VALUE_OPTIONS, name) && WRAPPER_VALUE_OPTIONS[name].test(option);

export const baseName = (word: string): string => word.slice(word.lastIndexOf("/") + 1);

/** The first of `words` run as one of the programs `named` matches, or -1. */
const runsAt = (words: readonly string[], named: RegExp): number => runPositions(words).find((at) => named.test(baseName(words[at]))) ?? -1;

/** The command of `script` furthest on that runs what is piped to it: every command before it may be what writes that. */
export function pipedReaderAt(script: ShellScript): number {
  return script.findLastIndex((step) => typeof step !== "string" && step.piped === true && doesReadInput(step.words));
}

/** The scripts `command`'s input gives a shell to run; `reader` is the shell further down a pipe, when there is one. */
export const fedScripts = (command: ShellCommand, reader: ShellCommand | undefined): Given[] => [
  ...heredocScripts(command),
  ...givenInput(command),
  ...(reader === undefined ? [] : asScripts(printedBy(command), reader)),
];

const asScripts = (texts: readonly string[], reader: ShellCommand): Given[] => texts.map((text) => ({ text, remote: doesRunSsh(reader.words) }));

/** The bodies of `command`'s heredocs that a shell on their line reads. */
function heredocScripts(command: ShellCommand): Given[] {
  return command.heredocs.flatMap(({ body, line }) => {
    const shells = line.filter(({ words }) => doesReadInput(words));
    return shells.length === 0 ? [] : { text: body, remote: shells.every(({ words }) => doesRunSsh(words)) };
  });
}

/** What `command` runs of its here-strings, and of what its substitutions print: `bash -c "$(cat <<EOF ...)"`, `source <(echo ...)`. */
function givenInput(command: ShellCommand): Given[] {
  if (!doesRunItsText(command.words)) return [];
  const printed = command.substituted.flatMap(commandsOf).flatMap(printedBy);
  return asScripts([...command.hereStrings, ...printed], command);
}

/** Whether a command of `words` runs text it is given: its input, what `eval` joins, or a substitution in the place of the program. */
const doesRunItsText = (words: readonly string[]): boolean =>
  doesReadInput(words) || runsAt(words, /^eval$/) >= 0 || runPositions(words).some((at) => /^(?:\$\(|`)/.test(words[at]));

/** Whether a command of `words` runs what it reads as input. */
const doesReadInput = (words: readonly string[]): boolean => words.some((word) => SHELL.test(word)) || runsAt(words, READS_INPUT) >= 0 || isRootShell(words);

/** Whether `words` start a shell with `sudo -s` or `sudo -i`. */
const isRootShell = (words: readonly string[]): boolean => runsAt(words, /^sudo$/) >= 0 && words.some((word) => /^-[is]$/.test(word));

const doesRunSsh = (words: readonly string[]): boolean => runsAt(words, /^ssh$/) >= 0;

const commandsOf = (script: ShellScript): ShellCommand[] => script.filter((step): step is ShellCommand => typeof step !== "string");

/** What a command writes out, near enough to read as a script: what the `words` of an `echo` or a `printf` name, and the `heredocs` and `hereStrings` a `cat` is fed. */
function printedBy({ words, heredocs, hereStrings }: ShellCommand): string[] {
  const unread = heredocs.filter(({ line }) => line.every((command) => !doesReadInput(command.words)));
  const fed = runsAt(words, /^cat$/) < 0 ? [] : [...unread.map(({ body }) => body), ...hereStrings];
  return [...printedText(words), ...fed];
}

/** What an `echo` or a `printf` of `words` prints. */
function printedText(words: readonly string[]): string[] {
  const at = runsAt(words, /^(?:echo|printf)$/);
  if (at < 0) return [];
  const between = baseName(words[at]) === "printf" ? "\n" : " ";
  return [words.slice(at + 1).join(between).replaceAll(String.raw`\n`, "\n")];
}

/**
 * The scripts a `git` call of these `words` has git run: what its `subcommand` takes from its `args` (`submodule foreach`, `rebase --exec`, `bisect run`), and an alias that starts with `!`.
 * @param subcommand the git subcommand
 * @param arguments_ the arguments after it
 * @param words all the words of the git call
 */
export function gitScripts(subcommand: string, arguments_: readonly string[], words: readonly string[]): Given[] {
  const aliases = words.flatMap((word) => /^alias\.[\w.-]+=!([\s\S]*)$/.exec(word)?.[1] ?? []);
  return [...aliases, subcommandScript(subcommand, arguments_)].filter((text) => text !== "").map((text) => ({ text, remote: false }));
}

function subcommandScript(subcommand: string, arguments_: readonly string[]): string {
  if (subcommand === "rebase") return optionValue(arguments_, /^(?:-x|--exec)$/);
  if (subcommand === "submodule") return argumentsAfter(arguments_, "foreach");
  return subcommand === "bisect" ? argumentsAfter(arguments_, "run") : "";
}

/**
 * The script the words after `verb` in `args` make: one word is shell text, and several are a program and its arguments.
 * @param arguments_ the words after the verb, as the program is given them
 * @param verb the word the script follows
 */
function argumentsAfter(arguments_: readonly string[], verb: string): string {
  const at = arguments_.indexOf(verb);
  const given = at === -1 ? [] : operands(arguments_.slice(at + 1));
  return given.length < 2 ? (given[0] ?? "") : given.map(singleQuoted).join(" ");
}

/**
 * The value of the option of `args` that `option` matches, as the next word or after its `=`.
 * @param arguments_ the words of the program, options among them
 * @param option the option to find
 */
function optionValue(arguments_: readonly string[], option: RegExp): string {
  const at = arguments_.findIndex((argument) => isOption(argument, option));
  return at === -1 ? "" : valueAt(arguments_, at);
}
