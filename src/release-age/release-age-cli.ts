/**
 * The release-age check against git revisions (HEY-203), as the CI job `release-age` runs it:
 * `node src/release-age/release-age-cli.ts --base <rev> --head <rev> --lockfile <path> [--lockfile <path> ...] [--checkout <dir>]`. The checkout is the one `git show` reads the revisions in (the current folder when absent).
 *
 * THE EXEMPT LIST (HEY-208) is `minimumReleaseAgeExclude` of the `pnpm-workspace.yaml` beside each lockfile, read at `--base`: the file pnpm reads for that lockfile, and a pull request cannot exempt its own new entries by editing it.
 *
 * EXIT 0 when nothing is held, 1 when an entry is held, 2 when the registry could not answer. A lockfile absent at the base counts as empty, so every entry of a new one is checked.
 * THE ONLY IMPORT OF THIS REPOSITORY IS `../lib/git-env.ts` (which imports nothing): the CI job copies `release-age.ts`, `release-age-cli.ts` and that file into a scratch folder with `yaml`.
 * The error lines carry the network error's code (`ETIMEDOUT`, `ECONNRESET`), so `dependabot-auto.yml`'s `red` job reads an outage as infrastructure and reruns it once.
 */
import { execFileSync } from "node:child_process";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { sandboxGitEnv } from "../lib/git-env.ts";
import { checkReleaseAge, excludeListOf, registryPublishedAt, verdictLines, type PublishedAt } from "./release-age.ts";

/** What the CLI reads: the arguments, a lockfile's text at a revision (`null` when absent), the registry, the clock, and where a line goes. */
export type CliDeps = Readonly<{ argv: readonly string[]; show: (rev: string, path: string, checkout: string) => string | null; published: PublishedAt; now: () => number; say: (line: string) => void }>;

type Args = Readonly<{ base: string; head: string; lockfiles: readonly string[]; checkout: string }>;

const USAGE = "usage: release-age-cli.ts --base <rev> --head <rev> --lockfile <path> [--lockfile <path> ...] [--checkout <dir>]";
const EXIT = { clear: 0, held: 1, unreadable: 2 } as const;

/**
 * The exit code of one run: the worst of the lockfiles' verdicts, or 64 for arguments it does not know.
 * @param deps the arguments, the readers, the clock and the output
 * @returns the exit code
 */
export async function runCli(deps: CliDeps): Promise<number> {
  const args = parseArgs(deps.argv);
  if (typeof args === "string") {
    deps.say(args);
    return 64;
  }
  const codes = await Promise.all(args.lockfiles.map((path) => exitOf(deps, args, path)));
  return Math.max(0, ...codes);
}

/**
 * The exit code for the lockfile at `path`, after saying its lines.
 * @param deps the readers (`show`, `published`, `now`) and where a line goes (`say`)
 * @param args the `base` and `head` revisions and the `checkout` they are read in
 * @param path the lockfile's path
 * @returns 0, 1 or 2
 */
async function exitOf(deps: CliDeps, args: Args, path: string): Promise<number> {
  const { show, published, now, say } = deps;
  const { base, head, checkout } = args;
  const exclude = excludeListOf(show(base, join(dirname(path), "pnpm-workspace.yaml"), checkout));
  const verdict = await checkReleaseAge({ base: show(base, path, checkout) ?? "", head: show(head, path, checkout) ?? "", published, now: now(), exclude });
  verdictLines(verdict).forEach((line) => say(`${path}: ${line}`));
  return EXIT[verdict.kind];
}

/**
 * The flags, or the usage line when they are wrong. PURE.
 * @param argv the arguments after the program's name, as flag and value pairs
 * @returns the revisions and lockfile paths, or what is wrong
 */
function parseArgs(argv: readonly string[]): Args | string {
  const pairs = Array.from({ length: Math.ceil(argv.length / 2) }, (_, at): [string, string | undefined] => [argv[2 * at], argv[2 * at + 1]]);
  const valuesOf = (flag: string): string[] => pairs.filter(([each]) => each === flag).flatMap(([, value]) => (value === undefined ? [] : [value]));
  const unknown = pairs.some(([flag, value]) => value === undefined || !["--base", "--head", "--lockfile", "--checkout"].includes(flag));
  const [base] = valuesOf("--base");
  const [head] = valuesOf("--head");
  const lockfiles = valuesOf("--lockfile");
  const complete = base !== undefined && head !== undefined && lockfiles.length > 0;
  return unknown || !complete ? USAGE : { base, head, lockfiles, checkout: valuesOf("--checkout")[0] ?? "." };
}

/**
 * `git show <rev>:<path>` in `checkout`, or `null` when the revision holds no such file.
 * @param rev the revision
 * @param path the file's path in it
 * @param checkout the folder of the checkout to read
 * @returns the file's text
 */
function gitShow(rev: string, path: string, checkout: string): string | null {
  try {
    return execFileSync("git", ["show", `${rev}:${path}`], { cwd: checkout, env: sandboxGitEnv(), encoding: "utf8", maxBuffer: 64 * 1024 * 1024, stdio: ["ignore", "pipe", "ignore"] });
  } catch {
    return null;
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  process.exitCode = await runCli({ argv: process.argv.slice(2), show: gitShow, published: registryPublishedAt(), now: Date.now, say: (line) => console.log(line) });
}
