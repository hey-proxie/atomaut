/** module: test support. The {@link ReleaseWorld} of real programs: what the end-to-end tests of the update run on, and what the stand-in is held to. */
import { execFileSync, spawnSync } from "node:child_process";
import { dirname } from "node:path";

import { sandboxGitEnvironment } from "../../lib/git-environment.ts";
import { publishUiAsset, startReleaseServer } from "../fixtures/release-server.ts";
import type { ReleaseWorld } from "./release-world.types.ts";
import type { NodeScriptOptions } from "./release-world-real.types.ts";

const ENV = sandboxGitEnvironment({ GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null" });
const IDENTITY = ["-c", "user.name=fixture", "-c", "user.email=fixture@example.invalid"];

const gitIn = (cwd: string) => (commandArguments: string[]): string => execFileSync("git", commandArguments, { cwd, env: ENV, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });

export const realWorld = (): ReleaseWorld => ({
  exec: execFileSync, gitIn, init, commit,
  tag: (work, name) => { gitIn(work)(["tag", name]); },
  clone: (work, directory) => { execFileSync("git", ["clone", "--quiet", work, directory], { cwd: dirname(work), env: ENV, stdio: "pipe" }); },
  serve: startReleaseServer,
  publish: publishUiAsset,
});

function init(work: string): void {
  const git = gitIn(work);
  git(["init", "--quiet", "--initial-branch=main"]);
  git(["config", "gc.auto", "0"]);
}

function commit(work: string, message: string): void {
  const git = gitIn(work);
  git(["add", "-A"]);
  git([...IDENTITY, "commit", "--quiet", "-m", message]);
}

/**
 * Run `script` on the node this process runs on, as a unit does.
 * @param script the program's path
 * @param options where it runs and with what environment; this process's when left out
 */
export const runNodeScript = (script: string, options: NodeScriptOptions = {}) => spawnSync(process.execPath, [script], { encoding: "utf8", ...options });
