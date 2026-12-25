import { execFileSync } from "node:child_process";
import { readFileSync, statSync } from "node:fs";
import { resolve } from "node:path";
import { attempt } from "../lib/attempt.ts";
import { sandboxGitEnv as sandboxGitEnvironment } from "../lib/git-env.ts";
import { HOME_CHECKOUT, HOME_SETTINGS } from "../project/project-config.ts";
import { rows } from "../plugins/rows.ts";
import { openIncidentsOf } from "../ticket-port/open-incidents.ts";
import { closeIncident, closedIncidentsOf, createIncident } from "../ticket-port/release-incidents.ts";
import { TEAM_LEVELS } from "./board-truth-and-access-readings.ts";
import type { TeamAccessFact, TeamRepository } from "./board-truth-and-access-readings.types.ts";
import { MAX_NAMED, MAX_REASON_CHARS, MERGED_WINDOW, MINUTES_PER_TICK, MS_PER_MINUTE, SIGNALS, ageText, clear, unknown } from "./thresholds.ts";
import type { ReadText, Reading, RunCommand } from "./index.types.ts";
import { failedJobsText, failureStreak, firstErrorText, newestReleaseVerdict, pendingText } from "./release-run-readings.ts";
import type { ReleaseFailureRead, ReleaseRun } from "./release-run-readings.types.ts";
import type {
  ClosedIncidentInput, DivergedTimesInput, FailedRelease, IncidentFiling, IncidentFilingInput, IncidentOutcome, LastMerge, LatestMerge, LateSweepRepository as LateSweepRepository,
  NamedTeamDeclarationInput, PrimaryStandingDrift, PrimaryStandingInput, ReleaseFailedInput, ReleaseFailuresInput, ReleaseIncidentItem, ReleaseFailureLine, ReleaseRunsRead,
  ReleasedIncidentsInput, SweepOverdueInput, TeamAccessSource, TeamDeclarationRead, TeamExceptionInput, TeamReach, UnopenedIncidentsInput,
} from "./sweep-readings.types.ts";
import { compareCodeUnits } from "../lib/code-unit-order.ts";

export { copyDriftReading, readDeclaredCopies } from "./copy-drift-readings.ts";
export { firstErrorLine } from "../lib/first-error-line.ts";
export { failureStreak, newestReleaseVerdict, readReleaseFailures, readReleaseRuns } from "./release-run-readings.ts";

/**
 * SIGNAL 15 (agent-org#1418): A DECLARED REPOSITORY HAS GONE UNREAD LONGER THAN THE SWEEP PROMISES (a11ign/a11ign#5408: nine partial ticks, and three
 * agent pull requests waited about 20 minutes with no alert). A webhook tick reads a repository only where its events named it or it is due a sweep, and
 * a paced tick can refuse a whole read, which leaves the stamp old. The limit is the sweep plus one tick (`MINUTES_PER_TICK`), and "older than" is strict,
 * so a repository read on the tick's edge is not a trip. A trip names each repository and its age.
 *
 * A MISSING STAMP IS UNKNOWN, NEVER CLEAR: nothing is remembered as read, so the memory says nothing about that repository at all. A trip stands over
 * an unstamped repository, as a trip stands over an unread team in `teamAccessReading`.
 * @param given the clock and the sweep fact
 * @param given.now the time the reading is made at, in epoch ms
 * @param given.sweeps the sweep's allowed gap and each repository's last whole read
 */
export function sweepOverdueReading({ now, sweeps }: SweepOverdueInput): Reading {
  const limit = (sweeps.sweepMinutes + MINUTES_PER_TICK) * MS_PER_MINUTE;
  const late = sweeps.repos.filter((r) => r.readAtMs !== undefined && now - r.readAtMs > limit)
    .map((r) => ({ name: r.name, text: `${r.name} (last whole read ${ageText(r.readAtMs as number, now)} ago)` }));
  if (late.length > 0) return lateSweepReading(late);
  const unstamped = sweeps.repos.filter((r) => r.readAtMs === undefined).map((r) => r.name);
  if (unstamped.length > 0) {
    return unknown(SIGNALS.SWEEP_OVERDUE, `CANNOT_TELL: no whole read is stamped for ${unstamped.slice(0, MAX_NAMED).join(", ")}, so its age is not known`);
  }
  return clear(SIGNALS.SWEEP_OVERDUE);
}

