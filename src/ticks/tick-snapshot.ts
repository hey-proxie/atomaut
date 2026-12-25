// @ts-check
/**
 * A session is never served a snapshot entry: the wrapper's header says why. The wrapper serves a process the tick started only an entry stored under the current counter, and never one verified longer ago than `A11Y_TICK_SNAPSHOT_MAX_AGE`.
 */

import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { countSuppressed, driftOf, fileDrift, type Drift, type Facts, type FileDrift, noContentChange, suppressedPath } from "../events/event-drift.ts";
import { rows } from "../plugins/rows.ts";

/** A repository is re-read at least this often even when every probe says unchanged: what a probe cannot see (a non-Actions status) is bounded by it. */
export const MAX_UNCHANGED_SECONDS = 300;
const HTTP_NOT_MODIFIED = 304;
const HTTP_OK = 200;
const HTTP_NOT_FOUND = 404;
const HTTP_GONE = 410;
const PROBE_TIMEOUT_MS = 15_000;
const PROBE_MAX_BUFFER = 64 * 1024 * 1024;
const MS = 1000;
/** What is held for a probe whose endpoint does not exist for this repository (no Actions, issues off): no tag to send, and no change to report. */
const ABSENT = "absent";

/**
 * The REST paths whose ETags say a repository's pull requests, rows and runs have not moved. The issues probe asks for `state=all`, because a close must be seen and a closed item leaves an open list without changing it.
 * The runs probe is needed because a workflow run does not move a pull request's `updated_at`.
 * @param repository the repository the paths are of
 * @returns the paths to probe, in order
 */
export const probePaths = (repository: string): string[] => [
  `repos/${repository}/issues?state=all&sort=updated&direction=desc&per_page=5`,
  `repos/${repository}/actions/runs?per_page=10`,
];

/**
 * The name `plugins/github/wrapper/gh` files a repository's entries under: `a11ign/agent-org` -> `a11ign_agent-org`; the empty slug is `default` (a call that names no repository).
 * @param repository the repository, `owner/name`, or the empty string for a call that names none
 */
export const slugOf = (repository: string) => (repository === "" ? "default" : repository.replaceAll(/[^A-Za-z0-9._-]/g, "_"));

/**
 * The runner the filing of a drift takes: the code host's, cut at the probe's bound, with what it prints on stderr kept off this process's own.
 * Its refusal is worded as the refusal always was, since `recordIncident` catches it and the caller retries.
 * @param commandArguments the arguments of the code host's command
 */
const incidentRunner = (commandArguments: string[]): string => {
  try {
    return rows().runnerWith({ timeoutMs: PROBE_TIMEOUT_MS, maxBuffer: PROBE_MAX_BUFFER, echo: false })(commandArguments);
  } catch (error) {
    throw new Error(`${rows().command} ${commandArguments.slice(0, 2).join(" ")} exited ${(error as { status?: number | null }).status ?? "without a status"}`);
  }
};

/**
 * What the event queue told this tick (agent-org#981). `changed` is the repositories the consumed events named; `healthy` is the caller's verdict that the receiver is alive (the
 * heartbeat is younger than its limit), so the probes may be skipped; `reconcileEverySeconds` replaces `MAX_UNCHANGED_SECONDS` while it is.
 */
export type TickEvents = { changed: ReadonlySet<string>, healthy: boolean, reconcileEverySeconds: number };

/**
 * what is kept per repository: the tag each probe path last returned, and when its generation last moved. `facts` is the content each tag was read with (agent-org#1207), by
 * probe path; a tag held without it (a file written before this check) is a baseline, not a drift. `factsReadAt` is when that content was read (agent-org#1431): the window
 * a drift is judged over starts there, because an event moves `bumpedAt` past it without re-reading anything.
 */
export type Held = { tags: Record<string, string>, bumpedAt: number, facts?: Record<string, Facts>, factsReadAt?: number };

