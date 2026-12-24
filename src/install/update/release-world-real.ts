/** module: test support. The {@link ReleaseWorld} of real programs: what the end-to-end tests of the update run on, and what the stand-in is held to. */
import { execFileSync } from "node:child_process";
import { sandboxGitEnv } from "../../lib/git-env.ts";
import { publishUiAsset, startReleaseServer } from "../fixtures/release-server.ts";
import type { ReleaseWorld } from "./release-world.ts";

const ENV = sandboxGitEnv({ GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null" });
const IDENTITY = ["-c", "user.name=fixture", "-c", "user.email=fixture@example.invalid"];

const gitIn = (cwd: string) => (args: string[]): string => execFileSync("git", args, { cwd, env: ENV, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });

export const realWorld = (): ReleaseWorld => ({
  exec: execFileSync, gitIn, init, commit,
  tag: (work, name) => { gitIn(work)(["tag", name]); },
  clone: (work, dir) => { execFileSync("git", ["clone", "--quiet", work, dir], { env: ENV, stdio: "pipe" }); },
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
