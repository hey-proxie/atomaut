/**
 * Which text of a command another shell runs as a script (HEY-299): what a shell or a program such as `ssh`, `su` or `eval` is handed as arguments, and what a shell reads as its input.
 *
 * @module
 */
import type { ShellCommand, ShellScript } from "./shell-syntax.ts";

/** Text a program is given to run as a script, and whether it runs it on another machine. */
export type Given = Readonly<{ text: string; remote: boolean }>;

/** A shell that runs its next argument, and the option that hands it one (`-c`, `-lc`, `-ce`). */
export const SHELL = /^(?:(?:\S*\/)?(?:ba|z|da|k|fi)?sh|\$\{?SHELL\}?)$/;
const SCRIPT_OPTION = /^-\w*c\w*$/;
export const GIT = /^(?:\S*\/)?git$/;
/** The words a command may open with before the one it runs. */
export const OPENERS: ReadonlySet<string> = new Set(["{", "!", "if", "then", "else", "elif", "do", "while", "until", "time"]);
/** The programs that run the command their later words name: a program is run where only these, their options and assignments stand before it. */
export const WRAPPERS: ReadonlySet<string> = new Set(["sudo", "doas", "env", "timeout", "nice", "nohup", "setsid", "exec", "command", "builtin", "xargs", "stdbuf", "ionice", "flock"]);
/** A wrapper's option whose value is the next word: one of the letters `short` at the end of its cluster, or one of the `long` names without a `=`. */
const valueOption = (short: string, long: string): RegExp => new RegExp(`^(?:-[^-${short}]*[${short}]|--(?:${long}))$`);
/** The options of each wrapper that take the next word; every other option of a wrapper leaves it to be read. */
const WRAPPER_VALUE_OPTIONS: Readonly<Record<string, RegExp>> = {
  sudo: valueOption("ughpCDRTrtU", "user|group|host|prompt|close-from|chdir|chroot|role|type|other-user|command-timeout"),
  doas: valueOption("aCu", ""),
  env: valueOption("uCSP", "unset|chdir|split-string"),
  timeout: valueOption("ks", "kill-after|signal"),
  nice: valueOption("n", "adjustment"),
  exec: valueOption("a", ""),
  xargs: valueOption("adEILnPsJRS", "arg-file|delimiter|max-args|max-procs|max-chars|process-slot-var"),
  stdbuf: valueOption("ioe", "input|output|error"),
  ionice: valueOption("cnpPu", "class|classdata|pid|pgid|uid"),
  flock: valueOption("wE", "timeout|wait|conflict-exit-code"),
};
/** The programs besides a shell that run what their input holds. */
const READS_INPUT = /^(?:ssh|su|runuser|source|\.|at|batch)$/;
/** The options of `ssh` whose value is the next word. */
const SSH_VALUE_OPTIONS = /^-[bcDEeFIiJLlmOopQRSWw]$/;
const COMMAND_OPTION = /^(?:-\w*c|--command)$/;

/** The script each program that runs what it is given runs out of its arguments, or an empty string when it runs none. */
const RUNNERS: Readonly<Record<string, (args: readonly string[]) => string>> = {
  eval: (args) => args.join(" "),
  trap: (args) => operands(args)[0] ?? "",
  ssh: (args) => operands(args, SSH_VALUE_OPTIONS).slice(1).join(" "),
  watch: (args) => operands(args, /^(?:-n|--interval)$/).join(" "),
  parallel: (args) => operands(args).join(" ").split(":::")[0],
  su: (args) => optionValue(args, COMMAND_OPTION),
  runuser: (args) => optionValue(args, COMMAND_OPTION),
  script: (args) => optionValue(args, COMMAND_OPTION),
  flock: (args) => optionValue(args, COMMAND_OPTION),
  env: (args) => optionValue(args, /^(?:-\w*S|--split-string)$/),
  "nix-shell": (args) => optionValue(args, /^(?:--run|--command)$/),
  tmux: (args) => phrases(args),
  herdr: (args) => phrases(args),
  xterm: (args) => phrases(args),
};

/** Those of `args` that are phrases, one to a line; a call written as separate words is read where it stands. */
const phrases = (args: readonly string[]): string => args.filter((arg) => /\s/.test(arg)).join("\n");

