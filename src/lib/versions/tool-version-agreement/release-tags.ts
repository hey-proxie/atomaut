/** The newest release every reading is compared with: the tool's remote tags, and when the newest was cut. */
import { rows } from "../../../plugins/rows.ts";
import { chooseReleaseTag, LATEST } from "../release-tag.ts";
import type { GitCall } from "../tool-version.types.ts";
import type { RemoteTagReaders, RemoteTags, TagCutSources, ToolHost } from "../tool-version-agreement.types.ts";
import { defaultGh, quietGit } from "./host-commands.ts";

export const MS_PER_SECOND = 1000;

/**
 * The tool's REMOTE tag names and when the newest was cut. The list is `git ls-remote --tags --refs origin` in the tool's checkout; the time is the tag's own date when the
 * checkout holds it (release tags are lightweight tags on the release commit, so its commit date IS the cut: measured on v0.23.0, commit 20:15:26Z, GitHub Release 20:15:29Z), else
 * the GitHub Release's `published_at`.
 * @param host the host's tool checkout
 * @param host.tool the tool's checkout
 * @param options the reader's options
 * @param options.git reads the tool's git history
 * @param options.repo the `owner/name` of the tool's repository
 */
export function readRemoteTags({ tool }: ToolHost, { git = quietGit(tool), repo: repository = "a11ign/agent-org" }: RemoteTagReaders = {}): RemoteTags {
  const tags = remoteTagNames(git);
  if (tags === null) return { tags: null, newestCutAt: null };
  const newest = chooseReleaseTag(tags, LATEST);
  return { tags, newestCutAt: newest === null ? null : tagCutAt(newest, { git, repo: repository }) };
}

function remoteTagNames(git: GitCall): string[] | null {
  try {
    return git(["ls-remote", "--tags", "--refs", "origin"]).split("\n").map((line) => line.split("\trefs/tags/", 2)[1]).filter(Boolean);
  } catch {
    return null;
  }
}

/**
 * When a tag was cut, epoch ms, or `null` when neither source could say.
 * @param tag the release tag
 * @param options the sources the cut time is read from
 * @param options.git reads the tool's git history
 * @param options.repo the `owner/name` of the tool's repository
 */
function tagCutAt(tag: string, { git, repo }: TagCutSources): number | null {
  return localTagCutAt(tag, git) ?? releasePublishedAt(tag, repo);
}

/**
 * When the checkout holds the tag, its cut time in epoch ms, or `null` when the checkout cannot say: the release is the second source, and its own refusal is the `null`.
 * @param tag the release tag
 * @param git runs a git command in the tool's checkout
 */
function localTagCutAt(tag: string, git: GitCall): number | null {
  try {
    const local = git(["for-each-ref", "--format=%(creatordate:unix)", `refs/tags/${tag}`]).trim();
    return local === "" ? null : Number(local) * MS_PER_SECOND;
  } catch {
    return null;
  }
}

function releasePublishedAt(tag: string, repository: string): number | null {
  try {
    return rows().releasePublishedAtOf({ repo: repository, tag, run: defaultGh });
  } catch {
    return null;
  }
}
