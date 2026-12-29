/**
 * A RUN OF A FEW NAMED TEST FILES IS NO SUITE (HEY-552): it takes no slot and waits for no suite's turn, only for the cores of its own run. HEY-547's worker ran one file 400 times and queued for a slot each time.
 *
 * IT IS AN `rstest run` whose every word, past the options read here, is a test file that exists, 1 to {@link MOST_NAMED_FILES} of them, none a host or page test, which load the machine on purpose or start browsers.
 * ANYTHING ELSE IS A SUITE, an option not read here included: a word that might be its value must not be taken for a file.
 *
 * EVERY SUITE LOADS THIS, so it imports nothing of the jobserver.
 */
import { basename, resolve } from "node:path";

import type { NamedFilesSeams } from "./named-files.types.ts";
import { isThere } from "./suite-slot-record.ts";

/** A leased whole run on 16 cores starts 4 test workers, so up to 4 files are no wider than one suite's pool. */
export const MOST_NAMED_FILES = 4;

/** The options of `rstest run` that take the word after them, and may also be written `--name=value`. */
const VALUED = new Set(["--config", "-c", "--testNamePattern", "-t", "--project", "--reporter"]);
const RSTEST = /^rstest(?:\.js)?$/;
const TEST_FILE = /\.test\.[cm]?[jt]sx?$/;
const HEAVY = /\.(?:host|page)\.test\./;

/** Whether `argv` is a run of a few named test files, whose paths are read from `cwd` by `exists`. */
export function isNamedFilesRun(argv: readonly string[], { cwd = process.cwd(), exists = isThere }: NamedFilesSeams = {}): boolean {
  if (!isRstestRun(argv)) return false;
  const files = filesOf(argv.slice(rstestAt(argv) + 2));
  if (files === null || files.length === 0 || files.length > MOST_NAMED_FILES) return false;
  return files.every((file) => TEST_FILE.test(file) && !HEAVY.test(file) && exists(resolve(cwd, file)));
}

/** Whether `argv` is an `rstest run`, of whatever files. PURE. */
export function isRstestRun(argv: readonly string[]): boolean {
  const at = rstestAt(argv);
  return at !== -1 && argv[at + 1] === "run";
}

/** Where `rstest` stands in `argv`: the program itself, or the script that `node` runs; -1 when it is neither. PURE. */
function rstestAt(argv: readonly string[]): number {
  const [program = "", script = ""] = argv;
  if (RSTEST.test(basename(program))) return 0;
  return basename(program).startsWith("node") && RSTEST.test(basename(script)) ? 1 : -1;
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
