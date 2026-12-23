/**
 * The comparison of each runner's reading with the newest release tag: the verdict of each reading, the signals among them, and the report of the result that `host:check` and the org-health tick both print.
 */
import { chooseReleaseTag, compareReleaseTags, isReleaseTag, LATEST } from "./release-tag.ts";

export const MS_PER_MINUTE = 60_000;
export const MINUTES_PER_HOUR = 60;
/** What a reader cannot say is printed before what it can: a cap must never push an unread runner off the page. */
const PRINT_ORDER = ["unread", "unknown", "returned", "behind"];
/** The report names this many runners and counts the rest: a hundred worktrees on one stale copy is one finding, not a hundred lines. */
const MAX_ROWS_PRINTED = 12;

/**
 * A RUNNER'S FACTS, one of:
 *  - `{ kind: "tool", runner, version, commit? }` -- `version` is the release tag the checkout sits at, or `null` for "at no release" (then `commit` says where)
 *  - `{ kind: "worktree", runner, resolved, declared }` -- `resolved` is the `agent-org` version `node_modules` resolves to, or `null` for none; `declared` is whether the project's `main`
 *    still depends on it (after the removal row it does not, and a resolved copy is then a copy that RETURNED)
 *  - `{ kind: "ci", runner, version, resolvesNewest? }` -- `null` is a run that names no version; `resolvesNewest` is a run whose resolver cloned the newest stable tag at run time (#3746)
 *  - any of them with `unreadable: <why>` instead, which is NAMED and never counted as agreeing
 */
export type RunnerFact = { kind: "tool" | "worktree" | "ci"; runner: string; version?: string | null; commit?: string; resolved?: string | null; declared?: boolean; resolvesNewest?: boolean; unreadable?: string };

/**
 * `behind` is any difference from the newest tag AFTER one cycle (an older version is the normal case; a newer one means the remote's list is the stale one, and is as much a disagreement).
 * `returned` is a copy resolved where the worktree declares none. Both are signals; `unknown` and `unread` are not signals and not agreement either.
 */
export type RunnerReading = { kind: RunnerFact["kind"]; runner: string; version: string | null; verdict: "current" | "behind" | "returned" | "none" | "unknown" | "unread"; detail: string };

export type Agreement = {
  newest: string | null; newestCutAt: number | null; cycleMs: number; unreadable: string | null; readings: RunnerReading[];
  signals: { runner: string; kind: string; version: string | null; newest: string; detail: string }[];
};

/**
 * `0.7.8` and `v0.7.8` are the same release: a package.json says the first, a tag the second.
 * @param version the version as a package.json or a tag names it
 */
const asTag = (version: string): string => (version.startsWith("v") ? version : `v${version}`);

const minutesText = (ms: number): string => {
  const minutes = Math.round(ms / MS_PER_MINUTE);
  return minutes >= MINUTES_PER_HOUR * 2 ? `${Math.round(minutes / MINUTES_PER_HOUR)} h` : `${minutes} min`;
};

/**
 * @param fact the runner's fact
 * @returns what the runner is said to run, in the words it would print
 */
const versionWords = (fact: RunnerFact): string => {
  if (fact.kind === "worktree") return fact.resolved ?? "none";
  if (fact.version === undefined || fact.version === null) return fact.kind === "tool" ? `at no release${fact.commit ? ` (${fact.commit})` : ""}` : "no version";
  return fact.version;
};

/**
 * THE REPORT BOTH `host:check` AND THE ORG-HEALTH TICK PRINT: one result, one text, so the two cannot say different things about the same facts.
 * @param result the comparison to print
 * @param now the clock the newest tag's age is read against
 */
export function agreementReport(result: Agreement, now: number): string {
  const quiet = (r: RunnerReading) => r.verdict === "current" || r.verdict === "none";
  const named = result.readings.filter((r) => !quiet(r)).toSorted((a, b) => PRINT_ORDER.indexOf(a.verdict) - PRINT_ORDER.indexOf(b.verdict));
  const shown = named.slice(0, MAX_ROWS_PRINTED);
  const rows = shown.map((r) => `  ${r.kind.padEnd("worktree".length)}  ${r.runner}: ${r.detail}\n`).join("");
  const counted = result.readings.length - named.length;
  const elided = named.length - shown.length;
  const rest = (elided === 0 ? "" : `  ... and ${elided} more named runner(s) in the same state (all of them are in \`--json\`).\n`)
    + (counted === 0 ? "" : `  ${counted} more read as current or as none resolved.\n`);
  const verdict = result.signals.length === 0 ? "no runner is behind." : `${result.signals.length} runner(s) NOT on the newest release for longer than one cycle.`;
  return `${newestLine(result, now)}\n${rows}${rest}  ${verdict}\n`;
}

/**
 * The one-line account of the newest tag.
 * @param result the comparison the line describes
 * @param now the clock the newest tag's age is read against
 */
function newestLine(result: Agreement, now: number): string {
  if (result.newest === null) return `atomaut versions: UNREADABLE -- ${result.unreadable}.`;
  const cut = result.newestCutAt === null ? "cut at an unread time" : `cut ${new Date(result.newestCutAt).toISOString().replace(/\.\d+Z$/, "Z")}, ${minutesText(now - result.newestCutAt)} ago`;
  return `atomaut versions: the newest release is ${result.newest} (${cut}; one release cycle is ${minutesText(result.cycleMs)}).`;
}

