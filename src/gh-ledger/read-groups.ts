// @ts-check
import type { LedgerEntry } from "./parse-ledger.ts";
import { DEFAULT_TOP, callerScript } from "./top-callers.ts";

/** The 10th field: the verdict's grammar. A tab inside it, or any other shape, is refused rather than read. */
const VERDICT = /^(hit|miss)-([a-z-]+):([0-9a-f]+):([0-9a-f]+):([A-Za-z0-9._-]+)$/;

/** What the cache said about one read: a hit, or a miss and the `why` `read_cache_fresh` gave. */
type Verdict = { outcome: "hit" | "miss"; why: string; argv: string; repository: string };

/** The group of a line with no verdict to read: a line from before the 10th field, or one whose field is not the grammar. */
export const NO_VERDICT = "(no verdict)";
const NO_DIGEST = "-";

type ReadLine = { key: string; caller: string; command: string; repository: string; digest: string; resource: string; time: string; outcome: "hit" | "miss" | "unknown"; why: string };

type ReadGroup = { caller: string; command: string; repository: string; digest: string; calls: number; hits: number; unknown: number; misses: Record<string, number>; };
type ReadReport = { from: string; to: string; groups: ReadGroup[]; calls: number; hits: number; misses: number; unknown: number; uncached: number; };

const missesOf = (g: ReadGroup) => Object.values(g.misses).reduce((n, c) => n + c, 0);

/**
 * The reads, grouped by caller script, subcommand, repository and arguments' digest. The arguments' digest says the same question, so a group is one question asked again.
 * The key's digest is left out on purpose, so "the same question with M different keys" is one group.
 * A hit's line says `cache` and spent no pool, so it counts with the group its call made, and under `resource` only when a call of that group spent the pool named.
 * Per group: its calls, its hits and its misses by `why`. The busiest first, at most `limit`; the totals are over all of them.
 * @param entries the ledger lines to read
 * @param where the filters and the group limit
 * @param where.account only the lines of this account
 * @param where.resource only the reads of this pool
 * @param where.limit how many groups to return
 */
export function readGroups(entries: LedgerEntry[], { account, resource, limit = DEFAULT_TOP }: { account?: string; resource?: string; limit?: number; } = {}): ReadReport {
  const own = entries.filter((e) => account === undefined || e.account === account);
  const uncached = uncachedCount(own, resource);
  const scoped = scopedReads(own, resource);
  const all = busiestGroups(scoped);
  const sum = (f: (g: ReadGroup) => number) => all.reduce((n, g) => n + f(g), 0);
  const times = scoped.map((r) => r.time).sort();
  return { from: times[0] ?? "", to: times[times.length - 1] ?? "", groups: all.slice(0, limit), calls: sum((g) => g.calls), hits: sum((g) => g.hits),
    misses: sum(missesOf), unknown: sum((g) => g.unknown), uncached };
}

function uncachedCount(own: LedgerEntry[], resource: string | undefined): number {
  return own.filter((e) => e.cache === "-" && onPoolNamed(e.resource.replace(/\?$/, ""), resource)).length;
}

function onPoolNamed(name: string, resource: string | undefined): boolean {
  return resource === undefined || name === resource;
}

function scopedReads(own: LedgerEntry[], resource: string | undefined): ReadLine[] {
  const lines = own.map(readLineOf).filter((r): r is ReadLine => r !== null);
  const spent = new Set(lines.filter((r) => r.outcome !== "hit" && onPoolNamed(r.resource, resource)).map((r) => r.key));
  return lines.filter((r) => (r.outcome === "hit" ? resource === undefined || spent.has(r.key) : onPoolNamed(r.resource, resource)));
}

function busiestGroups(scoped: ReadLine[]): ReadGroup[] {
  const byKey: Map<string, ReadGroup> = new Map();
  for (const readLine of scoped) addReadToGroup(byKey, readLine);
  return [...byKey.values()].sort((a, b) => b.calls - a.calls || a.caller.localeCompare(b.caller) || a.command.localeCompare(b.command)
    || a.repository.localeCompare(b.repository) || a.digest.localeCompare(b.digest));
}

function addReadToGroup(byKey: Map<string, ReadGroup>, readLine: ReadLine): void {
  const group = byKey.get(readLine.key) ?? { caller: readLine.caller, command: readLine.command, repository: readLine.repository, digest: readLine.digest, calls: 0, hits: 0, unknown: 0, misses: {} };
  group.calls += 1;
  if (readLine.outcome === "hit") group.hits += 1;
  else if (readLine.outcome === "unknown") group.unknown += 1;
  else group.misses[readLine.why] = (group.misses[readLine.why] ?? 0) + 1;
  byKey.set(readLine.key, group);
}

/**
 * @param entry the ledger line
 * @returns null for a line that is not a read: an incident, or a call the cache did not look at (`-`), which is counted apart
 */
function readLineOf(entry: LedgerEntry): ReadLine | null {
  if (entry.resource === "incident" || entry.cache === "-") return null;
  const caller = callerScript(entry.caller);
  const resource = entry.resource.replace(/\?$/, "");
  const verdict = entry.cache === undefined ? null : verdictOf(entry.cache);
  const repository = verdict?.repository ?? NO_VERDICT;
  const digest = verdict?.argv ?? NO_DIGEST;
  return { key: [caller, entry.command, repository, digest].join("\t"), caller, command: entry.command, repository, digest, resource, time: entry.time,
    outcome: verdict?.outcome ?? "unknown", why: verdict?.why ?? NO_VERDICT };
}

/**
 * @param cache the ledger line's cache field, the read cache's verdict
 * @returns null for a field that is not the wrapper's grammar: a line that cannot say is never given an answer
 */
export function verdictOf(cache: string): Verdict | null {
  const match = VERDICT.exec(cache);
  return match === null ? null : { outcome: match[1] === "hit" ? "hit" : "miss", why: match[2], argv: match[3], repository: match[5] };
}

/**
 * The report `--by-read` prints: a header naming the window, the totals and the calls the cache did not read, then one line per group with
 * its misses by why. A reading with no reads says so; it never prints an empty table.
 * @param report the grouped reads to print
 * @param where the filters the reads were taken with
 * @param where.account only the reads of this account, named in the header
 * @param where.resource only the reads of this pool, named in the header
 */
export function renderByRead(report: ReadReport, where: { account?: string; resource?: string; } = {}): string {
  const scope = `${where.account ? `, account ${where.account}` : ""}${where.resource ? `, resource ${where.resource}` : ""}`;
  const uncached = `${report.uncached} calls the cache did not look at`;
  if (report.calls === 0) return `gh ledger: no reads recorded${scope}; ${uncached}\n`;
  const head = `gh ledger reads: ${report.calls} reads, ${report.from} .. ${report.to}${scope}: ${report.hits} hits, ${report.misses} misses, ` +
    `${report.unknown} with no verdict; ${uncached}\n`;
  const rows = report.groups.map(renderReadGroup);
  return `${head}${rows.join("\n")}\n`;
}

function renderReadGroup(group: ReadGroup): string {
  const why = Object.entries(group.misses).sort(([a, x], [b, y]) => y - x || a.localeCompare(b)).map(([w, n]) => `${w} ${n}`);
  if (group.unknown > 0) why.push(`${NO_VERDICT} ${group.unknown}`);
  return `${String(group.calls).padStart(6)} calls  ${String(group.hits).padStart(6)} hits  ${group.caller}  [${group.command}]  ${group.repository}  ${group.digest}  ` +
    (why.length === 0 ? "no miss" : `misses: ${why.join(", ")}`);
}