function lateSweepReading(late: LateSweepRepository[]): Reading {
  const named = late.slice(0, MAX_NAMED).map((lateRepository) => lateRepository.text).join("; ");
  const more = late.length > MAX_NAMED ? `, and ${late.length - MAX_NAMED} more` : "";
  return { signal: SIGNALS.SWEEP_OVERDUE, status: "tripped", firstTrippedAt: null,
    discriminator: `${SIGNALS.SWEEP_OVERDUE}@${late.map((lateRepository) => lateRepository.name).toSorted(compareCodeUnits).join(",")}`,
    detail: `${late.length} repositor${late.length === 1 ? "y" : "ies"} unread for longer than the sweep plus one tick: ${named}${more}` };
}

/** The levels an exception may name: `admin` is a trip anywhere (`teamDifferences`), so declaring it as the expected level would bless the thing the signal exists to catch. */
const EXCEPTION_LEVELS = Object.freeze(["none", ...TEAM_LEVELS.filter((level) => level !== "admin")]);

/**
 * THE FACT FOR `teamAccessReading`: the declaration, then ONE paginated REST call per declared team on the core pool (`gh api` spends core, never GraphQL, `gh-api-budget.md`).
 * `undefined` is "not asked" (the project declares no `teamAccess`), `{ unreadable }` a read that failed, and a team GitHub refused is `reached: null` with its own reason.
 * NEVER THROWS. `root` is the checkout, where the team declaration (a file of the repository) is; `settings` the settings root, where `project.json` is (HEY-2).
 * @param run runs a `gh` call with its arguments and answers its output
 * @param given the checkout, the settings root and the file read, all defaulted
 * @param given.root the checkout where the team declaration is, `HOME_CHECKOUT` by default
 * @param given.settings the settings root where `project.json` is, the checkout itself when it is not the default
 * @param given.read how a file's text is read, from disk by default
 */
export function readTeamAccess(run: RunCommand, { root = HOME_CHECKOUT, settings = root === HOME_CHECKOUT ? HOME_SETTINGS : root, read = (path) => readFileSync(path, "utf8") }: TeamAccessSource = {}): TeamAccessFact | undefined {
  const found = readTeamDeclaration(root, settings, read);
  if ("declaration" in found) return undefined;
  if ("unreadable" in found) return found;
  return { teams: found.teams.map(({ team, layer, exceptions }) => ({ team, layer, exceptions, declared: found.declared, ...readTeamRepositories(run, found.org, team) })) };
}

/**
 * THE DECLARATION THE PROJECT NAMES, as `{ org, declared, teams }`, or `{ unreadable }`. The route is `teamAccess.declaration` in `.agent-org/project.json`
 * (a path relative to the project root, which may not climb out of it): `agent-org` names no project's file. The file's own shape is the contract: `teams`
 * maps a team's slug to `{ layer }`, and `repositories` is keyed by the `owner/name` of each declared repository, whose common owner is the org. A
 * malformed key is a named reason and never a silent off, so a project that mistyped it is told on the next tick rather than believing it is watched.
 * A team may carry `exceptions`, `{ "<owner>/<name>": "<level>" }`: the level it is DELIBERATELY kept at on that one repository instead of `layer`
 * (a11ign/a11ign#4467: `bots` stays off `a11ign/.github`, which would otherwise be a permanent trip). See `teamExceptionsOf` for what is refused.
 * @param root the checkout where the team declaration is read
 * @param settings the settings root where `project.json` is read
 * @param read how a file's text is read
 */
function readTeamDeclaration(root: string, settings: string, read: ReadText): TeamDeclarationRead {
  const project = `${settings}/.agent-org/project.json`;
  try {
    return namedTeamDeclaration({ project, root, read });
  } catch (error) {
    return { unreadable: `the team declaration could not be read: ${reasonOf(error)} (CANNOT_TELL)` };
  }
}

function namedTeamDeclaration({ project, root, read }: NamedTeamDeclarationInput): TeamDeclarationRead {
  const key = JSON.parse(read(project)).teamAccess;
  if (key === undefined) return { declaration: undefined };
  if (typeof key?.declaration !== "string" || key.declaration === "" || resolve(root, key.declaration).startsWith(`${resolve(root)}/`) === false) {
    return { unreadable: `${project}: teamAccess.declaration must be a path inside the project (CANNOT_TELL)` };
  }
  const declarationPath = resolve(root, key.declaration);
  return teamDeclarationOf(JSON.parse(read(declarationPath)), key.declaration);
}

