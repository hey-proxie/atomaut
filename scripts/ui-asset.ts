// @ts-check
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { gzipSync } from "node:zlib";
import { compareCodeUnits } from "../src/lib/code-unit-order.ts";
import type { PackedFiles, TaggedCommit, TagGit } from "./ui-asset.types.ts";
export type { TagGit } from "./ui-asset.types.ts";

const RELEASE_TAG = /^v(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;

/** The tarball's name for `tag`: `install.sh`, `atomaut update` and the release workflow all write it this way. */
export const assetName = (tag: string): string => `atomaut-ui-${tag}.tar.gz`;

const git = (arguments_: string[], cwd: string): string => execFileSync("git", arguments_, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });

const lines = (text: string): string[] => text.split("\n").filter((line) => line !== "");

/** The commit and first parent of a `rev-list --parents` `line`, which holds the commit and then its parents in order. */
export function taggedCommitOf(line: string): TaggedCommit {
  const [commit, firstParent = ""] = line.split(" ", 2);
  return { commit, firstParent };
}

export const tagGitCli: TagGit = {
  commitOf: (sha, cwd) => git(["rev-parse", "--verify", `${sha}^{commit}`], cwd).trim(),
  taggedCommits: (cwd) => lines(git(["rev-list", "--no-walk", "--parents", "--tags=v*"], cwd)).map(taggedCommitOf),
  tagsAt: (commit, cwd) => lines(git(["tag", "--points-at", commit], cwd)),
};

/**
 * `sha256sum`'s format: the hex digest, two spaces, the file's name.
 *
 * @param bytes the file's contents
 * @param name the file's name, as the checksum line shows it
 */
export const checksumLine = (bytes: Uint8Array, name: string): string => `${createHash("sha256").update(bytes).digest("hex")}  ${name}\n`;

function main(arguments_: readonly string[]): void {
  const [command, ...rest] = arguments_;
  if (command === "released-tag" && rest.length === 1) {
    const tag = releasedTag(rest[0]);
    if (tag !== null) console.log(tag);
  } else if (command === "pack" && rest.length === 3) {
    const files = pack(rest[0], rest[1], rest[2]);
    console.log(`${files.tarball}\n${files.checksum}`);
  } else {
    throw new Error("usage: ui-asset.ts released-tag <sha> | ui-asset.ts pack <dist> <tag> <out>");
  }
}

/**
 * Write the tarball of the build at `distribution` and its checksum into `out`. REFUSES a `distribution` with no `index.html`, which is not a build of the board UI, and a `tag` that is not a release tag or `dry-run`.
 * Both `release.yml` and `ci.yml` call it, so a pull request's dry run is the release's own step.
 *
 * @param distribution the build's directory
 * @param tag the release tag, or `dry-run`
 * @param out the directory the two files are written into
 * @returns the two files' paths
 */
export function pack(distribution: string, tag: string, out: string): PackedFiles {
  refusePack(distribution, tag);
  mkdirSync(out, { recursive: true });
  const name = assetName(tag);
  const file = join(out, name);
  writeFileSync(file, tarball(distribution));
  writeFileSync(`${file}.sha256`, checksumLine(readFileSync(file), name));
  return { tarball: file, checksum: `${file}.sha256` };
}

/**
 * Throws what {@link pack} refuses, before anything is written.
 *
 * @param distribution the build's directory
 * @param tag the release tag, or `dry-run`
 */
export function refusePack(distribution: string, tag: string): void {
  if (!existsSync(join(distribution, "index.html"))) throw new Error(`${distribution} holds no index.html, so it is not a build of the board UI`);
  if (tag !== "dry-run" && !RELEASE_TAG.test(tag)) throw new Error(`${tag} is not a release tag such as v0.3.0`);
}

/**
 * The build at `distribution` as a deterministic tar.gz: sorted entries, owner 0, mtime 0, modes 644 and 755 whatever the umask. GNU tar, which a CI runner has.
 * Its root holds the build's own files, because `install.sh` and `atomaut update` unpack it as it is into `versions/<tag>/ui-build/`.
 *
 * @param distribution the build's directory
 */
function tarball(distribution: string): Buffer {
  const tar = execFileSync("tar", ["--sort=name", "--owner=0", "--group=0", "--numeric-owner", "--mtime=@0", "--mode=u=rwX,go=rX", "-cf", "-", "-C", distribution, "."], { maxBuffer: 1024 * 1024 * 1024, stdio: ["ignore", "pipe", "pipe"] });
  return gzipSync(tar, { level: 9 });
}

/**
 * The tag a push of `sha` released, or null when it released nothing. More than one is refused: the Release these files go to would be a guess.
 *
 * @param sha the pushed commit
 * @param cwd the repository to read
 * @param asked what answers for git
 * @throws when the push released more than one tag
 */
// eslint-disable-next-line unicorn/prefer-options-parameter -- the tests of this module, which another person is rewriting, call it as (sha, cwd, asked), so the signature stays
export function releasedTag(sha: string, cwd: string = process.cwd(), asked: TagGit = tagGitCli): string | null {
  const tags = releasedTags(sha, cwd, asked);
  if (tags.length > 1) throw new Error(`${sha} has more than one release tag on top of it (${tags.join(", ")}), so the Release the UI build belongs to is not known`);
  return tags[0] ?? null;
}

/**
 * The release tags (`vX.Y.Z`) cut on top of `sha` in the repository at `cwd`: a tag whose commit has `sha` as its first parent. A tag on another parent, or on `sha` itself, is not one.
 * The shared per-merge workflow declares no output, so the release job learns its tag here.
 *
 * @param sha the pushed commit
 * @param cwd the repository to read
 * @param asked what answers for git
 */
// eslint-disable-next-line unicorn/prefer-options-parameter -- the tests of this module, which another person is rewriting, call it as (sha, cwd, asked), so the signature stays
export function releasedTags(sha: string, cwd: string = process.cwd(), asked: TagGit = tagGitCli): string[] {
  const full = asked.commitOf(sha, cwd);
  const onTop = asked.taggedCommits(cwd).filter(({ firstParent }) => firstParent === full);
  return onTop.flatMap(({ commit }) => asked.tagsAt(commit, cwd)).filter((tag) => RELEASE_TAG.test(tag)).toSorted(compareCodeUnits);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  try {
    main(process.argv.slice(2));
  } catch (error) {
    console.error(`ui-asset: ${(error as Error).message}`);
    process.exitCode = 1;
  }
}
