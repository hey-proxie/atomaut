// @ts-check
import { execFile } from "node:child_process";
import { dirname } from "node:path";
import { hasAcceptanceFile as holdsChange } from "../after-merge/acceptance-file.ts";
import { TOOL_ROOT } from "../../install/paths.ts";
import { mirrorPath, versionNameOf } from "../../install/tool-copy/tool-versions.ts";
import { isReleaseTag } from "../../lib/release-tag.ts";
import { sandboxGitEnv } from "../../lib/git-env.ts";

const GIT_TIMEOUT_MS = 10_000;
const MAIN_FOLDER = /^main-([0-9a-f]{7,40})$/;
const PULL_URL = /^https:\/\/github\.com\/(?<owner>[^/\s]+)\/(?<repo>[^/\s]+)\/pull\/(?<number>\d+)(?:[/?#]\S*)?$/;
/** The last two segments of a remote's address, which name its repository whatever the host is called (`github.com`, or an ssh alias such as `github-work`). */
const REPO_OF_REMOTE = /[:/](?<owner>[^/:\s]+)\/(?<repo>[^/\s]+?)(?:\.git)?\/?$/;
const FULL_SHA = /^[0-9a-f]{40}$/i;

/** Whether the board's version holds a pull request: `running`, `not-running`, `elsewhere` for one of another repository, or unknown with the reason. */
export type FixRunning = "running" | "not-running" | "elsewhere" | Readonly<{ unknown: string }>;

/** The merge asked about: its ticket, and the commit that merged it when the run log records one. */
export type FixMerge = Readonly<{ key: string; commit?: string }>;

/** Which of the commits asked about the board's version holds, or why its history could not be read. */
export type CommitsHeld = Readonly<{ held: ReadonlySet<string> }> | Readonly<{ unknown: string }>;

/** `git -C <cwd> <args>`: its exit status (null when it could not run) and its output. A test injects it. It never rejects. */
export type Git = (cwd: string, args: readonly string[]) => Promise<Readonly<{ status: number | null; stdout: string }>>;

/**
 * Git without holding the board's loop while it runs.
 * @param cwd the folder git runs in
 * @param args the arguments to git
 */
const realGit: Git = (cwd, args) => new Promise((resolve) => {
  execFile("git", ["-C", cwd, ...args], { encoding: "utf8", timeout: GIT_TIMEOUT_MS, env: sandboxGitEnv() }, (err, stdout) => {
    const code = (err as { code?: unknown } | null)?.code;
    resolve({ status: err === null ? 0 : typeof code === "number" ? code : null, stdout: stdout ?? "" });
  });
});

/**
 * `owner/repo`, lowercased, so two spellings of one repository compare equal.
 * @param owner the owner of the repository
 * @param repo the repository's name
 */
const repoName = (owner: string, repo: string): string => `${owner}/${repo}`.toLowerCase();

/**
 * Whether the board's version holds the merge of the pull request at `url`. `toolRoot` and `git` are seams for a test. The version is the folder the board's process started from (`TOOL_ROOT`), not `<tool>/current`: an update moves `current` before the board restarts onto it. A pull request is in that version when its history holds the merge commit the run log records; its number is never matched, since numbers repeat in the tool's history (HEY-355). With no commit, or a history git cannot read, the acceptance file of the ticket is the answer. A pull request of another repository is never in the tool's version: it is `elsewhere`, which the caller weighs. Anything neither answers is unknown, with its reason: never read as running or as not running.
 * @param url the pull request's address
 * @param merge the pull request's ticket and merge commit
 * @param seams the seams of a test
 * @param seams.toolRoot the folder the board's process started from
 * @param seams.git how git is run
 */
export async function fixRunning(url: string, merge: FixMerge, { toolRoot = TOOL_ROOT, git = realGit }: Readonly<{ toolRoot?: string; git?: Git }> = {}): Promise<FixRunning> {
  const pull = pullOf(url);
  if (pull === null) return { unknown: `${url} is not a GitHub pull request's address` };
  const version = versionAt(toolRoot);
  if (version === null) return noVersion(toolRoot);
  const remote = await git(version.repo, ["config", "--get", "remote.origin.url"]);
  const origin = remote.status === 0 ? REPO_OF_REMOTE.exec(remote.stdout.trim())?.groups : undefined;
  if (origin === undefined) return { unknown: `${version.repo} names no repository it is a copy of` };
  if (repoName(origin.owner!, origin.repo!) !== pull.repo) return "elsewhere";
  return mergeRunning(merge, { toolRoot, git });
}

/**
 * {@link fixRunning} of a pull request of the tool's repository.
 * @param merge the merge asked about
 * @param merge.key the pull request's ticket
 * @param merge.commit the commit that merged it, when the run log records one
 * @param seams the seams of a test
 */
async function mergeRunning({ key, commit }: FixMerge, seams: Readonly<{ toolRoot: string; git: Git }>): Promise<FixRunning> {
  const byFile = (why: string): FixRunning => (holdsChange(seams.toolRoot, key) ? "running" : { unknown: `${why}, and no acceptance file names ${key}` });
  if (commit === undefined) return byFile("no merge commit is on the run log");
  const read = await commitsHeld([commit], seams);
  if ("unknown" in read) return byFile(read.unknown);
  return read.held.has(commit) ? "running" : "not-running";
}

/**
 * Which of `commits` are in the history of the board's version ({@link fixRunning} names which version that is). A commit git does not know, or that is not a full SHA, is not held. Unlike a pull request's number, a commit names one merge only.
 * @param commits the full SHAs asked about
 * @param seams the seams of a test
 * @param seams.toolRoot the folder the board's process started from
 * @param seams.git how git is run
 */
export async function commitsHeld(commits: readonly string[], { toolRoot = TOOL_ROOT, git = realGit }: Readonly<{ toolRoot?: string; git?: Git }> = {}): Promise<CommitsHeld> {
  const version = versionAt(toolRoot);
  if (version === null) return noVersion(toolRoot);
  const tip = await git(version.repo, ["rev-parse", "--verify", "--quiet", `${version.rev}^{commit}`]);
  const held = tip.status === 0 ? await heldOf(git, version, commits.filter((each) => FULL_SHA.test(each))) : null;
  return held === null ? noHistory(version) : { held };
}

/**
 * Which of `commits` are in the history of `version`; null as soon as git cannot say for one of them, so a git that hangs is waited for once.
 * @param git how git is run
 * @param version the version whose history is read
 * @param commits the full SHAs asked about
 */
async function heldOf(git: Git, version: Version, commits: readonly string[]): Promise<ReadonlySet<string> | null> {
  const answers = new Map<string, boolean | null>();
  for (const commit of commits) {
    answers.set(commit, await holdsCommit(git, version, commit));
    if (answers.get(commit) === null) return null;
  }
  return new Set(commits.filter((commit) => answers.get(commit)));
}

/**
 * Whether `commit` is in the history of `version`; null when git could not say. A commit the repository does not have is not in it.
 * @param git how git is run
 * @param version the version whose history is read
 * @param commit the full SHA asked about
 */
async function holdsCommit(git: Git, version: Version, commit: string): Promise<boolean | null> {
  const known = await git(version.repo, ["cat-file", "-e", `${commit}^{commit}`]);
  if (known.status !== 0) return known.status === null ? null : false;
  const { status } = await git(version.repo, ["merge-base", "--is-ancestor", commit, version.rev]);
  if (status === 0) return true;
  return status === 1 ? false : null;
}

const noVersion = (toolRoot: string): Readonly<{ unknown: string }> => ({ unknown: `${toolRoot} is neither a release nor a main folder` });
const noHistory = ({ name, repo }: Version): Readonly<{ unknown: string }> => ({ unknown: `git cannot read the history of ${name} in ${repo}` });

/**
 * The pull request a GitHub address names, or null when it names none. PURE.
 * @param url the address to read
 */
export function pullOf(url: string): Readonly<{ repo: string; number: number }> | null {
  const parts = PULL_URL.exec(url.trim())?.groups;
  return parts === undefined ? null : { repo: repoName(parts.owner!, parts.repo!), number: Number(parts.number) };
}

/** A version of the tool: the repository that holds it, the revision that is it, and what the log calls it. */
type Version = Readonly<{ repo: string; rev: string; name: string }>;

/**
 * The repository that holds the version at `root`, and the revision that is it; null for a version folder that is neither a release nor `main-<sha>`. A release folder (`versions/v0.372.3`) is a tag in the tool's mirror (`<tool>/repo.git`), a `main-<sha>` folder is that commit in the mirror, and a checkout install is its own `HEAD`.
 * @param root the folder the board's process started from
 */
function versionAt(root: string): Version | null {
  const folder = versionNameOf(root);
  if (folder === null) return { repo: root, rev: "HEAD", name: root };
  const mirror = mirrorPath(dirname(dirname(root)));
  const main = MAIN_FOLDER.exec(folder)?.[1];
  if (main !== undefined) return { repo: mirror, rev: main, name: folder };
  return isReleaseTag(folder) ? { repo: mirror, rev: `refs/tags/${folder}`, name: folder } : null;
}
