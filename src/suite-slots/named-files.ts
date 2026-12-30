/**
 * WHICH `rstest` COMMAND LINES RUN TESTS ONCE, with the word `run` or without (HEY-599), and which of those name a few test files and so are no suite (HEY-552): such a run takes no slot and waits for no
 * suite's turn, only for the cores of its own run. HEY-547's worker ran one file 400 times and queued for a slot each time.
 *
 * NAMED FILES are a one-shot run whose every word, past the options read here, is a test file that exists, 1 to {@link MOST_NAMED_FILES} of them, none a host or page test, which load the machine on purpose or start browsers.
 * ANYTHING ELSE IS A SUITE, an option not read here included: a word that might be its value must not be taken for a file.
 *
 * THE COMMAND LINE IS READ by a short rule after rstest 0.12.6, not a copy of its option table, which would go stale: of an option it does not know, it can take a filter or a value spelled like a verb for the verb.
 *
 * EVERY SUITE LOADS THIS, so it imports nothing of the jobserver.
 */
import { basename, resolve } from "node:path";

import type { NamedFilesSeams } from "./named-files.types.ts";
import { isThere } from "./suite-slot-record.ts";

/** A leased whole run on 16 cores starts 4 test workers, so up to 4 files are no wider than one suite's pool. */
export const MOST_NAMED_FILES = 4;

/** The options of `rstest run` that take the word after them, and may also be written `--name=value`, which a run of named files may carry. */
const VALUED = new Set(["--config", "-c", "--testNamePattern", "-t", "--project", "--reporter"]);
/** The options that take the next word, whatever it says, where the verb is looked for. `--reporters` is rstest's other name for `--reporter`. */
const TAKES_NEXT = new Set([...VALUED, "--reporters"]);
/** The words rstest takes for a verb; any other first word is a filter. One string, since an array that opens with the first two is a `gh` call to the call scan. */
const VERBS = new Set("run watch list merge-reports init".split(" "));
/** The long spellings of the watch option, its negation included. */
const LONG_WATCH = /^--(?:no-)?watch(?:=|$)/;
/** `-w`, alone or in a group of short options. */
const SHORT_WATCH = /^-[a-zA-Z]*w[a-zA-Z]*(?:=|$)/;
/** A watch option that says no by itself. */
const WATCH_OFF = /^--no-watch$|=false$/;
const RSTEST = /^rstest(?:\.js)?$/;
const TEST_FILE = /\.test\.[cm]?[jt]sx?$/;
const HEAVY = /\.(?:host|page)\.test\./;

/** Whether `argv` is a run of a few named test files, whose paths are read from `cwd` by `exists`. */
export function isNamedFilesRun(argv: readonly string[], { cwd = process.cwd(), exists = isThere }: NamedFilesSeams = {}): boolean {
  const words = oneShotWords(argv);
  const files = words === null ? null : filesOf(words);
  if (files === null || files.length === 0 || files.length > MOST_NAMED_FILES) return false;
  return files.every((file) => TEST_FILE.test(file) && !HEAVY.test(file) && exists(resolve(cwd, file)));
}

/** Whether `argv` is an rstest run that runs tests once, of whatever files: `rstest run`, or rstest with no verb that does not watch. PURE. */
export function isRstestRun(argv: readonly string[]): boolean {
  return oneShotWords(argv) !== null;
}

/** The words of a one-shot run without its verb; null when `argv` is not rstest, or watches, lists or runs no test. PURE. */
function oneShotWords(argv: readonly string[]): string[] | null {
  const at = rstestAt(argv);
  if (at === -1) return null;
  const words = argv.slice(at + 1);
  const end = words.indexOf("--");
  const read = end === -1 ? words : words.slice(0, end);
  const verb = verbAt(read);
  if (verb === null) return isWatching(read) ? null : words;
  return words[verb] === "run" ? words.toSpliced(verb, 1) : null;
}

/** Where `rstest` stands in `argv`: the program itself, or the script that `node` runs; -1 when it is neither. PURE. */
function rstestAt(argv: readonly string[]): number {
  const [program = "", script = ""] = argv;
  if (RSTEST.test(basename(program))) return 0;
  return basename(program).startsWith("node") && RSTEST.test(basename(script)) ? 1 : -1;
}

/** Where the verb stands in `words`: the first word that is no option and no option's value, if it is a verb. PURE. */
function verbAt(words: readonly string[]): number | null {
  let at = 0;
  while (words[at]?.startsWith("-")) at += wordsTaken(words[at], words[at + 1]);
  return VERBS.has(words[at] ?? "") ? at : null;
}

/** How many words `option` takes, itself and `next` when that is its value. No verb knows the watch option, so a verb after it is a filter. After an option not listed, a verb is taken for the verb. PURE. */
function wordsTaken(option: string, next = ""): 1 | 2 {
  if (TAKES_NEXT.has(option)) return 2;
  const isVerbNext = VERBS.has(next) && !isWatchOption(option);
  return isVerbNext || option.includes("=") || next.startsWith("-") ? 1 : 2;
}

const isWatchOption = (word: string): boolean => LONG_WATCH.test(word) || SHORT_WATCH.test(word);

/** Whether `words`, which hold no verb, ask rstest to watch. Of its two spellings, long and short, the one written first decides, and of that one the last written (probed on 0.12.6, which also watches on `--no-watch --watch=false`, not read here). PURE. */
function isWatching(words: readonly string[]): boolean {
  const first = words.find(isWatchOption);
  if (first === undefined) return false;
  const spelling = LONG_WATCH.test(first) ? LONG_WATCH : SHORT_WATCH;
  const at = words.findLastIndex((word) => spelling.test(word));
  return !WATCH_OFF.test(words[at]) && words[at + 1] !== "false";
}

/** The words of `words` that are no option read here and no value of one; null when an option that is not read here is among them. PURE. */
function filesOf(words: readonly string[]): string[] | null {
  const files: string[] = [];
  for (let at = 0; at < words.length; at += 1) {
    const word = words[at];
    if (VALUED.has(word)) at += 1;
    else if (!word.startsWith("-")) files.push(word);
    else if (!VALUED.has(word.split("=", 1)[0])) return null;
  }
  return files;
}
