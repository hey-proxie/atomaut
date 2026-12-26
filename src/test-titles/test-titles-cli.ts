/**
 * The test-titles check against git revisions (HEY-356), as the CI job `test-titles` runs it:
 * `node src/test-titles/test-titles-cli.ts --base <rev> --head <rev> [--checkout <dir>]`. It compares the MERGE BASE of the two with `--head`, reading git blobs only.
 * The pull request's body comes from the `PR_BODY` environment variable and never an argument; unset means no `Tests-removed:` line.
 *
 * ONLY THE FILES WHOSE BLOB DIFFERS HAVE THEIR TITLES READ: an unchanged file adds the same titles to both sides, so the answer is that of a whole-tree comparison. The files they import from are read for wrappers.
 * Every `.ts`, `.tsx`, `.mts`, `.mjs` and `.js` file is read, not only `*.test.*`: a helper in a fixture registers tests too.
 *
 * EXIT 0 green, 1 red, 2 could not compare (git failed, no merge base), 64 wrong arguments.
 * What is asked of git is {@link TitlesGit}, declared here for that reason; `src/packaging/titles-git-memory/titles-git-memory.test.support.ts` answers it from memory, and `test-titles-cli.e2e.test.ts` holds the two to one list of cases.
 * THE ONLY IMPORTS OF THIS REPOSITORY ARE THIS FOLDER AND `../lib/git-environment.ts`: the CI job copies them into a scratch folder with `typescript`.
 */
import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import { sandboxGitEnvironment } from "../lib/git-environment.ts";
import { parseSource, readTitles, relativeImportsOf, wrappersOf } from "./read-titles.ts";
import type { Title } from "./read-titles.types.ts";
import { verdictOf } from "./test-titles.ts";
import type { BlobRecord, CheckArguments, CliDependencies, Git, Sides, TitlesGit, Tree, TreeEntry } from "./test-titles-cli.types.ts";
export type { TitlesGit, TreeEntry } from "./test-titles-cli.types.ts";

const USAGE = "usage: test-titles-cli.ts --base <rev> --head <rev> [--checkout <dir>]";
const FLAGS: ReadonlySet<string> = new Set(["--base", "--head", "--checkout"]);
const EXIT = { green: 0, red: 1, unreadable: 2, usage: 64 } as const;
const SOURCE_FILE = /\.(?:ts|tsx|mts|mjs|js)$/;
const MAX_OUTPUT = 512 * 1024 * 1024;

/**
 * One run: prints the verdict's lines and gives the exit code.
 * @param dependencies the arguments (`argv`), the pull request's `body`, the reader and the output
 * @returns the exit code
 */
export function runCli(dependencies: CliDependencies): number {
  const arguments_ = parseArguments(dependencies.argv);
  if (arguments_ !== null) return compare(dependencies, arguments_);
  dependencies.say(USAGE);
  return EXIT.usage;
}

function compare(dependencies: CliDependencies, arguments_: CheckArguments): number {
  try {
    return report(dependencies, arguments_);
  } catch (error) {
    dependencies.say(`could not compare ${arguments_.base} with ${arguments_.head}: ${Error.isError(error) ? error.message : String(error)}`);
    return EXIT.unreadable;
  }
}

function report({ body, read, say }: CliDependencies, arguments_: CheckArguments): number {
  const { ok, lines } = verdictOf({ ...read(arguments_), body });
  for (const line of lines) say(line);
  return ok ? EXIT.green : EXIT.red;
}

/**
 * The flags, or `null` when they are wrong. PURE.
 * @param argv the arguments after the program's name, as flag and value pairs
 * @returns the revisions and the checkout
 */
function parseArguments(argv: readonly string[]): CheckArguments | null {
  const pairs = Array.from({ length: Math.ceil(argv.length / 2) }, (_, at): [string, string | undefined] => [argv[2 * at] ?? "", argv[2 * at + 1]]);
  const values = new Map(pairs);
  const base = values.get("--base");
  const head = values.get("--head");
  const isKnown = pairs.every(([flag, value]) => value !== undefined && FLAGS.has(flag));
  return !isKnown || base === undefined || head === undefined ? null : { base, head, checkout: values.get("--checkout") ?? "." };
}

/**
 * The titles of the files that differ between the merge base of `base` and `head`, and `head`.
 * @param args the run's arguments
 * @param args.base the revision the pull request merges into
 * @param args.head the pull request's head
 * @param args.checkout the folder of the checkout that holds both
 * @param git answers what is asked of the checkout
 * @returns each side's titles
 */
export function readSides({ base, head, checkout }: CheckArguments, git: TitlesGit = titlesGitOf(checkout)): Sides {
  const mergeBase = git.mergeBase(base, head);
  const before = sourceBlobsOf(git.filesOf(mergeBase));
  const after = sourceBlobsOf(git.filesOf(head));
  return { base: titlesOfFiles(git, before, differing(before, after)), head: titlesOfFiles(git, after, differing(after, before)) };
}