function teamDeclarationOf(file: any, where: string): TeamDeclarationRead {
  const declared = Object.keys(file?.repositories ?? {}).filter((k) => !k.startsWith("_"));
  const orgs = new Set(declared.map((repository) => repository.split("/", 1)[0]));
  const teams = Object.entries(file?.teams ?? {}).filter(([k]) => !k.startsWith("_"))
    .map(([team, level]) => ({ team, layer: (level as any)?.layer, exceptions: (level as any)?.exceptions }));
  if (orgs.size !== 1 || teams.some((t) => typeof t.layer !== "string")) {
    return { unreadable: `${where}: it must declare \`repositories\` of one org and each \`teams.<slug>.layer\` as a string (CANNOT_TELL)` };
  }
  const refused = teams.map((t) => teamExceptionsOf(t, declared)).find((r) => typeof r === "string");
  if (refused !== undefined) return { unreadable: `${where}: ${refused} (CANNOT_TELL)` };
  return { org: [...orgs][0], declared, teams: teams.map((t) => ({ ...t, exceptions: t.exceptions ?? {} })) };
}

/**
 * @returns why the team's `exceptions` cannot be believed, or `undefined` when it is absent or sound. An exception naming a repository the declaration
 * does not list is refused rather than ignored: it would expect nothing of anything, and a mistyped name must be told on the next tick, not believed to be watching.
 * @param given the team and its exceptions, as the declaration gives them
 * @param given.team the team's slug
 * @param given.exceptions what the team keeps below its layer, by repository, when it declares any
 * @param declared the repositories the declaration lists
 */
function teamExceptionsOf({ team, exceptions }: TeamExceptionInput, declared: string[]): string | undefined {
  if (exceptions === undefined) return undefined;
  if (exceptions === null || typeof exceptions !== "object" || Array.isArray(exceptions)) return `teams.${team}.exceptions must map an owner/name to a level`;
  const entries = Object.entries(exceptions).filter(([repository]) => !repository.startsWith("_"));
  const strange = entries.find(([repository]) => !declared.includes(repository));
  if (strange) return `teams.${team}.exceptions names ${strange[0]}, which \`repositories\` does not list`;
  const level = entries.find(([, exceptionLevel]) => typeof exceptionLevel !== "string" || !EXCEPTION_LEVELS.includes(exceptionLevel));
  if (level) return `teams.${team}.exceptions.${level[0]} must be one of ${EXCEPTION_LEVELS.join(", ")} (admin is a trip anywhere and is not an exception)`;
  return undefined;
}

function readTeamRepositories(run: RunCommand, org: string, team: string): TeamReach {
  try {
    return teamReachOf(rows().teamRepositoriesTextOf({ org, team, run }));
  } catch (error) {
    return { reached: null, why: reasonOf(error) };
  }
}

/**
 * @param listing the `gh` listing of what a team reaches
 * @returns what the team reaches, or a stated reason when the listing is not a permissions listing
 */
function teamReachOf(listing: string): TeamReach {
  const reached = parseTeamListing(listing);
  return { reached, why: reached === null ? "GitHub answered a line that is not a repository's permissions" : "" };
}

/**
 * @param error the thrown value, as a stated reason: its first line, cut to the reason length
 */
function reasonOf(error: unknown): string {
  return String((error as any)?.message ?? error).split("\n", 1)[0].slice(0, MAX_REASON_CHARS);
}

/**
 * @param text the `gh` listing, one repository per line, tab-separated with one flag per team level
 * @returns `null` for a line that is not six fields: a partial listing is not a reading
 */
export function parseTeamListing(text: string): TeamRepository[] | null {
  const listed = text.split("\n").filter((line) => line.trim() !== "").map(teamRepositoryOf);
  return listed.every((repository) => repository !== null) ? listed : null;
}

function teamRepositoryOf(line: string): TeamRepository | null {
  const [repository, ...flags] = line.split("\t");
  if (!repository || flags.length !== TEAM_LEVELS.length) return null;
  return { repo: repository, level: TEAM_LEVELS.find((_, i) => flags[i] === "true") ?? "none" };
}

