// @ts-check
import { compareReleaseTags, isReleaseTag } from "../../lib/release-tag.ts";

/** One breaking line the changelog holds: the release it is under, and the summary. */
export type BreakingLine = Readonly<{ release: string; summary: string }>;

const HEADING = /^## (\d+\.\d+\.\d+)\s*$/;
/** A changesets entry whose summary starts `Breaking:`: `- 1a2b3c4: Breaking: …`, or the same with no commit hash (an entry written by hand). */
const BREAKING_ENTRY = /^- (?:[0-9a-f]{7,40}: )?(Breaking: .*)$/;

/**
 * The breaking lines of the releases after `installed` up to and including `target`, from the changelog text at `target`. `installed` may be no release (a main build, or unknown): then only
 * `target`'s own section is read, since nothing says where the range starts.
 * A release is breaking by its changeset, not its bump level, since in 0.x a minor is already what pinned projects read. A run started before a breaking move may not resume on it, so the move drains while runs are live.
 * @param changelog the changelog text at the target tag
 * @param installed the installed release tag, or null when none is known
 * @param target the release tag being moved to
 */
export function breakingLines(changelog: string, installed: string | null, target: string): BreakingLine[] {
  const found: BreakingLine[] = [];
  let release: string | null = null;
  for (const line of changelog.split("\n")) {
    const heading = HEADING.exec(line);
    if (heading !== null) release = `v${heading[1]}`;
    else found.push(...breakingEntry(line, release).filter((entry) => inRange(entry.release, installed, target)));
  }
  return found;
}

/** The breaking line `line` is under the heading of `release`, as a list of one, or of none. */
function breakingEntry(line: string, release: string | null): BreakingLine[] {
  const entry = BREAKING_ENTRY.exec(line);
  return entry !== null && release !== null ? [{ release, summary: entry[1] }] : [];
}

function inRange(release: string, installed: string | null, target: string): boolean {
  if (!isReleaseTag(release) || !isReleaseTag(target) || compareReleaseTags(release, target) > 0) return false;
  return installed !== null && isReleaseTag(installed) ? compareReleaseTags(release, installed) > 0 : release === target;
}
