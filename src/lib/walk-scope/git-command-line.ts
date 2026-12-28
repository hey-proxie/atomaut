/**
 * How a git command line is read for the walk it may do: which options bound nothing away, and which pathspecs bound what a subcommand reads.
 */
import { resolve } from "node:path";

import type { GitOption, LeadingGitOptions } from "./git-command-line.types.ts";

/**
 * Options whose value is the NEXT argument, so the value is skipped. Unskipped, `git -c core.quotepath=off ls-files scripts` reads its subcommand as `core.quotepath=off`, which is unknown and so the whole repository: that fails closed, but it fails a declaration that was right.
 */
const GIT_OPTION_WITH_VALUE = new Set(["-C", "-c", "--git-dir", "--work-tree", "--namespace", "--config-env"]);

/**
 * The options known to bound nothing away, not a list of the dangerous ones: a list of the dangerous misses one, and `--exclude-standard` reads the root `.gitignore` while `--no-index` reads the filesystem. A valued option takes a pattern or a number, never a path, so its value is skipped.
 */
const BOUNDED_OPTIONS = {
  "ls-files": {
    flags: new Set(["--cached", "--stage", "--full-name", "--deduplicate", "--error-unmatch", "--eol", "--debug",
      "--sparse", "--others", "--modified", "--deleted", "--unmerged", "--killed", "--directory",
      "--no-empty-directory", "--resolve-undo"]),
    short: "zcstvfomduk",
    inline: ["--format=", "--abbrev"],
    valued: new Set<string>(),
  },
  grep: {
    flags: new Set(["--cached", "--name-only", "--files-with-matches", "--files-without-match", "--count",
      "--ignore-case", "--word-regexp", "--invert-match", "--extended-regexp", "--fixed-strings", "--perl-regexp",
      "--basic-regexp", "--quiet", "--null", "--full-name", "--line-number", "--column", "--no-color", "--heading",
      "--break", "--only-matching", "--all-match", "--and", "--or", "--not", "--text"]),
    short: "lLnciwvEFPGqzhHIoa",
    inline: ["--max-count=", "--max-depth=", "--context=", "--after-context=", "--before-context=", "--threads="],
    valued: new Set(["-e", "-m", "--max-count", "-A", "-B", "-C", "--after-context", "--before-context",
      "--context", "--max-depth", "--threads"]),
  },
};

const boundsNothingAway = (known: typeof BOUNDED_OPTIONS["grep"], option: string) => known.flags.has(option)
  || known.inline.some((prefix) => option.startsWith(prefix))
  || (/^-[A-Za-z]+$/.test(option) && [...option.slice(1)].every((letter) => known.short.includes(letter)));

/**
 * The pathspecs a tree-reading subcommand was bounded to, or null when nothing trustworthy bounds it.
 * `ls-files` takes pathspecs anywhere, but `grep`'s first operand is its PATTERN, so only what follows `--` is a path: `git grep scripts` searches for the word everywhere.
 * A magic pathspec such as `:(exclude)docs` names everything EXCEPT docs, so it bounds nothing and gives null.
 * @param subcommand the git subcommand
 * @param rest the words after it
 */
export function gitPathspecs(subcommand: string, rest: string[]): string[] | null {
  if (subcommand !== "ls-files" && subcommand !== "grep") return null;
  const known = BOUNDED_OPTIONS[subcommand];
  const dashes = rest.indexOf("--");
  const before = dashes === -1 ? rest : rest.slice(0, dashes);
  const operands = operandsBefore(known, before);
  if (operands === null) return null;
  const after = dashes === -1 ? [] : rest.slice(dashes + 1);
  const pathspecs = subcommand === "ls-files" ? [...operands, ...after] : (dashes === -1 ? null : after);
  return pathspecs && pathspecs.every((spec) => !spec.startsWith(":")) ? pathspecs : null;
}

/**
 * The operands before `--`, which are pathspecs, or null when an option is not known to bound nothing away.
 * @param known the options the subcommand is known to accept
 * @param before the words before `--`
 */
function operandsBefore(known: typeof BOUNDED_OPTIONS["grep"], before: string[]) {
  const operands = [];
  for (let at = 0; at < before.length; at += 1) {
    if (!before[at].startsWith("-")) operands.push(before[at]);
    else if (known.valued.has(before[at])) at += 1;
    else if (!boundsNothingAway(known, before[at])) return null;
  }
  return operands;
}

/**
 * Where git runs, what else it was pointed at, and what it was asked -- past its own options, in both their spellings (`--git-dir <path>` and `--git-dir=<path>`).
 * @param argv the git command line's words, after `git`
 * @param base the directory git runs from, which a `-C` option moves
 */
export function gitInvocation(argv: string[], base: string) {
  const { options, end } = leadingGitOptions(argv);
  let where = base;
  for (const option of options) {
    if (option.flag === "-C") where = resolve(where, option.value);
  }
  const redirects = options.filter(({ flag }) => flag === "--git-dir" || flag === "--work-tree").map(({ value }) => value);
  return { where, redirects, subcommand: argv[end], rest: argv.slice(end + 1) };
}

function leadingGitOptions(argv: string[]): LeadingGitOptions {
  const options: GitOption[] = [];
  let end = 0;
  while (end < argv.length && argv[end].startsWith("-")) {
    end = takeOption(options, argv, end);
  }
  return { options, end };
}

/**
 * Adds the git option at `at` to `options`, and gives the index after it.
 * @param options the options taken so far
 * @param argv the command line
 * @param at the index of the option
 */
function takeOption(options: GitOption[], argv: string[], at: number): number {
  const option = gitOptionAt(argv, at);
  options.push(option);
  return at + option.width;
}

function gitOptionAt(argv: string[], at: number): GitOption {
  const equals = argv[at].indexOf("=");
  if (equals !== -1) return { flag: argv[at].slice(0, equals), value: argv[at].slice(equals + 1), width: 1 };
  const flag = argv[at];
  return GIT_OPTION_WITH_VALUE.has(flag) ? { flag, value: argv[at + 1] ?? "", width: 2 } : { flag, value: "", width: 1 };
}
