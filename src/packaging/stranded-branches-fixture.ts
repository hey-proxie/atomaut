/**
 * The fake code host and the fixture repositories the stranded-branches tests share. Every case runs on the fake's world; a fixture repository is a real checkout whose `origin` is a bare repository beside it.
 */
import { execFileSync, execFileSync as rawExecFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync, rmSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { main as strandedMain } from "../worktree/stranded-branches.ts";
import { sandboxGitEnv } from "../lib/git-env.ts";
import { substituteCodeHost } from "../plugins/active.ts";
import { createFakeCodeHost } from "../plugins/fakes/code-host.ts";
import { fakePull } from "../plugins/fakes/code-host-pulls.ts";

/** The fake code host in place, with its world: the pull requests the cases seed are what the tool's reads of GitHub answer. */
let host = createFakeCodeHost();

/** Makes a fresh fake code host and puts it in place. */
export function resetHost(): void {
  host = createFakeCodeHost();
  substituteCodeHost(host);
}

/** The fake code host currently in place. */
export const currentHost = () => host;

export const world = () => host.rowsWorld;
/**
 * Seeds `count` pull requests, oldest first, each from `agent/x<offset + i>`; `over` is laid on each.
 * @param count how many pull requests to seed
 * @param offset the number the first one starts from
 * @param over the fields laid on each, given its index
 */
export function seedPulls(count: number, offset = 0, over: (index: number) => Parameters<typeof fakePull>[2] = () => ({})) {
  for (let i = 0; i < count; i += 1) fakePull(world(), offset + i + 1, { headRefName: `agent/x${offset + i}`, createdAt: new Date(Date.UTC(2026, 8, 1) + (offset + i) * 1000).toISOString(), ...over(offset + i) });
}

const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, env: sandboxGitEnv(), encoding: "utf8" });

/**
 * Runs `body` over a fixture repository, and removes the repository afterwards, whether or not `body` throws.
 * @param body the case, given the fixture's directories and branch names
 */
export function withFixtureRepo(body: (fixture: ReturnType<typeof buildFixtureRepo>) => void): void {
  const fixture = buildFixtureRepo();
  try {
    body(fixture);
  } finally {
    cleanup(fixture.root, fixture.bareRoot);
  }
}

/**
 * Builds a real repository with a bare remote as `origin`, since `for-each-ref` on `refs/remotes/origin/*` needs a real remote-tracking namespace, which a purely local repo lacks.
 */
function buildFixtureRepo() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "a11y-stranded-fixture-")));
  const baseSha = commitBase(root);
  const bareRoot = addBareOrigin(root);
  const branches = pushFixtureBranches(root, baseSha);
  git(root, "checkout", "-q", "main");
  git(root, "fetch", "-q", "origin");
  return { root, bareRoot, ...branches };
}

function commitBase(root: string): string {
  git(root, "init", "--quiet", "-b", "main");
  git(root, "config", "user.email", "t@example.invalid");
  git(root, "config", "user.name", "Fixture");
  writeFileSync(join(root, "base.txt"), "base\n");
  git(root, "add", "base.txt");
  git(root, "commit", "-q", "-m", "base");
  return git(root, "rev-parse", "HEAD").trim();
}

function addBareOrigin(root: string): string {
  const bareRoot = realpathSync(mkdtempSync(join(tmpdir(), "a11y-stranded-bare-")));
  git(bareRoot, "init", "--quiet", "--bare", "-b", "main");
  git(root, "remote", "add", "origin", bareRoot);
  git(root, "push", "-q", "origin", "main");
  return bareRoot;
}

function pushFixtureBranches(root: string, baseSha: string) {
  const strandedBranch = "agent/no-pr-stranded";
  pushedWork(root, baseSha, { branch: strandedBranch, file: "stranded.txt", text: "genuinely stranded work\n", message: "work nobody proposed" });
  const emptyBranch = "agent/no-pr-empty";
  git(root, "checkout", "-q", "-b", emptyBranch, baseSha);
  git(root, "push", "-q", "origin", emptyBranch);
  const squashBranch = "agent/squash-merged";
  pushedWork(root, baseSha, { branch: squashBranch, file: "squashed.txt", text: "landed via a real PR, squash-merged\n", message: "will get a PR in the mocked run()" });
  return { strandedBranch, emptyBranch, squashBranch };
}