/** The scripts `words` hands a shell, or a program that runs what it is given, as arguments. */
export function handedScripts(words: readonly string[]): Given[] {
  const script = shellScriptOption(words);
  if (script !== null) return [{ text: script, remote: false }];
  return runPositions(words).flatMap((at) => runnerScripts(words.slice(at)));
}

/** What a shell among `words` is given by `-c`, or null. A shell counts wherever it stands before a `git`, as in `find -exec sh -c`. */
function shellScriptOption(words: readonly string[]): string | null {
  const git = words.findIndex((word) => GIT.test(word));
  const shell = words.findIndex((word, position) => SHELL.test(word) && (git === -1 || position < git));
  const option = shell === -1 ? -1 : words.findIndex((word, position) => position > shell && SCRIPT_OPTION.test(word));
  return option < 0 ? null : (operands(words.slice(option + 1), /^[-+][oO]$/)[0] ?? "");
}

function runnerScripts([program, ...args]: readonly string[]): Given[] {
  const name = baseName(program);
  const text = Object.hasOwn(RUNNERS, name) ? RUNNERS[name](args) : "";
  return text === "" ? [] : [{ text, remote: name === "ssh" }];
}

/** `args` from the first that is neither an option nor the value of one `takesValue` matches. */
function operands(args: readonly string[], takesValue?: RegExp): readonly string[] {
  let next = 0;
  while (next < args.length && args[next].startsWith("-")) next += takesValue?.test(args[next]) === true ? 2 : 1;
  return args.slice(next);
}

/** The places in `words` where a program may be run: each opener, assignment and wrapper with its options, up to and including the program they lead to. */
export function runPositions(words: readonly string[]): number[] {
  const end = programAt(words);
  return [...words.keys()].slice(0, end < 0 ? words.length : end + 1);
}

/** Where the program `words` run stands, after its openers, assignments and wrappers with their options, or -1 when none does. */
export function programAt(words: readonly string[]): number {
  return words.findIndex((word, at) => !leadsOn(word) && !isWrapperArgument(words, at));
}

/** Whether `word` is one a command may hold before the program it runs. */
const leadsOn = (word: string): boolean => WRAPPERS.has(baseName(word)) || OPENERS.has(word) || /^\w+\+?=/.test(word);

/** Whether the word at `at` of `words` is the nearest wrapper's before it: an option, its value, a duration or the file `flock` locks. */
function isWrapperArgument(words: readonly string[], at: number): boolean {
  const wrapper = words.slice(0, at).findLastIndex((word) => WRAPPERS.has(baseName(word)));
  if (wrapper === -1) return false;
  const name = baseName(words[wrapper]);
  const isValue = (previous: string): boolean => Object.hasOwn(WRAPPER_VALUE_OPTIONS, name) && WRAPPER_VALUE_OPTIONS[name].test(previous);
  const isOptions = (between: readonly string[]): boolean => between.every((word, index) => word.startsWith("-") || isValue(between[index - 1] ?? ""));
  return words[at].startsWith("-") || isValue(words[at - 1]) || /^[\d.]+[smhd]?$/.test(words[at]) || (name === "flock" && isOptions(words.slice(wrapper + 1, at)));
}

export const baseName = (word: string): string => word.slice(word.lastIndexOf("/") + 1);

/** The first of `words` run as one of the programs `named` matches, or -1. */
const runsAt = (words: readonly string[], named: RegExp): number => runPositions(words).find((at) => named.test(baseName(words[at]))) ?? -1;

/** The command of `script` furthest on that runs what is piped to it: every command before it may be what writes that. */
export function pipedReaderAt(script: ShellScript): number {
  return script.findLastIndex((step) => typeof step !== "string" && step.piped === true && readsInput(step.words));
}

/** The scripts `command`'s input gives a shell to run; `reader` is the shell further down a pipe, when there is one. */
export const fedScripts = (command: ShellCommand, reader: ShellCommand | undefined): Given[] => [
  ...heredocScripts(command),
  ...givenInput(command),
  ...(reader === undefined ? [] : asScripts(printedBy(command), reader)),
];

const asScripts = (texts: readonly string[], reader: ShellCommand): Given[] => texts.map((text) => ({ text, remote: runsSsh(reader.words) }));

