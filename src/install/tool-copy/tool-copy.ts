// @ts-check
import { spawnSync } from "node:child_process";
import { realpathSync } from "node:fs";
import { basename } from "node:path";
import { sandboxGitEnv } from "../../lib/git-env.ts";
import { compareReleaseTags, isReleaseTag } from "../../lib/release-tag.ts";
import { currentLink, mirrorPath, toolVersionAt, versionNameOf } from "./tool-versions.ts";

const GIT_TIMEOUT_MS = 10_000;
const SHORT_SHA = 7;
const MAIN_FOLDER = /^main-([0-9a-f]{7,40})$/;

export type GitResult = Readonly<{ status: number | null; stdout: string }>;

/** What a copy was compared with, and how it came out. `copy` and `installed` are display versions (`v0.276.0`, `main@1a2b3c4`). */
export type CopyComparison =
  | Readonly<{ kind: "installed" }>
  | Readonly<{ kind: "no-install" }>
  | Readonly<{ kind: "newer-or-same" | "older"; copy: string; installed: string }>
  | Readonly<{ kind: "unknown"; copy: string; installed: string; reason: string; fix: string }>;

/** The three things a comparison asks of the machine; a test injects each, so no git runs. */
export type CopySeams = Readonly<{
  /** The real path of `path`, or null when it does not resolve. */
  realpath: (path: string) => string | null;
  /** `git -C <cwd> <args>`, with a timeout and a scrubbed environment. */
  git: (cwd: string, args: readonly string[]) => GitResult;
  /** The version a checkout's `package.json` says (`v0.2.0`), or null. */
  packageVersion: (root: string) => string | null;
}>;

export const realCopySeams: CopySeams = {
  realpath: (path) => {
    try {
      return realpathSync(path);
    } catch {
      return null;
    }
  },
  git: (cwd, args) => {
    const result = spawnSync("git", ["-C", cwd, ...args], { encoding: "utf8", timeout: GIT_TIMEOUT_MS, env: sandboxGitEnv(), stdio: ["ignore", "pipe", "ignore"] });
    return { status: result.status, stdout: result.stdout ?? "" };
  },
  packageVersion: (root) => toolVersionAt(root),
};

const succeeded = (result: GitResult): boolean => result.status === 0;
const firstLine = (result: GitResult): string | null => (succeeded(result) ? result.stdout.trim().split("\n")[0] || null : null);

/**
 * How the copy at `copyRoot` stands against the installed tool of `tool` (`<agent-org home>/tool`). A copy is the root a `bin.ts` lives in: a version folder, a checkout, or anything else.
 * Doctor, the install and the bin's guard all ask this one question, so they share it.
 * @param copyRoot the root of the copy being compared
 * @param target the installed tool to compare with
 * @param target.tool the agent-org home's `tool` folder, which holds `current`
 * @param seams the machine's reads, real unless a test injects them
 * @returns `installed` when it is the tool `current` names, `no-install` when there is no `current` (nothing to compare with), else whether it is `older`.
 */
export function compareWithInstalled(copyRoot: string, { tool }: Readonly<{ tool: string }>, seams: CopySeams = realCopySeams): CopyComparison {
  const installedReal = seams.realpath(currentLink(tool));
  if (installedReal === null) return { kind: "no-install" };
  if (seams.realpath(copyRoot) === installedReal) return { kind: "installed" };
  const installedName = versionNameOf(installedReal) ?? basename(installedReal);
  const copy = copyVersion(copyRoot, seams);
  const bothTags = isReleaseTag(copy) && isReleaseTag(installedName);
  if (bothTags) return { kind: compareReleaseTags(copy, installedName) >= 0 ? "newer-or-same" : "older", copy, installed: installedName };
  return byAncestry({ tool, copyRoot, copy, installedName }, seams);
}

/**
 * The version a copy displays as: its version folder's name, else its exact tag, else `main@<short sha>`, else its package's version.
 * @param root the copy's root folder
 * @param seams the machine's reads, real unless a test injects them
 */
