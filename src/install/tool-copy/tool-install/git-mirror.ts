// @ts-check
/** The bare mirror in `<tool>/repo.git`: making it, fetching it, what it holds, and where its releases are. */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";

import { sandboxGitEnvironment } from "../../../lib/git-environment.ts";
import { releasesUrl } from "../../update/ui-asset.ts";
import type { UiSource } from "../../update/ui-asset.types.ts";
import type { Exec, Git } from "../tool-install.types.ts";
import { mirrorPath } from "../tool-versions.ts";

/**
 * git in `<tool>/repo.git`.
 *
 * @param tool the tool's install directory, which holds the mirror
 * @param exec runs the program, as `execFileSync` does by default
 */
export const mirrorGit = (tool: string, exec: Exec = execFileSync): Git => (commandArguments) =>
  String(exec("git", ["-C", mirrorPath(tool), ...commandArguments], { encoding: "utf8", env: sandboxGitEnvironment(), stdio: ["ignore", "pipe", "pipe"], maxBuffer: 256 * 1024 * 1024 }));

/**
 * Make the mirror when there is none, from `remote` (a clone's `origin`, or the repository `install.sh` names), and say so. A mirror that is there is left as it is. A bare clone keeps no branch
 * refspec, so each fetch names what it wants (`fetchMirror`).
 *
 * @param tool the tool's install directory, where the mirror goes
 * @param remote the repository the mirror is cloned from
 * @param exec runs the clone, as `execFileSync` does by default
 */
export function didSeedMirror(tool: string, remote: string, exec: Exec = execFileSync): boolean {
  if (existsSync(join(mirrorPath(tool), "HEAD"))) return false;
  mkdirSync(tool, { recursive: true });
  exec("git", ["clone", "--bare", "--quiet", "--", remote, mirrorPath(tool)], { cwd: tool, env: sandboxGitEnvironment(), stdio: ["ignore", "pipe", "pipe"] });
  return true;
}

/**
 * Fetch the release tags into the mirror (`--tags` NAMES them: a release commit is reachable from no branch), and `main` on the main channel. `--force`: a tag the remote moved is the remote's word.
 *
 * @param git runs git in the mirror
 * @param channel the channel to fetch: `release`, or `main` with its branch
 */
export function fetchMirror(git: Git, channel: "release" | "main"): void {
  git(["fetch", "--force", "--tags", "--quiet", "origin", ...(channel === "main" ? ["+refs/heads/main:refs/heads/main"] : [])]);
}

/**
 * The tags the mirror holds.
 *
 * @param git runs git in the mirror
 */
export const mirrorTags = (git: Git): string[] => git(["tag", "--list"]).split("\n").filter((name) => name !== "");

/**
 * The short commit `main` is at in the mirror, for the main channel's folder name `main-<sha>`.
 *
 * @param git runs git in the mirror
 */
export const mainVersionName = (git: Git): string => `main-${git(["rev-parse", "--short=8", "refs/heads/main"]).trim()}`;

/**
 * Where the UI builds are fetched from: `ATOMAUT_RELEASES_URL`, else the releases of the repository the mirror was cloned from (A11-191).
 *
 * @param tool the tool's install directory, which holds the mirror
 * @param environment the environment, where `ATOMAUT_RELEASES_URL` is read
 * @param exec runs git to read the mirror's origin, as `execFileSync` does by default
 */
export const mirrorUiSource = (tool: string, environment: NodeJS.ProcessEnv = process.env, exec: Exec = execFileSync): UiSource => ({ releases: () => releasesUrl(originOf(tool, exec), environment), exec });

/**
 * The URL the mirror was cloned from, or null when it has none.
 *
 * @param tool the tool's install directory, which holds the mirror
 * @param exec runs git to read the mirror's origin
 */
function originOf(tool: string, exec: Exec): string | null {
  try {
    return String(exec("git", ["-C", mirrorPath(tool), "remote", "get-url", "origin"], { encoding: "utf8", env: sandboxGitEnvironment(), stdio: ["ignore", "pipe", "pipe"] })).trim();
  } catch {
    return null;
  }
}