/**
 * WHEN THE PRIMARY STOPPED BEING CURRENT: the committer date of the oldest commit `origin/main` has that HEAD lacks, else the
 * oldest modified time among its dirty tracked files. INFERRED from git and the filesystem, not logged: nothing records the moment
 * `primary:update` first failed. `null` when neither can be read.
 * A read that failed is `null`, not an age.
 * @param drift how far the primary is behind `origin/main`, and its dirty tracked files, `null` when unread
 * @param given the checkout and the reads of git and of file times, all but the root defaulted
 * @param given.root the primary checkout
 * @param given.run runs `git` with its arguments and answers its output
 * @param given.mtimeOf the modified time of a path in the checkout, in epoch ms
 */
export function primaryStandingSince(drift: PrimaryStandingDrift | null, { root, run = (commandArguments) => execFileSync("git", commandArguments, { cwd: root, env: sandboxGitEnvironment(), encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }),
  mtimeOf = (path) => statSync(`${root}/${path}`).mtimeMs }: PrimaryStandingInput): number | null {
  if (drift === null) return null;
  const times = attempt(() => divergedTimes(drift, { run, mtimeOf }));
  if (!times.ok) return null;
  const known = times.value.filter(Number.isFinite);
  return known.length > 0 ? Math.min(...known) : null;
}

function divergedTimes(drift: PrimaryStandingDrift, { run, mtimeOf }: DivergedTimesInput): number[] {
  const behind = drift.behind > 0 ? [Date.parse(run(["log", "--reverse", "--max-count=1", "--format=%cI", "HEAD..refs/remotes/origin/main"]).trim())] : [];
  return [...behind, ...drift.dirty.map((path) => mtimeOf(path))];
}

/**
 * THE LAST MERGE, as epoch ms, or `null`. ONE REST CALL on the core pool: the newest-UPDATED closed PRs, of which the latest
 * `merged_at` is the answer (merging updates the PR, so every recent merge is among them). `null` -- refused, unparseable, or no
 * merged PR in the window -- is a stated unknown, never "long ago": a refusal says nothing about when the last merge was.
 * @param run runs `gh` with its arguments and answers its output
 * @param repository the repository whose last merge is read, as `owner/name`
 */
export function readLastMergedAt(run: RunCommand, repository: string): number | null {
  return askLastMerge(run, repository)?.at ?? null;
}

/**
 * THE LAST MERGE OF ONE REPOSITORY: `{ at }` (`at` is `null` for a repository with no merged PR among the newest-updated), or `null` when the
 * read was refused or unparseable. The two are told apart because only the second says nothing about the repository.
 * @param run runs `gh` with its arguments and answers its output
 * @param repository the repository whose last merge is read, as `owner/name`
 */
function askLastMerge(run: RunCommand, repository: string): LastMerge | null {
  try {
    return lastMergeOf(rows().lastMergeTextOf({ repo: repository, window: MERGED_WINDOW, run }));
  } catch {
    return null;
  }
}

/** `out` is what `gh --jq` prints: a string RAW (no quotes) and the word `null` for an empty list, both of which `Date.parse` reads as NaN or a time. */
function lastMergeOf(out: string): LastMerge | null {
  if (out.trim() === "null") return { at: null };
  const at = Date.parse(out.trim());
  return Number.isFinite(at) ? { at } : null;
}

/**
 * THE ORG'S LATEST MERGE across `repos` (#4047): the work that could land includes rows whose code merges in `agent-org`, so a gap measured
 * in the project's repository alone tripped `no-merge-while-work-exists` falsely twice in a day. ONE call per repository. A repository
 * whose read is refused makes the answer `null` (unknown): the others' older times would put a merge further back than it may be, and that
 * is a false trip. A repository with no merged PR in its window says nothing and is skipped; none anywhere is `null` too.
 * @param run runs `gh` with its arguments and answers its output
 * @param repos the repositories the org releases, each read once
 */
export function readLatestMerge(run: RunCommand, repos: readonly string[]): LatestMerge | null {
  const asked = repos.map((repository) => ({ repo: repository, merge: askLastMerge(run, repository) }));
  if (asked.some(({ merge }) => merge === null)) return null;
  let latest: LatestMerge | null = null;
  for (const { repo: repository, merge } of asked) {
    const at = merge?.at ?? null;
    latest = newerMerge(latest, at, repository);
  }
  return latest;
}

