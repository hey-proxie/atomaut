// @ts-check
import { execFile } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { promisify } from "node:util";
import { sandboxGitEnvironment } from "../../lib/git-environment.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import type { ReleaseHistory, ToolRelease } from "./tool-release-fixture.types.ts";

/** The repository the fixture's tool is installed from. */
export const TOOL_REPOSITORY = "a11ign/agent-org";

const run = promisify(execFile);
const git = async (cwd: string, ...commandArguments: string[]): Promise<string> => {
  const { stdout } = await run("git", ["-c", "user.name=f", "-c", "user.email=f@example.invalid", ...commandArguments], { cwd, env: sandboxGitEnvironment(), encoding: "utf8" });
  return stdout.trim();
};

/**
 * A tool install in a temporary directory, with a mirror whose history holds an older repository's `#2526` and the merge `released` under the tag `v0.1.0`, and the merge `unreleased` (numbered #2526) only after it.
 */
export async function toolRelease(): Promise<ToolRelease> {
  const work = temporaryDirectory("release-work-");
  const { released, unreleased } = await history(work);
  const tool = temporaryDirectory("release-tool-");
  await git(tool, "clone", "--quiet", "--bare", work, "repo.git");
  await git(join(tool, "repo.git"), "config", "remote.origin.url", `https://github.com/${TOOL_REPOSITORY}.git`);
  return { root: versionFolder(tool), released, unreleased };
}

/**
 * The history of the fixture's mirror, built in `work`.
 * @param work an empty directory
 */
async function history(work: string): Promise<ReleaseHistory> {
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
