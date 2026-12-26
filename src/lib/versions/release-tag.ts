/**
 * Pure, with no imports, so `host-config.mjs` (a leaf) can validate `toolVersion` with the same pattern `update-tool.mjs` selects by.
 */

/** `toolVersion`'s default: follow the newest release tag. */
export const LATEST = "latest";

/**
 * A release is `v<major>.<minor>.<patch>` and nothing else, as `release.yml` cuts it. A pre-release, a moving name or a bare `0.7.8` is never selected or accepted as a pin.
 */
const RELEASE_TAG = /^v(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;

export const isReleaseTag = (name: string): boolean => RELEASE_TAG.test(name);

/**
 * Whether a `host.json` `toolVersion` is one the tool knows: `"latest"` or one release tag.
 * @param value the `toolVersion` read from `host.json`, of any type
 */
export const isToolVersion = (value: unknown): boolean => value === LATEST || (typeof value === "string" && isReleaseTag(value));

const fields = (tag: string): number[] => (RELEASE_TAG.exec(tag) as RegExpExecArray).slice(1).map(Number);

/**
 * The tag a `toolVersion` selects among the tags a checkout holds, or `null` when there is none: the newest release tag for `"latest"`, and for a pin exactly
 * that tag. `null` is "refuse", never "fall back": an absent pin is not the newest tag, and no tag is not `origin/main`.
 * @param tags every tag name, of any shape
 * @param toolVersion the pin to select: `latest`, or one release tag
 */
export function chooseReleaseTag(tags: string[], toolVersion: string): string | null {
  const releases = tags.filter(isReleaseTag);
  if (toolVersion !== LATEST) return releases.includes(toolVersion) ? toolVersion : null;
  return releases.toSorted(compareReleaseTags).at(-1) ?? null;
}

/**
 * Order two release tags numerically, field by field: a lexical sort gets `v0.7.10` and `v0.7.9` backwards.
 * @param leftTag the release tag compared first
 * @param rightTag the release tag it is compared to
 */
export function compareReleaseTags(leftTag: string, rightTag: string): number {
  const [left, right] = [fields(leftTag), fields(rightTag)];
  return left.map((part, index) => part - right[index]).find((difference) => difference !== 0) ?? 0;
}
