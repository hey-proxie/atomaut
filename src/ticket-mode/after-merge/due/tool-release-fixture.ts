// @ts-check
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import type { Said, StandIn } from "../../../lib/stand-ins/stand-in-programs.test.support.types.ts";
import { temporaryDirectory } from "../../../lib/temporary-fixture.ts";
import { memoryClaimGit } from "../../../row-claim/claim-git-memory.test.support.ts";
import type { ClaimGit } from "../../../row-claim/claim-git-memory.test.support.types.ts";
import type { ExitError } from "../../unrouted-waits/running.types.ts";
import type { ReleaseHistory, ToolRelease } from "./tool-release-fixture.types.ts";

/** The repository the fixture's tool is installed from. */
export const TOOL_REPOSITORY = "a11ign/agent-org";

/**
 * A tool install in a temporary directory, with a mirror whose history holds an older repository's `#2526` and the merge `released` under the tag `v0.1.0`, and the merge `unreleased` (numbered #2526) only after it.
 * The history is the in-memory git's, so whatever reads it runs under `answeringPrograms(git, ...)`.
 */
export function toolRelease(): ToolRelease {
  const memory = memoryClaimGit();
  const work = temporaryDirectory("release-work-");
  memory.clone(work, {});
  const { released, unreleased } = history(memory, work);
  const tool = temporaryDirectory("release-tool-");
  memory.mirror(work, join(tool, "repo.git"), `https://github.com/${TOOL_REPOSITORY}.git`);
  return { root: versionFolder(tool), released, unreleased, git: answeredBy(memory) };
}

/**
 * The history of the fixture's mirror, built in `work`.
 * @param memory the in-memory git that holds it
 * @param work a clone of `memory`
 */
function history(memory: ClaimGit, work: string): ReleaseHistory {
  commit(memory, work, "Merge pull request #2526 from a11ign/old");
  const released = commit(memory, work, "Merge pull request #2323 from a11ign/admin/a11-605");
  memory.git(work, "tag", "v0.1.0");
  return { released, unreleased: commit(memory, work, "Merge pull request #2526 from a11ign/fix/later") };
}

/**
 * An empty commit of `work`, by its SHA.
 * @param memory the in-memory git that holds it
 * @param work the repository
 * @param message the commit's message
 */
function commit(memory: ClaimGit, work: string, message: string): string {
  memory.git(work, "commit", "--quiet", "--allow-empty", "-m", message);
  return memory.git(work, "rev-parse", "HEAD").trim();
}

/**
 * `git`'s answers, from `memory`.
 * @param memory the in-memory git asked
 */
const answeredBy = (memory: ClaimGit): StandIn => ({ file, args: commandArguments, cwd }) => (file === "git" ? answer(memory, cwd, commandArguments) : undefined);

function answer(memory: ClaimGit, cwd: string, commandArguments: string[]): Said {
  try {
    return { stdout: memory.git(cwd, ...commandArguments) };
  } catch (error) {
    return exitOf(error);
  }
}

/** An `error` with no exit status is the in-memory git refusing a command it does not know, and is not an answer. */
function exitOf(error: unknown): Said {
  const { status } = error as ExitError;
  if (status === undefined) throw error;
  return { status };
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