/**
 * Probe each repository once and move its generation. Returns one line per repository for the tick's log.
 * @param input
 * `homeRepo` is the repository a call that names none is about, so its generation is ALSO written under `default`.
 * `events` absent is the poll path, unchanged. With `events.healthy` no probe runs: a repository in `events.changed` (compared without case, as GitHub spells `full_name` its own way)
 * is bumped, one that is not keeps its counter, and its `verified-at` still moves, because a live receiver is what vouches for it. Not healthy, the probes run as they always did.
 *
 * Phase 1 reads every repository with nothing filed or written yet, so the drifts of the pass can be filed together (agent-org#1207). Phase 2 files those drifts as ONE incident
 * naming every drifted repository: a refused filing leaves their windows and held tags as they were, so the next tick is due and the same probes say CHANGED again: retried, not lost.
 * Phase 3 writes each repository's state and its line.
 * @param input.repos the list of string
 * @param input.homeRepo `homeRepo` is the repository a call that names none is about, so its generation is ALSO written under `default`.
 * @param input.configDir the string
 * @param input.nowMs the number
 * @param input.events `events` absent is the poll path, unchanged.
 * @param input.fileDrift the FileDrift
 */
export function refreshTickSnapshot({ repos, homeRepo, configDir, nowMs = Date.now(), events, fileDrift: file = (drift) => fileDrift(drift, { run: incidentRunner }) }: { repos: string[]; homeRepo: string; configDir: string; nowMs?: number; events?: TickEvents; fileDrift?: FileDrift; }) {
  const viaEvents = events !== undefined && events.healthy; assertReconcileSeconds(events);
  const named = new Set([...(events?.changed ?? [])].map((repository) => repository.toLowerCase()));
  const reconcileSeconds = viaEvents ? events.reconcileEverySeconds : MAX_UNCHANGED_SECONDS;
  const root = join(configDir, "read-cache"); mkdirSync(join(root, "gen"), { recursive: true });
  const tagsPath = join(root, "etags.json"); const tags = readTags(tagsPath); const nowS = Math.floor(nowMs / MS);
  const reads = repos.map((repository) => repositoryReadOf(repository, { tags, root, nowS, reconcileSeconds, viaEvents, named }));
  const isFiled = isFileDriftsAndCountSuppressed(reads, { file, root, nowMs });
  const lines = []; const pass: WriteContext = { root, homeRepo, nowS, viaEvents, filed: isFiled };
  for (const { repo, entry, line } of reads.map((read) => writeRepositoryState(read, pass))) { tags[repo] = entry; lines.push(line); }
  writeWhole(tagsPath, JSON.stringify(tags)); return lines;
}

/**
 * Files the drifts of the pass as one incident, then counts the probes that found the same content, which are suppressed rather than filed.
 * @param reads every repository's read of this pass
 * @param context the filer, the read cache directory and the time of the pass
 * @param context.file the filer that files the drifts together
 * @param context.root the read cache directory the suppressions are counted in
 * @param context.nowMs the time of the pass in milliseconds
 */
function isFileDriftsAndCountSuppressed(reads: RepositoryRead[], context: { file: FileDrift; root: string; nowMs: number }): boolean {
  const drifts = reads.flatMap((r) => (r.drift === null ? [] : [r.drift]));
  const filed = drifts.length === 0 ? true : context.file(drifts);
  const sameContent = reads.reduce((n, r) => n + r.sameContent, 0);
  if (sameContent > 0) countSuppressed(suppressedPath(context.root), context.nowMs, sameContent);
  return filed;
}

/**
 * The reconcile window events answer with must be a positive number of seconds, or a repository would never be re-read.
 * @param events what the receiver sent this tick, or `undefined` on the poll path
 */
function assertReconcileSeconds(events: TickEvents | undefined): void {
  if (events?.healthy && !(Number.isFinite(events.reconcileEverySeconds) && events.reconcileEverySeconds > 0)) {
    throw new Error(`reconcileEverySeconds must be a positive number of seconds, not ${events.reconcileEverySeconds}: a repository would never be re-read`);
  }
}

/** One repository's probes as the pass ran them: the path, the tag held before it, the facts that tag was read with, and what the probe answered. */
type RepositoryProbe = { path: string; held: string | undefined; heldFacts?: Facts; changed: boolean; etag: string | undefined; why: string; facts?: Facts; };

/** One repository as the pass's read leaves it: what it held and what it answered, the drift it inferred, and the pieces the write and the tick line read. */
type RepositoryRead = { repo: string; held: Held; before: { counter: number; verified: number; } | null; due: boolean; probes: RepositoryProbe[]; drift: Drift | null; sameContent: number; changed: boolean; eventNamed: boolean; readAt: number; };