/**
 * The newest merge seen so far after `at` and the repo it names: `at` when it is a merge newer than the newest
 * seen, the newest otherwise, so a repo with no merge leaves the newest standing.
 * @param latest the newest merge seen so far, with its repo
 * @param at the merge time just read, when there is one
 * @param repository the repository the merge time names
 * @returns the newest merge seen so far
 */
function newerMerge(latest: LatestMerge | null, at: number | null, repository: string): LatestMerge | null {
  const isNewer = at !== null && (latest === null || at > latest.at);
  return isNewer ? { at, repo: repository } : latest;
}

/**
 * SIGNAL 18 (#4001): THE LAST RELEASE RUN ON `main` FAILED AND NOTHING HAS SUCCEEDED SINCE. The newest run that says whether a release happened decides (see {@link isVerdict}): a later
 * publishing `success` clears it, and a `status` run's success, or a run that was cancelled, skipped or is still going, neither trips nor clears it (a promotion is not a release). Any event
 * counts, because a failed release is a failed release whatever started it. A list with no verdict in it is UNKNOWN, never clear: a window of skipped runs says nothing.
 * The jobs and the pending changesets are the DETAIL of a failure already certain, so a refusal of either is said in the detail and does not turn the trip into an unknown.
 * @param given the release runs the reading is made from
 * @param given.releaseRuns the runs of `release.yml` on `main`, with their jobs and pending changesets, `null` when the list was refused
 */
export function releaseFailedReading({ releaseRuns }: ReleaseFailedInput): Reading {
  const signal = SIGNALS.RELEASE_FAILED;
  if (releaseRuns === null) return unknown(signal, "the runs of release.yml on main could not be read, so the last release is not known to have succeeded");
  const verdict = newestReleaseVerdict(releaseRuns.runs);
  if (verdict === undefined) return unknown(signal, `none of the newest ${releaseRuns.runs.length} release.yml run(s) on main concluded success or failure, so no release is known to have happened or failed`);
  if (verdict.conclusion === "success") return clear(signal);
  const failedAt = Date.parse(verdict.updatedAt);
  return { signal, status: "tripped", firstTrippedAt: Number.isFinite(failedAt) ? failedAt : null, discriminator: `${signal}@${verdict.id}`,
    detail: `release.yml on main FAILED and no later run succeeded: run ${verdict.id} (${verdict.event}) at ${verdict.sha.slice(0, 9)}, ${failedJobsText(releaseRuns.jobs)}; ${pendingText(releaseRuns.pending)}; ${verdict.url}` };
}

/** The key the incident item carries on its `Incident:` line, so `priority:emergency` can link it and the chairman's messaging finds it (`ORG_BLOCKING_INCIDENT_KEYS`, `readFixRow`). */
export const RELEASE_INCIDENT_KEY = `incident:${SIGNALS.RELEASE_FAILED}`;
/** How many failed releases in a row on one repository make the order to `ceo` (the chairman's "a second consecutive failure"). */
export const RELEASE_FAILURES_TO_WAKE = 2;

/**
 * SIGNAL 18 FOR EVERY REPOSITORY THE ORG RELEASES (agent-org#887): ONE READING PER REPOSITORY, tripped while that repository's newest release verdict is a failure. The discriminator names the repository
 * and the FIRST failed run of its streak, so it holds while the streak grows (one order, not a page per failure) and is a new key for the next streak. A first failure is `incidentOnly`; the
 * {@link RELEASE_FAILURES_TO_WAKE}th in a row is an order to `ceo`. A repository whose list was refused, or in which no run concluded, is UNKNOWN and never clear, and does not hide another's trip.
 * @param given the repositories' release reads
 * @param given.failures each repository's read, `null` when the repositories could not be listed
 */
export function releaseFailureReadings({ failures }: ReleaseFailuresInput): Reading[] {
  const signal = SIGNALS.RELEASE_FAILED;
  if (failures === null) return [unknown(signal, "the repositories the org releases could not be listed, so no release is known to have succeeded")];
  const outcomes = failures.map(releaseOutcomeOf);
  const tripped = outcomes.filter((outcome) => outcome !== null && typeof outcome !== "string");
  const unread = outcomes.filter((outcome) => typeof outcome === "string");
  const gap = unread.length === 0 ? [] : [unknown(signal, `${unread.join("; ")}, so those repositories are not known to have released`)];
  if (tripped.length === 0 && gap.length === 0) return [{ ...clear(signal), detail: `${failures.map(({ repo: repository }) => repository).join(", ")}: the newest release run of each succeeded` }];
  return [...tripped, ...gap];
}

