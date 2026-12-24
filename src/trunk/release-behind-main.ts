// @ts-check
/**
 * It imports no org-health or work-gate name, so both can import it.
 * `TEST_FILE`, the releasable-path test, `NO_RELEASE_LINE` and `PLACEHOLDER` are copied, not shared, from a11ign/toolchain's `scripts/changeset-required.mjs`, because this reads a commit where the gate reads a pull request's diff, from the same four rules: a change there must reach this file, and the test file pins the copy.
 */
import { execFileSync } from "node:child_process";
import { readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { rows } from "../plugins/rows.ts";

/** The age of the oldest unreleased commit past which the repository is behind. `ceo`'s figure (#4128); it would not have tripped on the 2 h gap of 2026-10-08, and says so on the row. */
export const BEHIND_AFTER_MS = 24 * 60 * 60 * 1000;
/** How long one read of every repository is reused. The tick is every two minutes; eight repositories at several calls each, every tick, is the pool the org lives on. */
export const READ_INTERVAL_MS = 60 * 60 * 1000;
export const CACHE_FILE = "release-behind-main.json";

const COMMIT_PAGE = 100;
const MAX_PAGES = 3;
/** The commits of one repository whose files and pull request are read, OLDEST FIRST: the oldest decides, and the cost of a repository with a long unreleased tail is bounded. */
const MAX_EXAMINED = 20;
/** `GET /commits/{sha}` lists at most this many files; a commit that lists this many may have been cut, and a cut list cannot show that nothing shipped changed. */
const FILE_LIST_LIMIT = 300;
const RELEASES_WINDOW = 10;
const REGISTRY_TIMEOUT_SECONDS = 90;
const HTTP_OK = "200";
const HTTP_NOT_FOUND = "404";
const MAX_REASON_CHARS = 160;
const SHOWN = 3;
const SHORT_SHA = 9;

const TEST_FILE = /\.(test|spec)\.[^/]*$/;
const CHANGESET_DIR = ".changeset/";
const NO_RELEASE_LINE = /^[ \t]*no-release:[ \t]*(.*?)[ \t]*$/;
const PLACEHOLDER = "<reason>";

/**
 * `isNameReservation` of `dora.ts`, restated because that module runs its readers at import: a `0.0.0-` version is a name held on the registry and is no release.
 * @param version the version to check
 */
const isNameReservation = (version: string) => version.startsWith("0.0.0-");

/** the latest release; `at` is epoch ms of its publish or release time */
export type Release = { name: string, version: string, at: number };
/**
 * a commit made after the release; `touches` is a non-test file under a releasable path; `declared` is the reason of a `no-release:` line in its pull request's body
 */
export type Commit = { sha: string, at: number, pr: number | null, touches: boolean, declared: string | null };
/** `release: null` is a repository that has never released, which is a reading and not a gap */
export type RepoFact = { repo: string, release: Release | null, commits: Commit[], unexamined: number, truncated: boolean } | { repo: string, unreadable: string };
export type Verdict = { repo: string, verdict: "tripped" | "clear" | "unknown", detail: string, discriminator?: string, firstTrippedAt?: number };
/** a `dora` entry of `.agent-org/project.json` */
export type Repository = { repo: string, release: { kind: "npm", package: string } | { kind: "tag" }, releasablePaths: string[] };

/** @param at the instant, epoch ms @returns the instant as an ISO string, without milliseconds */
const iso = (at: number): string => new Date(at).toISOString().replace(/\.\d{3}Z$/, "Z");

/** @param ms an age in epoch ms @returns whole tenths of a day */
const daysOld = (ms: number): number => Math.floor((ms / BEHIND_AFTER_MS) * 10) / 10;

/** @param release the latest release, or null @returns the release as text, with its date, or `never released` */
const releaseText = (release: Release | null): string => (release === null ? "never released" : `${release.name}@${release.version} (${iso(release.at)})`);

/** @param commit the commit @returns the commit's short sha, its date and its pull request */
const commitText = (commit: Commit): string => `${commit.sha.slice(0, SHORT_SHA)} (${iso(commit.at)}${commit.pr === null ? ", no pull request found" : `, #${commit.pr}`})`;

/** @param declared the commits whose pull request declares no-release @returns the text that names them, or empty */
const declaredText = (declared: Commit[]): string => (declared.length === 0 ? ""
  : `; ${declared.length} more DECLARED no-release and read as not behind: ${declared.slice(0, SHOWN).map((c) => `${c.sha.slice(0, SHORT_SHA)} ("${c.declared}")`).join(", ")}${declared.length > SHOWN ? ", ..." : ""}`);

/** @param fact the repository's facts @returns what was not looked at, if anything, so a clear is never read as more than it is */
const limitsText = (fact: Extract<RepoFact, { release: unknown; }>): string => [
  fact.unexamined > 0 ? `${fact.unexamined} newer commit(s) not examined` : "",
  fact.truncated ? `only the newest ${COMMIT_PAGE * MAX_PAGES} commits per path were listed` : "",
].filter(Boolean).join("; ");

/**
 * ONE REPOSITORY'S VERDICT. A commit COUNTS when it touches a shipped file, and is DECLARED when its pull request says `no-release: <reason>`: a declared commit is named in the detail and
 * never trips, or a refactor allowed on purpose would trip for ever on an idle repository. The repository is BEHIND when the oldest commit that counts and is not declared is older than
 * `BEHIND_AFTER_MS`. `firstTrippedAt` is that commit's time plus the window, and the discriminator names it, so a LATER commit does not re-raise the signal.
 * A list cut short with nothing yet found cannot say clear: the commits not examined are NEWER than the ones that were, so they cannot make the oldest older, but nothing was found
 * either way for them, and "clear" is read as "nothing unreleased is old", which is not known.
 * @param fact the repository's facts, as read
 * @param now the time of this tick, epoch ms
 * @returns the repository's verdict, with what it rests on
 */
export function repoVerdict(fact: RepoFact, now: number): Verdict {
  const { repo } = fact;
  if ("unreadable" in fact) return { repo, verdict: "unknown", detail: `${repo}: ${fact.unreadable}` };
  const counting = fact.commits.filter((c) => c.touches);
  const declared = counting.filter((c) => c.declared !== null);
  const behind = counting.filter((c) => c.declared === null);
  const limits = limitsText(fact);
  if (behind.length === 0) return nothingBehindVerdict({ fact, declared, limits });
  const [oldest, ...more] = behind;
  if (now - oldest.at <= BEHIND_AFTER_MS) return { repo, verdict: "clear", detail: `${repo}: the oldest unreleased commit ${commitText(oldest)} is under 24 h old` };
  return behindVerdict({ fact, now, oldest, more, declared, limits });
}

function nothingBehindVerdict({ fact, declared, limits }: { fact: Extract<RepoFact, { release: unknown; }>; declared: Commit[]; limits: string; }): Verdict {
  const note = `${fact.repo}: nothing unreleased counts since ${releaseText(fact.release)}${declaredText(declared)}${limits ? ` (${limits})` : ""}`;
  return { repo: fact.repo, verdict: fact.unexamined > 0 ? "unknown" : "clear", detail: fact.unexamined > 0 ? `${note}; the rest are unread` : note };
}

function behindVerdict({ fact, now, oldest, more, declared, limits }: { fact: Extract<RepoFact, { release: unknown; }>; now: number; oldest: Commit; more: Commit[]; declared: Commit[]; limits: string; }): Verdict {
  const { repo } = fact;
  return { repo, verdict: "tripped", firstTrippedAt: oldest.at + BEHIND_AFTER_MS, discriminator: `${repo}@${oldest.sha}`,
    detail: `${repo} is BEHIND ITS OWN main: latest release ${releaseText(fact.release)}; oldest unreleased commit on a releasable path ${commitText(oldest)}, `
      + `${daysOld(now - oldest.at)} days old; ${more.length} more unreleased${more.length > 0 ? ` (${more.slice(0, SHOWN).map((c) => c.sha.slice(0, SHORT_SHA)).join(", ")}${more.length > SHOWN ? ", ..." : ""})` : ""}${declaredText(declared)}${limits ? ` (${limits})` : ""}` };
}

/** @param err the error that stopped the read @returns the error's first line, cut to the reason limit */
const firstLine = (err: unknown): string => String((err as any)?.message ?? err).split("\n")[0].slice(0, MAX_REASON_CHARS);

export type Gh = (args: string[]) => string;
export type Registry = (npmPackage: string) => { status: string, body: string };

/**
 * @param input what is read, and with what
 * @returns every declared repository, each read on its own
 * @param input.gh runs a `gh` command and returns its output
 * @param input.registry reads the npm registry for a package
 * @param input.repositories the declared repositories
 */
export function readReleaseBehind({ gh, registry, repositories }: { gh: Gh; registry: Registry; repositories: Repository[]; }): RepoFact[] {
  return repositories.map((repository) => readRepoFact({ gh, registry }, repository));
}

/**
 * ONE REPOSITORY, NEVER THROWING: a refused or unparseable read is `{ unreadable }`, a stated gap and never "nothing unreleased" (absence is not zero), and it does not stop the others.
 * @param io the functions the reads are made with
 * @param io.gh runs a `gh` command and returns its output
 * @param io.registry reads the npm registry for a package
 * @param repository the repository to read, and where its release is found
 * @returns the repository's fact, or `unreadable` when its read failed
 */
export function readRepoFact({ gh, registry }: { gh: Gh; registry: Registry; }, repository: Repository): RepoFact {
  try {
    const release = repository.release.kind === "npm" ? npmRelease(registry, repository.release.package) : tagRelease(gh, repository.repo);
    return readCommits(gh, repository, release);
  } catch (err) {
    return { repo: repository.repo, unreadable: `could not be read (${firstLine(err)})` };
  }
}

/**
 * THE NEWEST NON-RESERVATION VERSION BY PUBLISH TIME. A 404 is a package never published and is a reading (`null`); any other status is a refusal and throws.
 * @param registry reads the npm registry for a package
 * @param npmPackage the package whose release is read
 * @returns the newest release, or null when the package was never published
 */
function npmRelease(registry: Registry, npmPackage: string): Release | null {
  const { status, body } = registry(npmPackage);
  if (status === HTTP_NOT_FOUND) return null;
  if (status !== HTTP_OK) throw new Error(`the registry answered HTTP ${status} for ${npmPackage}`);
  const times = Object.entries(JSON.parse(body).time ?? {}).filter(([version]) => version !== "created" && version !== "modified" && !isNameReservation(version))
    .map(([version, at]) => ({ version, at: Date.parse(String(at)) }));
  if (times.some((t) => !Number.isFinite(t.at))) throw new Error(`${npmPackage}: a version has no parseable publish time`);
  const newest = times.sort((a, b) => b.at - a.at)[0];
  return newest === undefined ? null : { name: npmPackage, version: newest.version, at: newest.at };
}

/**
 * THE LATEST GITHUB RELEASE that is not a draft, by its published time. An empty list is a repository that never released.
 * @param gh runs a `gh` command and returns its output
 * @param repo the repository whose releases are listed
 * @returns the newest release that is not a draft, or null when there is none
 */
function tagRelease(gh: Gh, repo: string): Release | null {
  const listed = rows().publishedReleasesOf({ repo, window: RELEASES_WINDOW, run: gh });
  const dated = listed.map((r) => ({ version: String(r.tag), at: Date.parse(r.at as string) }));
  if (dated.some((r) => !Number.isFinite(r.at))) throw new Error(`${repo}: a release has no parseable published time`);
  const newest = dated.sort((a, b) => b.at - a.at)[0];
  return newest === undefined ? null : { name: repo, version: newest.version, at: newest.at };
}

/**
 * It reads `main` against the latest release, so it sees a release that never started; `release-run-failed` sees one that ran and failed.
 * @param gh runs a `gh` command and returns its output
 * @param repository the repository to read
 * @param release the latest release, or null for a repository that never released
 * @returns the repository's fact, with its commits
 */
function readCommits(gh: Gh, repository: Repository, release: Release | null): Extract<RepoFact, { release: unknown; }> {
  const since = release === null ? null : release.at;
  const listed = repository.releasablePaths.map((path) => pathCommits({ gh, repo: repository.repo, path, since }));
  const bySha = new Map(listed.flatMap((listing) => listing.commits).filter((c) => since === null || c.at > since).map((c) => [c.sha, c]));
  const oldestFirst = [...bySha.values()].sort((a, b) => a.at - b.at);
  const commits = oldestFirst.slice(0, MAX_EXAMINED).map((commit) => {
    const touches = touchesShipped({ gh, repo: repository.repo, sha: commit.sha, releasablePaths: repository.releasablePaths });
    return { sha: commit.sha, at: commit.at, touches, ...(touches ? pullOf(gh, repository.repo, commit.sha) : { pr: null, declared: null }) };
  });
  return { repo: repository.repo, release, commits, unexamined: oldestFirst.length - commits.length, truncated: listed.some((listing) => listing.truncated) };
}

/**
 * @param gh runs a `gh` command and returns its output
 * @param repo the repository the commit is in
 * @param sha the commit's full sha
 * @returns the pull request(s) the commit came in by, and the first `no-release:` reason among them
 */
function pullOf(gh: Gh, repo: string, sha: string): { pr: number | null; declared: string | null; } {
  const pulls = rows().commitPullsOf({ repo, sha, run: gh });
  const declared = pulls.map((p) => noReleaseReason(String(p.body ?? ""))).find((reason) => reason !== null) ?? null;
  return { pr: pulls[0]?.number ?? null, declared };
}

/** @param body the pull request's body @returns the reason of the first `no-release:` line that has one, else null */
export function noReleaseReason(body: string): string | null {
  for (const line of body.split(/\r?\n/)) {
    const reason = NO_RELEASE_LINE.exec(line)?.[1];
    if (reason && reason !== PLACEHOLDER) return reason;
  }
  return null;
}

/**
 * @param input the commit and the paths whose files ship
 * @param input.gh runs a `gh` command and returns its output
 * @param input.repo the repository the commit is in
 * @param input.sha the commit's full sha
 * @param input.releasablePaths the paths whose files ship
 * @returns the commit touches a shipped file, a cut file list counting as yes
 */
function touchesShipped({ gh, repo, sha, releasablePaths }: { gh: Gh; repo: string; sha: string; releasablePaths: string[]; }): boolean {
  const files = rows().commitFilesOf({ repo, sha, run: gh });
  if (files.length >= FILE_LIST_LIMIT) return true;
  return files.some((f) => [f.filename, f.previous_filename].some((p) => typeof p === "string" && isShipped(p, releasablePaths)));
}

/**
 * @param path the file's path
 * @param releasablePaths the paths whose files ship
 * @returns the file counts: under a releasable path, not a test file, not a changeset
 */
export function isShipped(path: string, releasablePaths: string[]): boolean {
  return !TEST_FILE.test(path) && !path.startsWith(CHANGESET_DIR) && releasablePaths.some((entry) => path.startsWith(entry));
}

/**
 * ONE PATH'S COMMITS ON `main` made since the release, newest first, up to `MAX_PAGES` pages. A merge commit is left out: its own commits are listed and carry the pull request.
 * @param input the path to list and the release's time
 * @param input.gh runs a `gh` command and returns its output
 * @param input.repo the repository
 * @param input.path the releasable path whose commits are listed
 * @param input.since the release's time in epoch ms, or null for every commit
 */
function pathCommits({ gh, repo, path, since }: { gh: Gh; repo: string; path: string; since: number | null; }): { commits: { sha: string; at: number; }[]; truncated: boolean; } {
  const commits: { sha: string; at: number; }[] = [];
  for (let page = 1; page <= MAX_PAGES; page += 1) {
    const full = appendPageOfCommits({ gh, repo, path, page, since, into: commits });
    if (!full) return { commits, truncated: false };
  }
  return { commits, truncated: true };
}

/**
 * @param input the page to read and the list it is added to
 * @param input.gh runs a `gh` command and returns its output
 * @param input.repo the repository
 * @param input.path the releasable path whose commits are listed
 * @param input.page the page number, from 1
 * @param input.since the release's time in epoch ms, or null for every commit
 * @param input.into the list the page's commits are added to
 * @returns whether the page was full, so another page may follow
 */
function appendPageOfCommits({ gh, repo, path, page, since, into }: { gh: Gh; repo: string; path: string; page: number; since: number | null; into: { sha: string; at: number; }[]; }): boolean {
  const listed = rows().pathCommitsPageOf({ repo, path, page, perPage: COMMIT_PAGE, since: since === null ? null : iso(since), run: gh });
  if (listed.some((r) => !Number.isFinite(Date.parse(r.at)))) throw new Error(`${repo}: a commit under ${path} has no parseable time`);
  into.push(...listed.filter((r) => r.parents <= 1).map((r) => ({ sha: String(r.sha), at: Date.parse(r.at) })));
  return listed.length >= COMMIT_PAGE;
}

/**
 * The npm registry's document for a package, with the HTTP status after it. No `-f`: it would make a 404 and a failed read the same exit status.
 * @param npmPackage the package name, scoped names included
 */
export function npmRegistryRead(npmPackage: string) {
  const url = `https://registry.npmjs.org/${npmPackage.replace("/", "%2f")}`;
  const answer = execFileSync("curl", ["-sS", "--max-time", String(REGISTRY_TIMEOUT_SECONDS), "-H", "Accept: application/json", "-w", "\n%{http_code}", url],
    { encoding: "utf8", maxBuffer: 1 << 28 });
  const split = answer.lastIndexOf("\n");
  return { status: answer.slice(split + 1), body: answer.slice(0, split) };
}

/**
 * THE FACTS, READ AT MOST ONCE AN HOUR. The verdicts are a function of the facts and `now`, so a tick between reads re-judges the kept facts against the clock and the 24 h line is
 * crossed on the tick it is crossed, not on the next read. Written to a sibling and renamed, so a tick killed mid-write leaves the facts it had. A cache that cannot be written is a
 * miss and the next tick reads again; a `readAt` in the FUTURE is a miss too, or a clock set back would keep a stale read for ever.
 * @param input the cache's state directory, clock and reader
 * @param input.stateDir the state directory the cache file is in
 * @param input.now the time of this tick, epoch ms
 * @param input.read reads the facts when the cache is missing or stale
 * @returns the facts, from the cache when it is fresh and read again when not
 */
export function cachedReleaseBehind({ stateDir, now, read }: { stateDir: string; now: number; read: () => RepoFact[]; }): RepoFact[] {
  const path = join(stateDir, CACHE_FILE);
  const kept = attempt(() => JSON.parse(readFileSync(path, "utf8")));
  const isFresh = Array.isArray(kept?.facts) && Number.isFinite(kept.readAt) && kept.readAt <= now && now - kept.readAt < READ_INTERVAL_MS;
  if (isFresh) return kept.facts;
  const facts = read();
  attempt(() => {
    writeFileSync(`${path}.tmp`, JSON.stringify({ readAt: now, facts }));
    renameSync(`${path}.tmp`, path);
  });
  return facts;
}

/**
 * @template T
 * @param read the action to try
 * @returns `null` for a file that cannot be read or parsed: a cache miss, never an error
 */
function attempt<T>(read: () => T): T | null {
  try { return read(); } catch { return null; }
}
