// @ts-check
import { isAbsolute } from "node:path";

import { compareReleaseTags, isReleaseTag } from "../../lib/versions/release-tag.ts";
import type { Candidate, InstalledPlugin, PluginEntries } from "./herdr-plugins.types.ts";

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

const sourceRepository = (source: unknown): string | null => (isObject(source) && typeof source.owner === "string" && typeof source.repo === "string" ? `${source.owner}/${source.repo}`.toLowerCase() : null);

/**
 * Whether the entry was installed from `wanted` (`owner/repo`, lower case) by its `source`.
 *
 * @param entry an entry of herdr's `plugins.json`
 * @param wanted the repository to match, as `owner/repo` in lower case
 */
const isInstalledFrom = (entry: unknown, wanted: string): boolean => isObject(entry) && sourceRepository(entry.source) === wanted;

/**
 * Whether the entry has no `source` and its id is the repository's (`owner.repo`): linked by hand, or an old fixture.
 * A copy with no source is matched only when no copy was installed from the repository, and it is never uninstalled in favour of another.
 *
 * @param entry an entry of herdr's `plugins.json`
 * @param wanted the repository to match, as `owner/repo` in lower case
 */
const isNamedFor = (entry: unknown, wanted: string): boolean =>
  isObject(entry) && sourceRepository(entry.source) === null && typeof entry.plugin_id === "string" && entry.plugin_id.toLowerCase() === wanted.replace("/", ".");

const tagOf = (candidate: Candidate): string | null => (candidate.plugin.ref !== null && isReleaseTag(candidate.plugin.ref) ? candidate.plugin.ref : null);

/**
 * The copy of `repo` that counts, or null when it is not installed or the file is not herdr's.
 *
 * @param pluginsJson the text of herdr's `plugins.json`, or null when there is none
 * @param repository the repository, as `owner/repo`
 */
export const installedPlugin = (pluginsJson: string | null, repository: string): InstalledPlugin | null => pluginEntries(pluginsJson, repository)?.current ?? null;

/**
 * The copies of `repo` (`owner/repo`, any case) in the text of herdr's `plugins.json`, or null when it is not installed or the file is not herdr's.
 * herdr keys an install by the manifest id, which a release can rename, leaving the old copy beside the new one with the same source. So copies are matched by the repository they were installed from, the stable key, and every reader of `plugins.json` goes through here so they all pick the same entry.
 *
 * @param pluginsJson the text of herdr's `plugins.json`, or null when there is none
 * @param repository the repository, as `owner/repo`
 */
export function pluginEntries(pluginsJson: string | null, repository: string): PluginEntries | null {
  const plugins = listed(pluginsJson);
  if (plugins === null) return null;
  const wanted = repository.toLowerCase();
  const bySource = plugins.flatMap((entry, index) => (isInstalledFrom(entry, wanted) ? (candidateOf(entry, index) ?? []) : []));
  const found = (bySource.length > 0 ? bySource : plugins.flatMap((entry, index) => (isNamedFor(entry, wanted) ? (candidateOf(entry, index) ?? []) : []))).toSorted(compareCandidates);
  const current = found.at(-1);
  return current === undefined ? null : { current: current.plugin, stale: found.slice(0, -1).map(({ plugin }) => plugin) };
}

/**
 * The plugins `plugins.json` lists, or null when the text is not a list of them.
 *
 * @param pluginsJson the text of herdr's `plugins.json`, or null when there is none
 */
function listed(pluginsJson: string | null): unknown[] | null {
  return pluginsJson === null ? null : parsedList(pluginsJson);
}

function parsedList(pluginsJson: string): unknown[] | null {
  try {
    const parsed: unknown = JSON.parse(pluginsJson);
    return Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function candidateOf(entry: unknown, index: number): Candidate | null {
  if (!isObject(entry) || typeof entry.plugin_id !== "string") return null;
  const source = isObject(entry.source) ? entry.source : {};
  const root = entry.plugin_root;
  const plugin: InstalledPlugin = {
    pluginId: entry.plugin_id,
    ref: typeof source.requested_ref === "string" && source.requested_ref !== "" ? source.requested_ref : null,
    commit: typeof source.resolved_commit === "string" ? source.resolved_commit : null,
    root: typeof root === "string" && isAbsolute(root) ? root : null,
  };
  return { plugin, installedAt: typeof source.installed_unix_ms === "number" ? source.installed_unix_ms : 0, index };
}

/**
 * Orders copies so the CURRENT one sorts last: the highest release tag, then the latest install, then the last in the file. A copy on no release tag sorts below any copy on one.
 *
 * @param candidate one copy to compare
 * @param other the copy it is compared with
 */
function compareCandidates(candidate: Candidate, other: Candidate): number {
  const [left, right] = [tagOf(candidate), tagOf(other)];
  if (left !== null && right !== null && compareReleaseTags(left, right) !== 0) return compareReleaseTags(left, right);
  if ((left === null) !== (right === null)) return left === null ? -1 : 1;
  return candidate.installedAt - other.installedAt || candidate.index - other.index;
}