/**
 * One repository's release read: a tripped reading, why it is unread, or `null` when its newest verdict is a success.
 * @param given the repository's release read
 * @param given.repo the repository the release runs are of
 * @param given.runs its runs, `null` when they were refused
 * @param given.firstError the failed job's first error line, when it was read
 */
function releaseOutcomeOf({ repo: repository, runs, firstError }: ReleaseFailureRead): Reading | string | null {
  if (runs === null) return `${repository}: the runs of release.yml on main could not be read`;
  const verdict = newestReleaseVerdict(runs.runs);
  if (verdict === undefined) return `${repository}: none of the newest ${runs.runs.length} release.yml run(s) on main concluded success or failure`;
  if (verdict.conclusion === "success") return null;
  return failedReleaseReading({ repo: repository, runs, firstError }, verdict);
}

function failedReleaseReading({ repo: repository, runs, firstError }: ReleaseRunsRead, verdict: ReleaseRun): Reading {
  const signal = SIGNALS.RELEASE_FAILED;
  const { failures: streak, ended } = failureStreak(runs.runs);
  const first = streak.at(-1) as ReleaseRun;
  const startedAt = Date.parse(first.updatedAt);
  const times = streak.length;
  const running = times >= RELEASE_FAILURES_TO_WAKE ? ` ${times}${ended ? "" : " or more"} times running (since run ${first.id})` : "";
  return { signal, status: "tripped", firstTrippedAt: Number.isFinite(startedAt) ? startedAt : null, discriminator: `${signal}@${repository}@${first.id}`,
    ...(times < RELEASE_FAILURES_TO_WAKE && { incidentOnly: true as const }),
    detail: `release.yml on ${repository}'s main FAILED${running} and no later run succeeded: run ${verdict.id} (${verdict.event}) at ${verdict.sha.slice(0, 9)}, ${failedJobsText(runs.jobs)}; ${firstErrorText(firstError)}; ${pendingText(runs.pending)}; ${verdict.url}` };
}

/** The line of an incident item that names the failure it was raised for: `Release-failure: <repo>@<first failed run of the streak>`. */
const RELEASE_FAILURE_LINE = /^Release-failure:[ \t]*(\S+)@(\d+)[ \t]*$/m;
const releaseFailureOf = (body: string): ReleaseFailureLine | null => {
  const found = RELEASE_FAILURE_LINE.exec(body);
  return found === null ? null : { repo: found[1], episode: Number(found[2]) };
};

/**
 * RAISE THE INCIDENT OF EACH FAILED RELEASE, ONCE, AND CLOSE IT WHEN THAT REPOSITORY RELEASES AGAIN. `tracker` is where incidents live (the project's tracker, as the canary's and the fleet's are). An item is
 * found by its `Release-failure:` line: an OPEN one for the repository (any streak: a streak that slid out of the run window must not be filed again) or a CLOSED one for the same streak (a person who
 * closed it did not ask for it again) means nothing is filed. A list that cannot be read files nothing and closes nothing: absence is not proof. Reads only when a repository's newest verdict is a failure
 * or a success, and NEVER THROWS.
 * @param failures each repository's release read
 * @param given the tracker and the commands that file and close its incidents
 * @param given.run runs `gh` with its arguments and answers its output
 * @param given.tracker the tracker where incidents live
 * @param given.say writes a line of the tick's log
 * @returns the titles filed and the numbers closed, for the caller's log
 */
export function fileReleaseIncidents(failures: ReleaseFailureRead[], { run, tracker, say = (line: string) => { process.stderr.write(line); } }: IncidentFilingInput): IncidentOutcome {
  const out: IncidentOutcome = { filed: [], closed: [] };
  const synced = attempt(() => syncReleaseIncidents(failures, { run, tracker, say, out }));
  if (!synced.ok) say(`org-health: ${SIGNALS.RELEASE_FAILED} could not file its incident (${reasonOf(synced.error)}).\n`);
  return out;
}

