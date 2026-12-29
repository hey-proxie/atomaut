import { isKeyed } from "../ledger/ledger.ts";
import type { LedgerLine } from "../ledger/ledger.types.ts";
import type { ReleaseAnswer } from "./answers.types.ts";
import type { ReleaseNote, ReleaseReading, ReleasesObservation, ReleasesOptions, RepositoryReadingQuery } from "./releases.types.ts";
import { answerOf, instant, isReleaseAnswer, observe } from "./stall.ts";
import type { Observation } from "./stall.types.ts";

export const RELEASE_KIND = "release";
const KEY_PREFIX = "release:";
const BASELINE_PREFIX = "release-baseline:";
const SUMMARY_LIMIT = 240;
const ELLIPSIS = "…";
const NO_SUMMARY = "(no summary was written)";
/** A changeset's bullet opens with the short hash of the commit that added it: `- 7105923: The isolation gate's copy …`. */
const COMMIT_PREFIX = /^[0-9a-f]{7,40}:\s+/;
const LIST_MARKER = /^\s*(?:[-*+]|\d+[.)])\s+/;
const SENTENCE_END = /(?<=[.!?])\s/;

/**
 * What the ledger holds from earlier runs: every `release:` and `release-baseline:` key a `source-note` line recorded. A release that was TOLD is not
 * here and does not need to be: the core's own ledger refuses it as a duplicate.
 * @param history the ledger lines from earlier runs
 */
export function seenKeys(history: LedgerLine[]): Set<string> {
  return new Set(history
    .filter(isKeyed)
    .filter((line) => line.kind === "source-note" && (line.key.startsWith(KEY_PREFIX) || line.key.startsWith(BASELINE_PREFIX)))
    .map((line) => line.key));
}

/**
 * One event per release not yet seen, the oldest first. A repository whose read fails yields no event and is named in `cannotAsk`, never read as "nothing new".
 * A failed read records nothing, so the next tick reads that repository as a first run, which is the safe way to be wrong.
 * `notes` are the ledger lines to write; the watcher records each once.
 * @param options the repositories to read and what the ledger already holds
 * @param options.repos the `owner/name` of each repository
 * @param options.listReleases returns a repository's releases as GitHub gives them
 * @param options.seen the keys the ledger already holds
 * @param options.log receives the log lines of the reads
 */
export async function observeReleases({ repos, listReleases, seen, log = () => {} }: ReleasesOptions): Promise<ReleasesObservation> {
  const parts = await Promise.all(repos.map((repository) => observe(
    `release:${repository}`,
    async () => [readRepository({ repo: repository, releases: toldOldestFirst(await listReleases(repository)), seen })],
    log,
  )));
  return mergeReadings(parts);
}

function mergeReadings(parts: Observation[]): ReleasesObservation {
  const readings = parts.flatMap((part) => part.events as unknown as ReleaseReading[]);
  return {
    events: readings.flatMap((reading) => reading.events),
    notes: readings.flatMap((reading) => reading.notes),
    cannotAsk: parts.flatMap((part) => part.cannotAsk),
  };
}

function readRepository({ repo, releases, seen }: RepositoryReadingQuery): ReleaseReading {
  if (!seen.has(baselineKey(repo))) return { events: [], notes: baselineNotes(repo, releases) };
  const fresh = releases.filter((release) => !seen.has(releaseKey(repo, release.tag_name)));
  return { events: fresh.map((release) => eventOf(repo, release)), notes: [] };
}

export function releaseKey(repository: string, tag: string): string {
  return `${KEY_PREFIX}${repository}@${tag}`;
}

function eventOf(repository: string, release: ReleaseAnswer): Record<string, unknown> {
  const sentence = firstSentence(release.body);
  const named = `${packageOf(repository)} ${versionOf(release.tag_name)} is out`;
  return {
    key: releaseKey(repository, release.tag_name), kind: RELEASE_KIND, severity: "info",
    firstSeenAt: instant(release.published_at ?? release.created_at, `${release.tag_name}.published_at`),
    text: sentence === "" ? `${named} ${NO_SUMMARY}` : `${named}: ${sentence}`,
    links: typeof release.html_url === "string" ? [release.html_url] : [], resolved: false,
  };
}

/**
 * The first sentence of `notes`, or "" when there is none. `notes` is the release's body, as GitHub returns it (null when empty).
 * Empty notes say so in words, because a guess would be told to the chairman as fact.
 * @param notes the release's body, as GitHub returns it
 */