/** The bodies of `command`'s heredocs that a shell on their line reads. */
function heredocScripts(command: ShellCommand): Given[] {
  return command.heredocs.flatMap(({ body, line }) => {
    const shells = line.filter(({ words }) => readsInput(words));
    return shells.length === 0 ? [] : [{ text: body, remote: shells.some(({ words }) => runsSsh(words)) }];
  });
}

/** What `command` runs of its here-strings, and of what its substitutions print: `bash -c "$(cat <<EOF ...)"`, `source <(echo ...)`. */
function givenInput(command: ShellCommand): Given[] {
  if (!runsItsText(command.words)) return [];
  const printed = command.substituted.flatMap(commandsOf).flatMap(printedBy);
  return asScripts([...command.hereStrings, ...printed], command);
}

/** Whether a command of `words` runs text it is given: its input, what `eval` joins, or a substitution in the place of the program. */
const runsItsText = (words: readonly string[]): boolean =>
  readsInput(words) || runsAt(words, /^eval$/) >= 0 || runPositions(words).some((at) => /^(?:\$\(|`)/.test(words[at]));

/** Whether a command of `words` runs what it reads as input. */
const readsInput = (words: readonly string[]): boolean => words.some((word) => SHELL.test(word)) || runsAt(words, READS_INPUT) >= 0 || isRootShell(words);

/** Whether `words` start a shell with `sudo -s` or `sudo -i`. */
const isRootShell = (words: readonly string[]): boolean => runsAt(words, /^sudo$/) >= 0 && words.some((word) => /^-[is]$/.test(word));

const runsSsh = (words: readonly string[]): boolean => runsAt(words, /^ssh$/) >= 0;

const commandsOf = (script: ShellScript): ShellCommand[] => script.filter((step): step is ShellCommand => typeof step !== "string");

/** What a command writes out, near enough to read as a script: what the `words` of an `echo` or a `printf` name, and the `heredocs` and `hereStrings` a `cat` is fed. */
function printedBy({ words, heredocs, hereStrings }: ShellCommand): string[] {
  const unread = heredocs.filter(({ line }) => !line.some((command) => readsInput(command.words)));
  const fed = runsAt(words, /^cat$/) < 0 ? [] : [...unread.map(({ body }) => body), ...hereStrings];
  return [...printedText(words), ...fed];
}

/** What an `echo` or a `printf` of `words` prints. */
function printedText(words: readonly string[]): string[] {
  const at = runsAt(words, /^(?:echo|printf)$/);
  if (at < 0) return [];
  const between = baseName(words[at]) === "printf" ? "\n" : " ";
  return [words.slice(at + 1).join(between).replaceAll("\\n", "\n")];
}

/** The scripts a `git` call of these `words` has git run: what its `subcommand` takes from its `args` (`submodule foreach`, `rebase --exec`, `bisect run`), and an alias that starts with `!`. */
export function gitScripts(subcommand: string, args: readonly string[], words: readonly string[]): Given[] {
  const aliases = words.flatMap((word) => /^alias\.[\w.-]+=!([\s\S]*)$/.exec(word)?.[1] ?? []);
  return [...aliases, subcommandScript(subcommand, args)].filter((text) => text !== "").map((text) => ({ text, remote: false }));
}

function subcommandScript(subcommand: string, args: readonly string[]): string {
  if (subcommand === "rebase") return optionValue(args, /^(?:-x|--exec)$/);
  if (subcommand === "submodule") return argumentsAfter(args, "foreach");
  return subcommand === "bisect" ? argumentsAfter(args, "run") : "";
}

/** The script the words after `verb` in `args` make: one word is shell text, and several are a program and its arguments. */
function argumentsAfter(args: readonly string[], verb: string): string {
  const at = args.indexOf(verb);
  const given = at === -1 ? [] : operands(args.slice(at + 1));
  return given.length < 2 ? (given[0] ?? "") : given.map((word) => `'${word.replaceAll("'", "'\\''")}'`).join(" ");
}

/** The value of the option of `args` that `option` matches, as the next word or after its `=`. */
function optionValue(args: readonly string[], option: RegExp): string {
  const at = args.findIndex((arg) => option.test(arg.split("=")[0]));
  if (at === -1) return "";
  const equals = args[at].indexOf("=");
  return equals === -1 ? (args[at + 1] ?? "") : args[at].slice(equals + 1);
}