function syncReleaseIncidents(failures: ReleaseFailureRead[], filing: IncidentFiling): void {
  const failed = failedReleasesOf(failures);
  const released = releasedReposOf(failures);
  if (failed.length === 0 && released.size === 0) return;
  const open = openIncidentsOf(filing.tracker, filing.run);
  if (open === null) {
    filing.say(`org-health: ${SIGNALS.RELEASE_FAILED} could not read the open incidents of ${filing.tracker}, so none is filed or closed this tick.\n`);
    return;
  }
  closeReleasedIncidents({ open, released }, filing);
  fileUnopenedIncidents({ open, failed }, filing);
}

function releasedReposOf(failures: ReleaseFailureRead[]): Set<string> {
  return new Set(failures.filter(({ runs }) => runs !== null && newestReleaseVerdict(runs.runs)?.conclusion === "success").map(({ repo: repository }) => repository));
}

function failedReleasesOf(failures: ReleaseFailureRead[]): FailedRelease[] {
  const failed: FailedRelease[] = [];
  for (const failure of failures) {
    const incident = failure.runs === null ? null : releaseIncidentOf({ ...failure, runs: failure.runs });
    if (incident !== null) failed.push({ repo: failure.repo, ...incident });
  }
  return failed;
}

function closeReleasedIncidents({ open, released }: ReleasedIncidentsInput, filing: IncidentFiling): void {
  for (const item of open) {
    const named = releaseFailureOf(item.body);
    if (named !== null && released.has(named.repo)) closeReleasedIncident({ number: item.number, repo: named.repo }, filing);
  }
}

function closeReleasedIncident({ number, repo: repository }: ClosedIncidentInput, { tracker, run, out }: IncidentFiling): void {
  closeIncident(tracker, { number, comment: `release.yml on ${repository}'s main succeeded again, so the failure this was raised for is over.` }, run);
  out.closed.push(number);
}

function fileUnopenedIncidents({ open, failed }: UnopenedIncidentsInput, filing: IncidentFiling): void {
  for (const release of failed) {
    if (open.every((item) => releaseFailureOf(item.body)?.repo !== release.repo)) fileUnlessClosed(release, filing);
  }
}

function fileUnlessClosed({ repo: repository, episode, title, body }: FailedRelease, { tracker, run, say, out }: IncidentFiling): void {
  const closed = closedIncidentsOf(tracker, run);
  if (closed === null) {
    say(`org-health: ${SIGNALS.RELEASE_FAILED} could not read the closed incidents of ${tracker}, so the incident of ${repository} is not filed this tick.\n`);
    return;
  }
  if (closed.some((item) => { const named = releaseFailureOf(String(item?.body ?? "")); return named?.repo === repository && named.episode === episode; })) return;
  createIncident(tracker, { title, body }, run);
  out.filed.push(title);
}

/**
 * THE INCIDENT ITEM of one failed streak: its title names the repository and the first error line, and the body carries what the order's detail does, the `Incident:` key
 * ({@link RELEASE_INCIDENT_KEY}) and the `Release-failure:` line this file finds it again by.
 * @param given the repository's release read, with its runs
 * @param given.repo the repository the failure is in
 * @param given.runs the runs of `release.yml` on `main`
 * @param given.firstError the failed job's first error line, when it was read
 */
function releaseIncidentOf({ repo: repository, runs, firstError }: ReleaseRunsRead): ReleaseIncidentItem | null {
  const verdict = newestReleaseVerdict(runs.runs);
  if (verdict?.conclusion !== "failure") return null;
  const { failures: streak } = failureStreak(runs.runs);
  const episode = (streak.at(-1) as ReleaseRun).id;
  const quoted = firstError !== undefined && "line" in firstError ? `: ${firstError.line.slice(0, 100)}` : "";
  return { episode, title: `Release failed on ${repository}${quoted}`,
    body: [`release.yml on ${repository}'s main FAILED: run ${verdict.id} (${verdict.event}) at ${verdict.sha.slice(0, 9)}, ${failedJobsText(runs.jobs)}.`,
      `The run's ${firstErrorText(firstError)}.`, `Failed releases in a row: ${streak.length}. ${pendingText(runs.pending)}.`, verdict.url, "",
      `Incident: ${RELEASE_INCIDENT_KEY}`, `Release-failure: ${repository}@${episode}`, "",
      `Raised by the gate's \`${SIGNALS.RELEASE_FAILED}\` reading (agent-org#887). A second consecutive failure on ${repository} also wakes \`ceo\`. The gate closes this item when a later release.yml run on ${repository} succeeds.`].join("\n") };
}