/** What a repository's read needs: the held tags, the cache root, the pass's time and reconcile window, whether events answer, and the event-named repositories. */
type ReadContext = { tags: Record<string, Held>; root: string; nowS: number; reconcileSeconds: number; viaEvents: boolean; named: Set<string>; };

/** What the pass writes each repository against: the cache root, the home repository, the pass's time, whether events answer, and whether the drifts filed. */
type WriteContext = { root: string; homeRepo: string; nowS: number; viaEvents: boolean; filed: boolean; };

/**
 * One repository's read: its held tags and generation line, whether a reconcile is due, the probes it ran, the drift it inferred, and what the pass files and says about it.
 * Nothing is filed or written here, so the drifts of the pass can be filed together (agent-org#1207).
 *
 * Poll: the probes are the answer. Events: none, except ONCE when the repository is due, as the safety net for a delivery the receiver never got (agent-org#982).
 * The baseline's read time is the time the content was read. An event that named the repository after it has moved `bumpedAt` past it (`bumpedAt` only moves on an event or a
 * reconcile, and a reconcile that keeps the baseline does not move it), so that comparison is the question "did an event name this repository since the content was read?"
 * (agent-org#1431). A tag that moved over the same content is counted, not filed: the health signal stays visible without an incident per repository per window.
 * @param repository the repository whose read this is
 * @param context the held tags, the cache root, the pass's time and window, whether events answer, and the event-named repositories
 * @returns what the pass's write and tick line read
 */
function repositoryReadOf(repository: string, context: ReadContext): RepositoryRead {
  const held: Held = context.tags[repository] ?? { tags: {}, bumpedAt: 0 }; const before = readGeneration(join(context.root, "gen", slugOf(repository)));
  const isDue = before === null || context.nowS - held.bumpedAt >= context.reconcileSeconds; const eventNamed = context.named.has(repository.toLowerCase());
  const probes = !context.viaEvents || isDue ? probePaths(repository).map((path) => ({ path, held: held.tags[path], heldFacts: held.facts?.[path], ...probeOnce({ path, held: held.tags[path] }) })) : [];
  const readAt = held.factsReadAt ?? held.bumpedAt; const namedSince = eventNamed || held.bumpedAt > readAt;
  const drift = context.viaEvents && isDue ? driftOf({ repo: repository, probes, namedSince, windowStartS: readAt, nowS: context.nowS }) : null;
  const isUnchangedContent = context.viaEvents && isDue && drift === null && probes.some(noContentChange);
  const sameContent = isUnchangedContent ? 1 : 0;
  const changed = (context.viaEvents && eventNamed) || probes.some((p) => p.changed);
  return { repo: repository, held, before, due: isDue, probes, drift, sameContent, changed, eventNamed, readAt };
}

/**
 * One repository's write: the tags entry held for it, its generation line written under its slug(s), and the tick line said about it.
 *
 * While events answer, tags are kept as they are except at a reconcile that filed (or found nothing): they are what the probes compare against on the tick the receiver is found
 * dead, where a difference reads as a change. The content each tag was read with is kept with it, so a kept tag and its facts are always the same read, and `factsReadAt` is the
 * time of that read (agent-org#1431).
 * @param read what the pass's read left for this repository
 * @param context the cache root, the home repository, the pass's time, whether events answer, and whether the drifts filed
 * @returns the repository, the tags entry to hold for it, and the tick line
 */
function writeRepositoryState(read: RepositoryRead, context: WriteContext): { repo: string; entry: Held; line: string; } {
  const { repo, held, due, probes, drift, changed, readAt } = read;
  const isUnfiled = drift !== null && !context.filed; const counter = counterOf(read);
  const keep = context.viaEvents && (!due || isUnfiled);
  const kept = keep ? held.tags : Object.fromEntries(probes.flatMap((p) => (p.etag === undefined ? [] : [[p.path, p.etag]])));
  const keptFacts = keep ? held.facts : Object.fromEntries(probes.flatMap((probe): [string, Facts][] => { const facts = probe.facts ?? (probe.etag === probe.held ? probe.heldFacts : undefined); return probe.etag === undefined || facts === undefined ? [] : [[probe.path, facts]]; }));
  const isBumped = !isUnfiled && (changed || due);
  const bumpedAt = isBumped ? context.nowS : held.bumpedAt;
  for (const slug of repo === context.homeRepo ? [slugOf(repo), slugOf("")] : [slugOf(repo)]) writeWhole(join(context.root, "gen", slug), `${counter} ${context.nowS}\n`);
  return { repo, entry: { tags: kept, bumpedAt, facts: keptFacts, factsReadAt: keep ? readAt : context.nowS }, line: lineOf(read, context, counter) };
}

