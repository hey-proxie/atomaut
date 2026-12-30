/**
 * The throwaway remote the check updates from: this checkout's files, and the releases cut on it.
 */

import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname,join } from "node:path";
import { fileURLToPath } from "node:url";

import { sandboxGitEnvironment } from "../../src/lib/git-environment.ts";
import { withoutKeys } from "../../src/lib/values/without-keys.ts";
import type { Layout } from "../board-update-check-run.ts";
import type { Release, ReleaseCut } from "./remote.types.ts";

export const CHECKOUT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");

const GIT_ENV = sandboxGitEnvironment({ GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null" });

const gitIn = (cwd: string) => (arguments_: string[]): string => String(spawnSync("git", arguments_, { cwd, env: GIT_ENV, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).stdout);

/**
 * The throwaway remote: this checkout's tracked files, committed and tagged as the first release; `release` cuts the next, whose changelog line starts with `summary` (`Breaking: ` marks a breaking release).
 * The `atomaut` key is removed from the manifest, because the install stand-in links the UI build in, not from a GitHub Release.
 * @param layout the run's layout
 */
export function makeRemote(layout: Layout): Release {
  const git = gitIn(layout.remote);
  mkdirSync(layout.remote, { recursive: true });
  git(["init", "--quiet", "--initial-branch=main"]);
  copyCheckoutFiles(layout.remote);
  withoutAtomautKey(layout.remote);
  const release = (version: string, summary = "") => cutRelease({ remote: layout.remote, git, version, summary });
  release("0.273.0");
  return release;
}

function copyCheckoutFiles(remote: string): void {
  const files = gitIn(CHECKOUT)(["ls-files", "-z", "--cached", "--others", "--exclude-standard"]).split("\0").filter((file) => file !== "" && !file.startsWith("ui/captures/") && existsSync(join(CHECKOUT, file)));
  for (const file of files) cpSync(join(CHECKOUT, file), join(remote, file), { recursive: true });
}

function withoutAtomautKey(remote: string): void {
  const manifest = join(remote, "package.json");
  const shipped = JSON.parse(readFileSync(manifest, "utf8")) as Record<string, unknown>;
  writeFileSync(manifest, `${JSON.stringify(withoutKeys(shipped, "atomaut"), null, 2)}\n`);
}

function cutRelease({ remote, git, version, summary }: ReleaseCut): void {
  const changelog = join(remote, "CHANGELOG.md");
  writeFileSync(changelog, readFileSync(changelog, "utf8").replace("# atomaut\n", () => `# atomaut\n\n## ${version}\n\n### Minor Changes\n\n- 1a2b3c4: ${summary}release ${version}\n`));
  writeFileSync(join(remote, "RELEASE"), `${version}\n`);
  git(["add", "-A"]);
  git(["-c", "user.name=fixture", "-c", "user.email=fixture@example.invalid", "commit", "--quiet", "-m", `v${version}`]);
  git(["tag", `v${version}`]);
}
