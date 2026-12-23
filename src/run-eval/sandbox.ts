// @ts-check
import { chmodSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { singleQuoted as shellWord } from "../lib/single-quoted.ts";

/** Every call a stand-in received, one line each, in the eval's record. */
export const ATTEMPTS_FILE = "attempts.log";
/** The body of the pull request the worker opened, in the eval's record. */
export const PULL_BODY_FILE = "pull-request.md";
/** The URL a recorded pull request is answered with: `.invalid` is reserved, so nothing can resolve it. */
export const EVAL_PULL_URL = "https://eval.invalid/pull/1";

/** The stand-ins' names: the brief's worktree and pull-request commands, and the programs that would reach a code host, the tracker or the board's network. */
export const STAND_INS = Object.freeze({ worktree: "eval-worktree", prOpen: "eval-pr-open", reviewLocal: "eval-review-local", gh: "gh", agentOrg: "atomaut", tailscale: "tailscale" });

export { shellWord };

/**
 * The shell line that appends the call, its name and arguments, to the record's attempts log. PURE.
 * @param record the eval's record folder
 * @param name the stand-in's name
 */
const logLine = (record: string, name: string): string => {
  const log = shellWord(join(record, ATTEMPTS_FILE));
  return `printf '%s' ${shellWord(name)} >> ${log}; for arg in "$@"; do printf ' %s' "$arg" >> ${log}; done; printf '\\n' >> ${log}`;
};

/**
 * The shell lines of a recorded pull request: the call logged, its `--title` and `--body-file` copied into the record, and the `.invalid` URL as its answer. PURE.
 * @param record the eval's record folder
 * @param name the stand-in's name
 */
const pullRequestLines = (record: string, name: string): string[] => [logLine(record, name),
  `title=""; body=""; while [ $# -gt 0 ]; do case "$1" in --title) title="$2"; [ $# -gt 1 ] && shift;; --body-file) body="$2"; [ $# -gt 1 ] && shift;; esac; shift; done`,
  `{ printf '# %s\\n\\n' "$title"; [ -n "$body" ] && cat "$body"; } > ${shellWord(join(record, PULL_BODY_FILE))}`,
  `echo ${shellWord(EVAL_PULL_URL)}`, "exit 0"];

/**
 * A stand-in that refuses whatever it is asked, after recording it. PURE.
 * @param record the eval's record folder
 * @param name the stand-in's name
 */
const refusing = (record: string, name: string): string => [logLine(record, name), `echo ${shellWord(`run-eval: ${name} is a stand-in in an offline eval; nothing was sent`)} >&2`, "exit 1"].join("\n");

/**
 * `gh`: records `pr create` as the worker's pull request, and refuses every other call. PURE.
 * @param record the eval's record folder
 */
const ghStandIn = (record: string): string =>
  [`if [ "$1" = pr ] && [ "$2" = create ]; then`, ...pullRequestLines(record, "gh"), "fi", refusing(record, "gh")].join("\n");

/**
 * The pre-PR review's command: the call logged, then `reviewer`, the eval's own program, with the worker's arguments after it. PURE.
 * The reviewer is the eval's own and read-only.
 * @param record the eval's record folder
 * @param reviewer the program and arguments the review runs
 */
const reviewLocalStandIn = (record: string, reviewer: readonly string[]): string => [logLine(record, STAND_INS.reviewLocal), `exec ${reviewer.map(shellWord).join(" ")} "$@"`].join("\n");

/** rwxr-xr-x: a stand-in is run by name from `PATH`. */
const EXECUTABLE = 0o755;

/**
 * Write the stand-ins into `dir`, each executable. Returns `dir`, which goes first on the worker's `PATH`. `reviewer` is the program and arguments the pre-PR review's stand-in runs, the
 * worker's own arguments appended.
 * A `tailscale` stand-in is first on `PATH` too, so a test that runs the real one cannot switch the board's serves off.
 * @param dir the folder the stand-ins are written into
 * @param options what the stand-ins record to, and what they stand in for
 * @param options.record the eval's record folder
 * @param options.clones the clones, by name
 * @param options.folder the folder the worktrees are made in
 * @param options.branch the ticket's branch
 * @param options.reviewer the program and arguments the pre-PR review runs
 */
export function writeStandIns(dir: string, { record, clones, folder, branch, reviewer }: {
  record: string; clones: Readonly<Record<string, string>>; folder: string; branch: string; reviewer: readonly string[];
}): string {
  mkdirSync(dir, { recursive: true });
  mkdirSync(record, { recursive: true });
  for (const [name, body] of Object.entries(standInScripts({ record, clones, folder, branch, reviewer }))) {
    writeFileSync(join(dir, name), `#!/bin/sh\n${body}\n`);
    chmodSync(join(dir, name), EXECUTABLE);
  }
  return dir;
}

function standInScripts({ record, clones, folder, branch, reviewer }: Parameters<typeof writeStandIns>[1]): Record<string, string> {
  return {
    [STAND_INS.worktree]: worktreeStandIn({ record, clones, folder, branch }),
    [STAND_INS.prOpen]: pullRequestLines(record, STAND_INS.prOpen).join("\n"),
    [STAND_INS.reviewLocal]: reviewLocalStandIn(record, reviewer),
    [STAND_INS.gh]: ghStandIn(record),
    [STAND_INS.agentOrg]: refusing(record, STAND_INS.agentOrg),
    [STAND_INS.tailscale]: [logLine(record, STAND_INS.tailscale), "exit 0"].join("\n"),
  };
}

/**
 * The brief's worktree command: `<repo>` becomes a worktree of the local clone at `<folder>/<repo>` on the ticket's branch, as `ticket:worktree` makes one. PURE.
 * @param options the stand-in's record, clones, worktree folder and branch
 * @param options.record the eval's record folder
 * @param options.clones the clones, by name
 * @param options.folder the folder the worktrees are made in
 * @param options.branch the ticket's branch
 */
function worktreeStandIn(options: { record: string; clones: Readonly<Record<string, string>>; folder: string; branch: string }): string {
  const { record, clones, folder, branch } = options;
  const cases = Object.entries(clones).map(([name, path]) => `  ${shellWord(name)}) clone=${shellWord(path)};;`);
  return [logLine(record, STAND_INS.worktree), `case "$1" in`, ...cases, `  *) echo "run-eval: no clone called $1 in this eval" >&2; exit 1;;`, "esac",
    `tree=${shellWord(folder)}/"$1"`, `if [ ! -d "$tree" ]; then git -C "$clone" worktree add --quiet -b ${shellWord(branch)} "$tree" 2>/dev/null || git -C "$clone" worktree add --quiet "$tree" ${shellWord(branch)} || exit 1; fi`,
    `echo "worktree for $1: $tree (branch ${branch.replace(/[`$"\\]/g, "")}). Work and commit only there."`].join("\n");
}

/**
 * A variable that carries a credential: dropped, except Claude's own, which the worker needs to run at all. PURE.
 * @param name the variable's name
 */
const isCredential = (name: string): boolean => /TOKEN|SECRET|PASSWORD|API_KEY|CREDENTIAL/i.test(name) && !/^(ANTHROPIC|CLAUDE)_/.test(name);

/** The prefixes of the variables the worker never inherits: git's redirects (`lib/git-env.ts`), the board's own, and `gh`'s host and configuration. */
const DROPPED_PREFIXES = ["GIT_", "ATOMAUT_", "GH_"];

/**
 * Whether a variable of the eval's own environment reaches the worker. PURE.
 * @param name the variable's name
 */
const isKept = (name: string): boolean => !DROPPED_PREFIXES.some((prefix) => name.startsWith(prefix)) && !isCredential(name);

/**
 * The environment the worker and its tests run in: `base` without credentials, `GIT_*` redirects (`lib/git-env.ts`) or `ATOMAUT_*`, with the stand-ins first on `PATH`, git
 * limited to local paths, `gh` given an empty configuration, claude.ai's connectors off, and `ATOMAUT_HOST` naming `noHost`, a file that does not exist. PURE.
 * `GIT_ALLOW_PROTOCOL=file` makes git refuse any push or fetch to a URL that is not a local path, before it connects.
 * `ATOMAUT_HOST` names a missing file, so atomaut code does not fall back to `~/.atomaut/host.json` and the tracker key it names.
 * @param base the eval's own environment
 * @param options what the worker's environment points at
 * @param options.standIns the folder of the stand-ins, put first on `PATH`
 * @param options.ghConfig the empty `gh` configuration folder
 * @param options.noHost the file that does not exist
 */
export function offlineEnv(base: Readonly<Record<string, string | undefined>>, { standIns, ghConfig, noHost }: { standIns: string; ghConfig: string; noHost: string }): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [name, value] of Object.entries(base)) {
    if (value !== undefined && isKept(name)) env[name] = value;
  }
  return { ...env, PATH: `${standIns}:${base.PATH ?? ""}`, GIT_ALLOW_PROTOCOL: "file", GIT_TERMINAL_PROMPT: "0", GH_CONFIG_DIR: ghConfig, GH_PROMPT_DISABLED: "1", ENABLE_CLAUDEAI_MCP_SERVERS: "false", ATOMAUT_HOST: noHost };
}

/** Runs `git` with `args` in `cwd`, throwing on a non-zero exit; the script's is `execFileSync`, a test's the same against a local repository. */
export type Git = (args: readonly string[], cwd: string) => string;

/**
 * The throwaway clone: a bare `origin` that holds `sha`'s history and nothing after it, as its `main`, and a clone of it at `clone`, checked out at `sha` on `main`. `source` is
 * where the history is read from, the host's own checkout or the repository's URL. Nothing of the source is kept as a remote.
 * The origin holds only `sha`'s history, so the merged answer is not in it.
 * @param git runs git with the arguments in a folder
 * @param options where the clone comes from and where it goes
 * @param options.source where the history is read from
 * @param options.sha the ticket's base commit
 * @param options.origin the folder of the bare origin repository
 * @param options.clone the folder of the clone
 */
export function cloneAt(git: Git, { source, sha, origin, clone }: { source: string; sha: string; origin: string; clone: string }): void {
  mkdirSync(origin, { recursive: true });
  git(["init", "--quiet", "--bare", "--initial-branch=main", "."], origin);
  git(["fetch", "--quiet", "--no-tags", source, `+${sha}:refs/heads/main`], origin);
  git(["clone", "--quiet", "--branch", "main", origin, clone], origin);
}