/**
 * A repository's generation counter: one more than the line the last pass left when this pass read it as changed or due, and kept when it was not.
 * @param read what the pass's read left for this repository
 * @returns the counter to write
 */
function counterOf(read: RepositoryRead): number {
  return read.changed || read.due ? (read.before?.counter ?? 0) + 1 : (read.before?.counter ?? 1);
}

/**
 * The tick line of one repository: CHANGED or unchanged, why, a re-read due, the drift's note, and the generation it wrote.
 * @param read what the pass's read left for this repository
 * @param context the pass's time, whether events answer, and whether the drifts filed
 * @param counter the generation counter the pass wrote for it
 * @returns the line
 */
function lineOf(read: RepositoryRead, context: WriteContext, counter: number): string {
  const { repo, probes, drift, changed, eventNamed, due } = read;
  const driftNote = drift === null ? "" : `; MISSED DELIVERY inferred from the ${drift.probe} probe, ${context.filed ? "incident filed" : "incident NOT filed, retried next tick"}`;
  const why = context.viaEvents ? (eventNamed ? "event" : "no event") : probes.map((p) => p.why).join(", ");
  return `${repo}: ${changed || due ? "CHANGED" : "unchanged"} (${why}${due && !changed ? "; re-read due" : ""}${driftNote}) generation ${counter}`;
}

/**
 * Write through a rename, so a reader in the wrapper never reads half of it.
 * @param path the file to write
 * @param text what to write
 */
function writeWhole(path: string, text: string) {
  const temporary = `${path}.${process.pid}`;
  writeFileSync(temporary, text);
  renameSync(temporary, path);
}

/**
 * The generation a repository's file holds, or null when there is none yet.
 * @param path the generation file of the repository
 * @returns the counter and the time it was last verified
 */
function readGeneration(path: string): { counter: number; verified: number; } | null {
  try {
    const [counter, verified] = readFileSync(path, "utf8").trim().split(" ").map(Number);
    return Number.isFinite(counter) && Number.isFinite(verified) ? { counter, verified } : null;
  } catch {
    return null;
  }
}

/**
 * The tags held for every repository. A missing or half-written file makes every probe unconditional, since a read is the safe side.
 * @param path the tags file
 * @returns the held state, keyed by repository
 */
function readTags(path: string): Record<string, Held> {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch {
    return {};
  }
}

/**
 * One probe: conditional if a tag is held. `changed` is true for a 200 whose tag is not the one held, or for an answer that is none of 200, 304, 404 and 410; a 404 or 410 is a repository
 * with no Actions (or no issues) and is a steady state, not a change. A 200 with the SAME tag is not a change either (a CDN may ignore the condition). A 200 also says what it read (`facts`).
 * The tag is sent without its `W/` prefix, since a weak tag came back 200 and cost a point. The status is read from the response headers, not the exit code, because `gh api` exits 1 on a 304.
 * @param given the probe's path and the tag held for it
 * @param given.path the REST path to probe
 * @param given.held the tag held for the path, `ABSENT` when the endpoint does not exist, or undefined for none
 */
export function probeOnce({ path, held }: { path: string; held: string | undefined; }): { changed: boolean; etag: string | undefined; why: string; facts?: Facts; } {
  const answer = rows().conditionalProbeOf({ path, etag: held === ABSENT ? undefined : held, timeoutMs: PROBE_TIMEOUT_MS, maxBuffer: PROBE_MAX_BUFFER });
  if (answer.status === HTTP_NOT_MODIFIED) return { changed: false, etag: held, why: "304" };
  if (answer.status === HTTP_NOT_FOUND || answer.status === HTTP_GONE) return { changed: false, etag: ABSENT, why: String(answer.status) };
  if (answer.status === HTTP_OK && answer.etag !== null) return { changed: answer.etag !== held, etag: answer.etag, why: answer.etag === held ? "200 same tag" : "200 new tag", facts: answer.facts };
  return { changed: true, etag: held, why: `unreadable (${answer.status ?? "no status"})` };
}