/** The paths of `tree` whose blob is not the same in `other`. */
function differing(tree: Tree, other: Tree): string[] {
  return [...tree].filter(([path, sha]) => other.get(path) !== sha).map(([path]) => path);
}

/**
 * The adapter that runs git in the folder `checkout`.
 * @param checkout the folder of the checkout
 */
export function titlesGitOf(checkout: string): TitlesGit {
  const git: Git = (argv, input) => execFileSync("git", argv, { cwd: checkout, env: sandboxGitEnvironment(), input, maxBuffer: MAX_OUTPUT, stdio: ["pipe", "pipe", "pipe"] });
  return {
    mergeBase: (base, head) => git(["merge-base", base, head]).toString().trim(),
    filesOf: (rev) => entriesOf(git(["ls-tree", "-r", "-z", "--full-tree", rev])),
    textsOfBlobs: (shas) => blobTexts(git, shas),
  };
}

/**
 * The titles of some files of one revision. The files they import from are read too, for the wrappers they declare.
 * @param git answers what is asked of the checkout
 * @param tree the revision's source files
 * @param paths the files whose titles are wanted
 * @returns their titles
 */
function titlesOfFiles(git: TitlesGit, tree: Tree, paths: readonly string[]): Title[] {
  const sources = [...textsOf(git, tree, paths)].map(([path, source]) => parseSource(path, source)).map((file) => ({ file, imports: relativeImportsOf(file) }));
  const targets = sources.flatMap(({ imports }) => imports.map(({ target }) => target)).filter((target) => tree.has(target));
  const wrappers = new Map([...textsOf(git, tree, targets)].map(([path, source]) => [path, new Set(wrappersOf(parseSource(path, source)))]));
  return sources.flatMap(({ file, imports }) => readTitles(file, imports.filter(({ target, name }) => wrappers.get(target)?.has(name)).map(({ local }) => local)));
}

/**
 * The text of some files of one revision.
 * @param git answers what is asked of the checkout
 * @param tree the revision's source files
 * @param paths the files wanted, each in `tree`; a path may repeat
 * @returns each file's text, by path
 */
function textsOf(git: TitlesGit, tree: Tree, paths: readonly string[]): Map<string, string> {
  const wanted = [...new Set(paths)].map((path) => [path, tree.get(path) ?? ""] as const);
  const texts = git.textsOfBlobs([...new Set(wanted.map(([, sha]) => sha))]);
  return new Map(wanted.map(([path, sha]) => [path, texts.get(sha) ?? ""]));
}

/**
 * The source files of a revision's entries, symbolic links and submodules left out.
 * @param entries the revision's files
 * @returns each file's blob, by path
 */
function sourceBlobsOf(entries: readonly TreeEntry[]): Map<string, string> {
  return new Map(entries.filter(({ mode, path }) => mode.startsWith("100") && SOURCE_FILE.test(path)).map(({ path, sha }) => [path, sha]));
}

/**
 * The entries of one `git ls-tree -r -z` listing.
 * @param listing the output, `<mode> <type> <sha>\t<path>` records ended by a zero byte
 */
function entriesOf(listing: Buffer): TreeEntry[] {
  return listing.toString().split("\0").filter(Boolean).map((record) => {
    const tab = record.indexOf("\t");
    const [mode = "", , sha = ""] = record.slice(0, tab).split(" ", 3);
    return { mode, sha, path: record.slice(tab + 1) };
  });
}

/**
 * The text of each blob, read by one `git cat-file --batch`, whose records are a `<sha> blob <size>` line, the bytes and a newline, in the order asked.
 * @param git runs git in the checkout
 * @param shas the blobs asked for
 * @returns each blob's text
 */
function blobTexts(git: Git, shas: readonly string[]): Map<string, string> {
  const output = git(["cat-file", "--batch"], shas.map((sha) => `${sha}\n`).join(""));
  let at = 0;
  return new Map(shas.map((sha) => {
    const record = recordAt(output, at, sha);
    at = record.next;
    return [sha, record.text];
  }));
}

/**
 * The record of one blob in a `--batch` answer.
 * @param output the whole answer
 * @param at where the record starts
 * @param sha the blob it answers for
 * @returns the blob's text, and where the next record starts
 */
function recordAt(output: Buffer, at: number, sha: string): BlobRecord {
  const end = output.indexOf("\n", at);
  const size = Number(output.subarray(at, end).toString().split(" ", 3)[2]);
  if (!Number.isSafeInteger(size)) throw new TypeError(`git has no blob ${sha}`);
  return { text: output.subarray(end + 1, end + 1 + size).toString(), next: end + size + 2 };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  process.exitCode = runCli({ argv: process.argv.slice(2), body: process.env.PR_BODY ?? "", read: readSides, say: (line) => console.log(line) });
}
