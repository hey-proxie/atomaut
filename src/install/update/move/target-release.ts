/** Which release the move is to: the one asked for, or the newest released one. */

import { attempt } from "../../../lib/attempt.ts";
import { chooseReleaseTag, compareReleaseTags, isReleaseTag, LATEST } from "../../../lib/versions/release-tag.ts";
import { mainVersionName, mirrorTags } from "../../tool-copy/tool-install/git-mirror.ts";
import { toolVersionAt } from "../../tool-copy/tool-versions.ts";
import type { Choice, NewestRelease } from "../../update.types.ts";
import { UpdateRefusalError } from "../dependencies.ts";
import type { Channel, UpdateDependencies } from "../index.types.ts";
import { doesDeclareUiBuildIn } from "../ui-asset.ts";

const refuseNoRelease = (tags: readonly string[], wanted: string): never => {
  const why = wanted === LATEST ? `it holds no release tag after fetching them; the tags it has: ${tags.join(", ") || "none"}` : `${wanted} is not a release it holds; the release tags it has: ${tags.filter(isReleaseTag).join(", ") || "none"}`;
  throw new UpdateRefusalError(`atomaut was not moved: ${why}. It stays where it is and does not fall back to main.`);
};

/**
 * The version this install is at: the folder `current` names, else the version of the code running this (an install that has not migrated).
 * @param dependencies what names the installed version
 */
export const installedName = (dependencies: UpdateDependencies): string | null => dependencies.current() ?? toolVersionAt(dependencies.root);

/**
 * The release the move is to, or the main build. REFUSES when the mirror holds no such release: no fallback to `origin/main`, the host runs a release or the last one it ran. A named version (`--version`
 * or the host file's `toolVersion`) is the person's choice and is targeted as it is; following the newest targets the newest released one.
 * @param dependencies what reads the mirror's tags and the pinned version
 * @param version the release tag asked for, or undefined
 * @param channel `release` or `main`
 */
export function choose(dependencies: UpdateDependencies, version: string | undefined, channel: Channel): Choice {
  if (channel === "main") return { target: { name: mainVersionName(dependencies.git), ref: "refs/heads/main" }, latest: "main", notReleased: [] };
  const wanted = version ?? dependencies.pinned() ?? LATEST;
  const tags = mirrorTags(dependencies.git);
  const tag = chooseReleaseTag(tags, wanted);
  if (tag === null) return refuseNoRelease(tags, wanted);
  const newestFirst = tags.filter(isReleaseTag).toSorted((a, b) => compareReleaseTags(b, a));
  if (wanted !== LATEST) return { target: { name: tag, ref: `refs/tags/${tag}` }, latest: newestFirst[0], notReleased: [] };
  const released = newestReleased(dependencies, newestFirst, installedName(dependencies));
  return { target: { name: released.tag, ref: `refs/tags/${released.tag}` }, latest: released.tag, notReleased: released.notReleased };
}

/**
 * The newest RELEASED release (A11-284). A tag exists minutes before CI attaches its UI build, and a release counts as released only once the build it declares is attached, so the tags are walked
 * newest first, each one that awaits its build is skipped, and the walk stops at the installed version, which is never asked about and never gone below. An installed version that is not one of the
 * tags (a main build, a checkout) gives the walk nothing to stop at, so it is not walked: the newest tag is the answer and the build reports why it cannot be had.
 * @param dependencies what asks whether a release has its UI build
 * @param newestFirst the release tags, newest first
 * @param installed the installed version, or null when none is known
 */
function newestReleased(dependencies: UpdateDependencies, newestFirst: readonly string[], installed: string | null): NewestRelease {
  const [newest = ""] = newestFirst;
  if (installed === null || !newestFirst.includes(installed)) return { tag: newest, notReleased: [] };
  const tag = newestFirst.find((candidate) => candidate === installed || !isAwaitingUiBuild(dependencies, candidate)) ?? newest;
  return { tag, notReleased: newestFirst.slice(0, newestFirst.indexOf(tag)) };
}

/**
 * Whether the release `tag` is yet to be released (A11-284): it declares a UI build (`atomaut.shipsUiBuild` in its `package.json`) and CI has not attached it. A manifest that cannot be read and a probe that cannot tell are not "not yet": the tag is targeted and the build reports the real failure.
 * @param dependencies what reads the tag's manifest and its UI build
 * @param tag the release tag
 */
function isAwaitingUiBuild(dependencies: UpdateDependencies, tag: string): boolean {
  const manifest = attempt(() => dependencies.git(["show", `refs/tags/${tag}:package.json`]));
  return manifest.ok && doesDeclareUiBuildIn(manifest.value) && dependencies.released(tag) === "not-yet";
}

/**
 * Says each release this update left alone because CI has not attached its UI build yet (A11-284): not an error, it is how every release looks for a few minutes.
 * @param dependencies the output the lines are said to
 * @param tags the releases left alone
 * @param staysAt the version `current` stays at, or null when it moves
 */
export function sayNotReleased(dependencies: UpdateDependencies, tags: readonly string[], staysAt: string | null): void {
  const then = staysAt === null ? "the next update tries again" : `atomaut stays at ${staysAt} and the next update tries again`;
  for (const tag of tags) dependencies.out.log(`atomaut update: ${tag} has not attached its UI build yet, so it is not released until it has; ${then}`);
}