/**
 * Cuts `branch` at `baseSha`, commits `file` on it and pushes it to origin.
 * @param root the fixture repository's directory
 * @param baseSha the commit the branch is cut from
 * @param spec the branch to push and the one commit it gets
 * @param spec.branch the branch's name
 * @param spec.file the file the commit writes
 * @param spec.text what the file is written with
 * @param spec.message the commit message
 */
function pushedWork(root: string, baseSha: string, spec: { branch: string, file: string, text: string, message: string }): void {
  git(root, "checkout", "-q", "-b", spec.branch, baseSha);
  writeFileSync(join(root, spec.file), spec.text);
  git(root, "add", spec.file);
  git(root, "commit", "-q", "-m", spec.message);
  git(root, "push", "-q", "origin", spec.branch);
}

function cleanup(root: string, bareRoot: string) {
  rmSync(root, { recursive: true, force: true });
  rmSync(bareRoot, { recursive: true, force: true });
}

export const BRANCHES = { stranded: "agent/no-pr-stranded", empty: "agent/no-pr-empty", squash: "agent/squash-merged" };

/**
 * What the module's own `for-each-ref` prints for that topology. Its pattern names only the `agent` and `lead` refs, so `origin/HEAD` and `main` never appear and the parsing has nothing to exclude.
 */
const RECORDED_FOR_EACH_REF = `origin/${BRANCHES.empty}\norigin/${BRANCHES.stranded}\n`
  + `origin/${BRANCHES.squash}\n`;

/**
 * Exactly what `git rev-list --count origin/main..origin/<branch>` prints, per branch. Squash merges leave `rev-list --count` ahead of main, so a commit count alone cannot find stranded work.
 */
export const RECORDED_AHEAD: Record<string, string> =
  { [BRANCHES.stranded]: "1\n", [BRANCHES.empty]: "0\n", [BRANCHES.squash]: "1\n" };

/**
 * A `run` that answers from the recording instead of spawning git. It refuses anything unrecorded rather than returning "", since an unknown command answering empty is how a mocked seam silently stops testing. The recording is pinned by the CONTRACT test, which runs the module against real git, so a drifted ref fails there.
 * @param cmd the program the module would run
 * @param args the arguments it runs the program with
 */
export function recordedRun(cmd: string, args: string[]): string {
  if (cmd === "git" && args[0] === "for-each-ref") return RECORDED_FOR_EACH_REF;
  if (cmd === "git" && args[0] === "rev-list") return recordedAheadOf(args);
  throw new Error(`recordedRun: no recording for ${cmd} ${args.join(" ")}`);
}

/**
 * `recordedRun`'s answer for `git rev-list --count origin/main..origin/<branch>`, read from the recording.
 * @param args the arguments of the `rev-list` call
 */
function recordedAheadOf(args: string[]): string {
  const branch = String(args[args.length - 1]).replace("origin/main..origin/", "");
  const out = RECORDED_AHEAD[branch];
  if (out === undefined) throw new Error(`recordedRun: no recording for rev-list of ${branch}`);
  return out;
}

/** The sweep's clock. `seedStale` makes stale open pull requests 10 hours older than it, with nothing waiting on them. */
export const SWEEP_NOW = new Date("2026-09-08T10:00:00Z");
export const seedStale = (numbers: number[]) => numbers.forEach((number) => fakePull(world(), number, { headRefName: `agent/old-${number}`, createdAt: "2026-09-08T00:00:00Z", mergeStateStatus: "DIRTY" }));

/**
 * `main` over the fixture repo's git, with what it printed on each stream and the pages of pull requests it asked the code host for.
 * @param cwd the directory `main` runs its git in
 */
export function runCli(cwd: string) {
  const out: string[] = [];
  const err: string[] = [];
  const pages: number[] = [];
  const base = host.rows!;
  substituteCodeHost({ ...host, rows: { ...base, pullHeadRefsPageOf: (request) => { pages.push(request.page); return base.pullHeadRefsPageOf(request); } } });
  const run = (cmd: string, args: string[]) => rawExecFileSync(cmd, args, { cwd, env: sandboxGitEnv(), encoding: "utf8" });
  const status = strandedMain([], { run, out: (line) => { out.push(line); }, err: (line) => { err.push(line); } });
  return { status, stdout: out.join(""), stderr: err.join(""), pages };
}