export function copyVersion(root: string, seams: CopySeams = realCopySeams): string {
  const folder = versionNameOf(root);
  if (folder !== null) return folder;
  const tag = firstLine(seams.git(root, ["describe", "--tags", "--exact-match"]));
  if (tag !== null) return tag;
  const sha = firstLine(seams.git(root, ["rev-parse", `--short=${SHORT_SHA}`, "HEAD"]));
  return sha !== null ? `main@${sha}` : seams.packageVersion(root) ?? "an unknown version";
}

/**
 * Orders a copy by git ancestry, since a checkout of `main` says `0.2.0` in its package.json, and a version number cannot place it against a release.
 * Exit status 1 means not an ancestor; any other status means git lacks the commit or could not run, which is not the same as older. A copy that lacks the commit is `unknown`, and `unknown` is refused as older: a copy not shown to be newer is not allowed.
 * @param target the copy and the installed version it is compared with
 * @param target.tool the agent-org home's `tool` folder
 * @param target.copyRoot the root of the copy
 * @param target.copy the copy's display version
 * @param target.installedName the installed version's folder name or tag
 * @param seams the machine's reads, real unless a test injects them
 */
function byAncestry({ tool, copyRoot, copy, installedName }: Readonly<{ tool: string; copyRoot: string; copy: string; installedName: string }>, seams: CopySeams): CopyComparison {
  const unknown = (reason: string, fix: string): CopyComparison => ({ kind: "unknown", copy, installed: installedName, reason, fix });
  const source = installedSource(tool, installedName, seams);
  if (source === null) return unknown(`the install's mirror (${mirrorPath(tool)}) does not name the commit ${installedName} was built from`, `atomaut update`);
  const at = copyCommit(tool, copyRoot, seams);
  if (at === null) return unknown(`${copyRoot} is not a git checkout, so its age cannot be told from ${installedName}`, `use the installed tool: node ${currentLink(tool)}/src/bin.ts`);
  const ancestry = seams.git(at.repo, ["merge-base", "--is-ancestor", source, at.commit]);
  if (succeeded(ancestry)) return { kind: "newer-or-same", copy, installed: installedName };
  if (ancestry.status === 1) return { kind: "older", copy, installed: installedName };
  return unknown(`${copyRoot} does not hold ${installedName}'s source commit ${source.slice(0, SHORT_SHA)}`, `git -C ${copyRoot} fetch origin --tags`);
}

/**
 * The commit a copy is at, and the repository that holds it: the mirror for a release or `main-<sha>` folder, the copy itself otherwise.
 * @param tool the agent-org home's `tool` folder
 * @param root the copy's root folder
 * @param seams the machine's reads, real unless a test injects them
 */
function copyCommit(tool: string, root: string, seams: CopySeams): { repo: string; commit: string } | null {
  const folder = versionNameOf(root);
  const main = folder === null ? null : MAIN_FOLDER.exec(folder);
  if (main !== null) return { repo: mirrorPath(tool), commit: main[1] };
  const fromMirror = folder !== null && isReleaseTag(folder);
  const repo = fromMirror ? mirrorPath(tool) : root;
  const commit = firstLine(seams.git(repo, ["rev-parse", "--verify", "--quiet", fromMirror ? `${folder}^{commit}` : "HEAD"]));
  return commit === null ? null : { repo, commit };
}

/**
 * The commit the installed release was built from: a `main-<sha>` folder's sha, else the first parent of the tag's commit in the mirror. Null when the mirror cannot say.
 * @param tool the agent-org home's `tool` folder
 * @param name the installed version's folder name or tag
 * @param seams the machine's reads, real unless a test injects them
 */
function installedSource(tool: string, name: string, seams: CopySeams): string | null {
  const main = MAIN_FOLDER.exec(name);
  if (main !== null) return main[1];
  return firstLine(seams.git(mirrorPath(tool), ["rev-parse", "--verify", "--quiet", `${name}^{commit}^1`]));
}
