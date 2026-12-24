// @ts-check
import { execFile } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { promisify } from "node:util";
import { sandboxGitEnv } from "../../lib/git-env.ts";
import { tmpDir } from "../../lib/tmp-fixture.ts";

/** The repository the fixture's tool is installed from. */
export const TOOL_REPOSITORY = "a11ign/agent-org";

/** A tool installed at release `v0.1.0`: its version folder, and the merge commits that release holds and does not. */
export type ToolRelease = Readonly<{ root: string; released: string; unreleased: string }>;

const run = promisify(execFile);
const git = async (cwd: string, ...args: string[]): Promise<string> => (await run("git", ["-c", "user.name=f", "-c", "user.email=f@example.invalid", ...args], { cwd, env: sandboxGitEnv(), encoding: "utf8" })).stdout.trim();

/**
 * A tool install in a temporary directory, with a mirror whose history holds an older repository's `#2526` and the merge `released` under the tag `v0.1.0`, and the merge `unreleased` (numbered #2526) only after it.
 */
export async function toolRelease(): Promise<ToolRelease> {
  const work = tmpDir("release-work-");
  const { released, unreleased } = await history(work);
  const tool = tmpDir("release-tool-");
  await git(tool, "clone", "--quiet", "--bare", work, "repo.git");
  await git(join(tool, "repo.git"), "config", "remote.origin.url", `https://github.com/${TOOL_REPOSITORY}.git`);
  return { root: versionFolder(tool), released, unreleased };
}

/**
 * The history of the fixture's mirror, built in `work`.
 * @param work an empty directory
 */
async function history(work: string): Promise<Readonly<{ released: string; unreleased: string }>> {
  await git(work, "init", "--quiet", "--initial-branch=main");
  await commit(work, "Merge pull request #2526 from a11ign/old");
  const released = await commit(work, "Merge pull request #2323 from a11ign/admin/a11-605");
  await git(work, "tag", "v0.1.0");
  return { released, unreleased: await commit(work, "Merge pull request #2526 from a11ign/fix/later") };
}

/**
 * An empty commit of `work`, by its SHA.
 * @param work the repository
 * @param message the commit's message
 */
async function commit(work: string, message: string): Promise<string> {
  await git(work, "commit", "--quiet", "--allow-empty", "-m", message);
  return git(work, "rev-parse", "HEAD");
}

/**
 * The version folder `v0.1.0` of the install at `tool`, with no acceptance file.
 * @param tool the install directory
 */
function versionFolder(tool: string): string {
  const root = join(tool, "versions", "v0.1.0");
  mkdirSync(join(root, ".acceptance"), { recursive: true });
  writeFileSync(join(root, "package.json"), JSON.stringify({ version: "0.1.0", repository: `https://github.com/${TOOL_REPOSITORY}` }));
  return root;
}
