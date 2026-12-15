// #3443: WHICH RELEASE THE TOOL IS RUNNING, READ OFF ITS CHECKOUT AND NEVER REMEMBERED. Its own file, and not in `update-tool.mjs`, because `work-tick.mjs` prints
// it and `update-tool.mjs` imports the worktree pruner: a tick that imported THAT would put the git-history readers in the closure of every test that reaches the
// tick (`work-gate.test.ts`'s #2174 population guard refused exactly that edge).
import { execFileSync } from "node:child_process";
import { basename, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { sandboxGitEnv } from "./git-env.ts";
import { compareReleaseTags, isReleaseTag } from "./release-tag.ts";

export const gitIn = (cwd: string): (args: string[]) => string => (args) => execFileSync("git", args, { cwd, env: sandboxGitEnv(), encoding: "utf8" });

/** The tool's own `src` directory, which is inside whatever checkout it was run from. */
const TOOL_SRC = fileURLToPath(new URL("..", import.meta.url));

/**
 * The line a tick prints FIRST, so a journal read says which version made each decision: `agent-org vX.Y.Z`. A checkout at no release says so and
 * names its commit, and one whose version cannot be read says that; it never throws, because a tick must not fail on the line that reports on it.
 */
export function toolVersionLine(run?: (args: string[]) => string): string {
  const folder = run === undefined ? versionFolderOf(TOOL_SRC) : null;
  if (folder !== null) return `agent-org ${folder}`;
  return gitVersionLine(run ?? gitIn(TOOL_SRC));
}

/** The line `toolVersionLine` prints for a checkout, asked of `run` (git in that checkout). */
function gitVersionLine(run: (args: string[]) => string): string {
  try {
    const tag = liveToolVersion(run);
    return tag === null ? `agent-org (at no release tag: ${run(["rev-parse", "--short", "HEAD"]).trim()})` : `agent-org ${tag}`;
  } catch (err) {
    return `agent-org (version unreadable: ${String((err as Error | null | undefined)?.message ?? err).split("\n")[0]})`;
  }
}

/**
 * THE VERSION THE TOOL IS RUNNING: the newest release tag pointing at HEAD, or `null` when HEAD is no release. This is the producer #928's readings and the
 * liaison's "what's going on?" (a11ign/a11ign#3420) call; `git describe --tags --exact-match` names ONE tag when several point at HEAD, and this names the
 * newest release among them.
 * Run from a version folder (`versionFolderOf`) and left to default, it is the folder's name when that is a release, and `null` for a `main-<sha>` one: there is no git to ask.
 * @param [run] git, in the directory whose version is asked (this tool's own when left to default)
 * @returns `vX.Y.Z`
 */
export function liveToolVersion(run?: (args: string[]) => string): string | null {
  const folder = run === undefined ? versionFolderOf(TOOL_SRC) : null;
  if (folder !== null) return isReleaseTag(folder) ? folder : null;
  return (run ?? gitIn(TOOL_SRC))(["tag", "--points-at", "HEAD"]).split("\n").filter(isReleaseTag).toSorted(compareReleaseTags).at(-1) ?? null;
}

/**
 * THE RELEASE A VERSION FOLDER IS NAMED FOR, when the tool at `src` (a `src` directory) runs from `<tool>/versions/<name>/src`, as every unit does through `<tool>/current` (HEY-110). That folder is
 * not a git checkout, so `git tag --points-at HEAD` there fails; its name is the version. Null for a checkout. Spelled out here, and not read through `versionNameOf`, because `install/tool-versions.ts`
 * would put the install paths in the closure of every tick (see the head of this file).
 */
export function versionFolderOf(src: string): string | null {
  const root = dirname(src);
  return basename(dirname(root)) === "versions" ? basename(root) : null;
}