/**
 * THE COMPARISON, pure: every fact is handed in. `tags` is the tool's REMOTE tag list (`null` or no stable tag in it is UNREADABLE, reported and never read as agreement);
 * `newestCutAt` is when the newest stable tag was cut, epoch ms (`null` when unread).
 * @param options the facts of the comparison
 * @param options.now the clock the newest tag's age is read against
 * @param options.tags the tool's remote tag names, or `null` when they could not be read
 * @param options.newestCutAt when the newest stable tag was cut, in epoch milliseconds, or `null` when unread
 * @param options.runners each runner's fact
 * @param options.cycleMs one release cycle, in milliseconds
 */
export function agreement({ now, tags, newestCutAt, runners, cycleMs }: { now: number; tags: string[] | null; newestCutAt: number | null; runners: RunnerFact[]; cycleMs: number; }): Agreement {
  const newest = tags === null ? null : chooseReleaseTag(tags, LATEST);
  if (newest === null) return nothingToCompare({ tags, runners, cycleMs });
  const stale = newestCutAt === null ? null : now - newestCutAt > cycleMs;
  const readings = runners.map((fact) => readingOf(fact, { newest, stale }));
  const signals = readings.filter((r) => r.verdict === "behind" || r.verdict === "returned")
    .map((r) => ({ runner: r.runner, kind: r.kind, version: r.version, newest, detail: r.detail }));
  return { newest, newestCutAt, cycleMs, unreadable: null, readings, signals };
}

function nothingToCompare({ tags, runners, cycleMs }: { tags: string[] | null; runners: RunnerFact[]; cycleMs: number }): Agreement {
  const unreadable = tags === null ? "the tool's remote tag list could not be read" : "the tool's remote holds no stable release tag (`vX.Y.Z`)";
  const readings = runners.map((fact) => ({ kind: fact.kind, runner: fact.runner, version: null, verdict: "unread", detail: `UNREAD -- ${unreadable}, so there is nothing to compare it to` }) as RunnerReading);
  return { newest: null, newestCutAt: null, cycleMs, unreadable, readings, signals: [] };
}

/**
 * ONE RUNNER, against the newest tag. `stale` is whether the newest tag is older than one cycle: only then does a difference become a signal, and when its age could not be read a
 * difference is `unknown` (never a signal on a guess, never agreement).
 * @param fact the runner's fact
 * @param options the newest tag and whether it is older than one cycle
 * @param options.newest the newest stable tag
 * @param options.stale whether the newest tag is older than one cycle, or `null` when its age could not be read
 */
function readingOf(fact: RunnerFact, { newest, stale }: { newest: string; stale: boolean | null; }): RunnerReading {
  const base = { kind: fact.kind, runner: fact.runner };
  const unplaceable = unplaceableReading(fact, base);
  if (unplaceable !== null) return unplaceable;
  const version = fact.kind === "worktree" ? fact.resolved ?? null : fact.version ?? null;
  if (version === null && fact.kind !== "tool") return { ...base, version, verdict: "unknown", detail: "UNKNOWN -- the run names no version" };
  const against = newestVerdict(fact, version, newest);
  if (against !== null) return { ...base, version, ...against };
  if (stale === null) return { ...base, version, verdict: "unknown", detail: `UNKNOWN -- differs from ${newest}, but when ${newest} was cut could not be read` };
  if (!stale) return { ...base, version, verdict: "current", detail: `${versionWords(fact)}, ${newest} is not yet a cycle old` };
  return { ...base, version, verdict: "behind", detail: `BEHIND -- runs ${versionWords(fact)}, the newest release is ${newest}` };
}

/**
 * The reading of a fact that could not be read, resolved no row, or holds a copy the project no longer declares; `null` when the fact is none of those and a
 * version comparison must follow.
 * @param fact the runner's fact
 * @param base the reading's kind and runner
 */
function unplaceableReading(fact: RunnerFact, base: Pick<RunnerReading, "kind" | "runner">): RunnerReading | null {
  if (fact.unreadable !== undefined) return { ...base, version: null, verdict: "unread", detail: `UNREAD -- ${fact.unreadable}` };
  if (fact.kind === "worktree" && fact.resolved === null) return { ...base, version: null, verdict: "none", detail: "none resolved" };
  if (fact.kind === "worktree" && fact.declared === false) return { ...base, version: fact.resolved ?? null, verdict: "returned", detail: `a copy (${fact.resolved}) is resolved although the project no longer declares the dependency` };
  return null;
}

/**
 * The verdict of a readable version against the newest stable tag: `current` when the run's tool resolved the newest when it took the version, or when the
 * version IS the newest; `unknown` when the version is not a release version; `null` when none of those holds and the tag's age must decide.
 * @param fact the runner's fact
 * @param version the run's version, `null` when it names none
 * @param newest the newest stable tag
 */
function newestVerdict(fact: RunnerFact, version: string | null, newest: string): Pick<RunnerReading, "verdict" | "detail"> | null {
  if (fact.resolvesNewest === true) return { verdict: "current", detail: `${version} was the newest stable tag when the run took it, and every run takes the newest` };
  if (version !== null && !isReleaseTag(asTag(version))) return { verdict: "unknown", detail: `UNKNOWN -- \`${version}\` is not a release version` };
  if (version !== null && compareReleaseTags(asTag(version), newest) === 0) return { verdict: "current", detail: `${version} is the newest` };
  return null;
}