export function firstSentence(notes: unknown): string {
  if (typeof notes !== "string") return "";
  const block = plain(firstBlock(notes).replace(LIST_MARKER, "").replace(COMMIT_PREFIX, "")).trim();
  return fit(block.split(SENTENCE_END)[0] ?? "");
}

/**
 * Drops the markdown a plain-text message would show as noise: a code span's backticks, a bold pair, and a link's address.
 * A lone `*` or `_` stays: `@a11ign/*` and `snake_case` are the words, not emphasis.
 * @param line one line of the release notes
 */
function plain(line: string): string {
  return line.replaceAll(/\[([^\]]+)\]\([^)]*\)/g, "$1").replaceAll('`', "").replaceAll('**', "");
}

/**
 * The first paragraph or bullet that is not a heading, its wrapped lines joined: a changeset's bullet continues onto the next line when it is long.
 * @param notes the release's body as GitHub returns it
 */
function firstBlock(notes: string): string {
  const lines = notes.split(/\r?\n/);
  const start = lines.findIndex((line) => line.trim() !== "" && !line.trimStart().startsWith("#"));
  if (start === -1) return "";
  const block = [lines[start]];
  const following = lines.slice(start + 1);
  for (const line of following) {
    if (line.trim() === "" || LIST_MARKER.test(line) || line.trimStart().startsWith("#")) break;
    block.push(line);
  }
  return block.map((line) => line.trim()).join(" ");
}

/**
 * At most `SUMMARY_LIMIT` characters, cut at a word and marked.
 * @param text the sentence to shorten
 */
function fit(text: string): string {
  if (text.length <= SUMMARY_LIMIT) return text;
  const cut = text.slice(0, SUMMARY_LIMIT - 1);
  return `${cut.slice(0, Math.max(cut.lastIndexOf(" "), 1)).trimEnd()}${ELLIPSIS}`;
}

/**
 * `v0.7.8` is version `0.7.8`: the `v` is the tag's convention and not part of the number.
 * @param tag the release's tag name
 */
function versionOf(tag: string): string {
  return tag.replace(/^v(?=\d)/, "");
}

/**
 * `a11ign/agent-org` is the package `agent-org`.
 * @param repository the `owner/name` of the repository
 */
function packageOf(repository: string): string {
  return repository.slice(repository.indexOf("/") + 1);
}

/**
 * The marker that says this repository has been read once. A count of recorded releases could not say it: a repository with no release yet records
 * none, and its first real one would then look like history.
 * @param repository the `owner/name` of the repository
 */
export function baselineKey(repository: string): string {
  return `${BASELINE_PREFIX}${repository}`;
}

/**
 * The first read of a repository: every release recorded as seen, then the marker last, so a run that stops half way reads the repository as new again.
 * Its old releases are recorded and not told, because telling them at once would be a burst. They are ledger lines the watcher already writes, so there is no second state file.
 * @param repository the `owner/name` of the repository
 * @param releases the releases GitHub returned for it
 */
function baselineNotes(repository: string, releases: ReleaseAnswer[]): ReleaseNote[] {
  const existing = releases.map((release) => ({ key: releaseKey(repository, release.tag_name), reason: "existed before the releases source was enabled: recorded as seen, not told" }));
  const count = existing.length === 1 ? "1 release" : `${existing.length} releases`;
  return [...existing, { key: baselineKey(repository), reason: `first read of ${repository}: ${count} recorded as seen and none told` }];
}

/**
 * The told releases, the oldest first.
 * @param releases what GitHub returned, which must be an array
 */
function toldOldestFirst(releases: unknown): ReleaseAnswer[] {
  if (!Array.isArray(releases)) throw new TypeError("releases: an array was expected");
  return releases.map((release) => answerOf(release, isReleaseAnswer)).filter(isTold)
    .map((release) => ({ release, at: instant(release.published_at ?? release.created_at, `${release.tag_name}.published_at`) }))
    .toSorted((a, b) => a.at - b.at)
    .map(({ release }) => release);
}

/**
 * A published, final release: the only kind the chairman is told about. A draft or pre-release is not recorded either, so one promoted later is a release then, and is told then.
 * @param release a release as GitHub returns it
 */
function isTold(release: ReleaseAnswer): boolean {
  return release.draft !== true && release.prerelease !== true;
}
