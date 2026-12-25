/**
 * This module is pure apart from the one file it is handed and the view it is injected with. The clock is an argument, never read here.
 */
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type { Scope } from "../events/event-queue.types.ts";
import { attempt } from "../lib/attempt.ts";
import { withoutKeys } from "../lib/without-keys.ts";

const VERSION = 1;

/** One open pull request as `pr list --json` shaped it. Only `number` is read here; the rest is carried untouched. */
export type PrEntry = { number: number; [field: string]: unknown; };

export type PrListRead =
  | { ok: true; readAtMs: number; prs: PrEntry[]; }
  | { ok: false; reason: "missing" | "unreadable" | "too-old"; detail: string; };

const isEntry = (value: unknown): value is PrEntry => typeof value === "object" && value !== null && !Array.isArray(value) && Number.isInteger((value as PrEntry).number);

/**
 * Stores `prs` as `repo`'s list, read WHOLE at `readAtMs`, and keeps every other repository's. Written whole to a sibling and renamed over, so a
 * reader sees the old file or the new one. A file that cannot be read is started afresh: each repository's list in it is rewritten by its own next
 * whole read. `prs` may be `[]`: a repository with no open pull requests is a list, not a missing one.
 *
 * Throws on an entry with no number and on a disk that refuses the write. It is NOT swallowed, because the file left behind would be the previous
 * list, which reads back as fresh and is missing this tick's patch; the caller decides what a failed remember means. The list is kept on disk, not in
 * memory, since the gate is a fresh process each tick.
 *
 * @param given the file, the repository, its pull requests and the instant the whole read was made
 * @param given.path the memory file, shared by every repository
 * @param given.repo the repository the list is for
 * @param given.prs the open pull requests, as the whole read listed them
 * @param given.readAtMs the instant of the whole read
 */
export function writePrList({ path, repo, prs, readAtMs }: { path: string; repo: string; prs: readonly PrEntry[]; readAtMs: number; }): void {
  const bad = prs.find((pr) => !isEntry(pr));
  if (bad !== undefined) throw new TypeError(`writePrList: not a pull request entry: ${JSON.stringify(bad)}`);
  if (!Number.isFinite(readAtMs)) throw new TypeError(`writePrList: readAtMs ${readAtMs} is not an instant`);
  const repos = readFile(path).repos ?? {};
  repos[repo] = { readAtMs, prs: [...prs] };
  mkdirSync(dirname(path), { recursive: true });
  const partial = `${path}.${process.pid}.tmp`;
  writeFileSync(partial, `${JSON.stringify({ version: VERSION, repos })}\n`);
  renameSync(partial, path);
}

type Stored = Record<string, { readAtMs: number; prs: PrEntry[]; }>;

type FileRead = { repos: Stored; error?: undefined; } | { repos?: undefined; error: { reason: "missing" | "unreadable"; detail: string; }; };

/**
 * The file's repositories, or why there are none. An unreadable file is never an empty list: an empty list would tell the next tick there are no open pull requests.
 *
 * @param path the memory file to read
 */
function readFile(path: string): FileRead {
  const text = attempt(() => readFileSync(path, "utf8"));
  if (!text.ok) return { error: unreadableFileOf(text.error) };
  return storedOfText(text.value);
}

function unreadableFileOf(error: unknown): { reason: "missing" | "unreadable"; detail: string; } {
  const code = (error as NodeJS.ErrnoException).code;
  return { reason: code === "ENOENT" ? "missing" : "unreadable", detail: code === "ENOENT" ? "no memory file" : `cannot read: ${(error as Error).message}` };
}

function storedOfText(text: string): FileRead {
  const parsed = attempt(() => JSON.parse(text));
  if (!parsed.ok) return { error: { reason: "unreadable", detail: `not JSON: ${(parsed.error as Error).message}` } };
  const repos = parsed.value?.repos;
  if (parsed.value?.version !== VERSION || !isRepoMap(repos)) return { error: { reason: "unreadable", detail: `not a version ${VERSION} pr-list memory` } };
  const malformed = Object.entries(repos).find(([, memory]) => malformedMemory(memory));
  if (malformed !== undefined) return { error: { reason: "unreadable", detail: `malformed memory for ${malformed[0]}` } };
  return { repos };
}

function isRepoMap(repos: unknown): boolean {
  return typeof repos === "object" && repos !== null && !Array.isArray(repos);
}

/**
 * Whether one repository's memory is not a list read whole: an instant that is not finite, a `prs` that is not a list, or an entry that is not one.
 * @param memory the memory as the file holds it
 * @returns whether the memory is malformed
 */
function malformedMemory(memory: any): boolean {
  return !Number.isFinite(memory?.readAtMs) || !Array.isArray(memory.prs) || !memory.prs.every(isEntry);
}

/**
 * `repo`'s remembered list and when it was read whole, or the reason there is none: `missing` (no file, or no entry for `repo`), `unreadable`
 * (not JSON, the wrong shape, an instant in the future that says nothing about its age) and `too-old` (read whole more than `maxAgeMs` before
 * `nowMs`; exactly `maxAgeMs` is still young). A damaged file is damaged for every repository in it. Never throws.
 *
 * @param given the file, the repository, the instant now and the oldest a whole read may be
 * @param given.path the memory file to read
 * @param given.repo the repository whose list is wanted
 * @param given.nowMs the instant now, which the caller supplies
 * @param given.maxAgeMs how old a whole read may be before it is too old to patch
 */
export function readPrList({ path, repo, nowMs, maxAgeMs }: { path: string; repo: string; nowMs: number; maxAgeMs: number; }): PrListRead {
  const file = readFile(path);
  if (file.error !== undefined) return { ok: false, ...file.error };
  const memory = Object.hasOwn(file.repos, repo) ? file.repos[repo] : undefined;
  if (memory === undefined) return { ok: false, reason: "missing", detail: `no list remembered for ${repo}` };
  const age = nowMs - memory.readAtMs;
  if (age < 0) return { ok: false, reason: "unreadable", detail: `read at ${memory.readAtMs}, after now (${nowMs}): its age is not known` };
  if (age > maxAgeMs) return { ok: false, reason: "too-old", detail: `read whole ${age} ms ago, more than ${maxAgeMs}` };
  return { ok: true, readAtMs: memory.readAtMs, prs: memory.prs };
}

/** Distinct on purpose: each is a different thing for the wiring to log, and a test pins one case to each. */
export type WholeReason = "missing" | "unreadable" | "too-old" | "unnamed-scope" | "view-failed";

export type NarrowedPrList =
  | {
    mode: "narrowed";
    /** The patched list, newest first, as `pr list` orders it (a pull request's number rises with its creation). */
    prs: PrEntry[];
    /** The whole read's instant: write a patched list back with THIS as `readAtMs`, never the current tick's. */
    readAtMs: number;
    /** The numbers `view` was called for, in call order. */
    viewed: number[];
    /** The numbers carried over from the memory without a call. */
    remembered: number[];
  }
  | { mode: "whole"; reason: WholeReason; detail: string; };

/**
 * `repo`'s open pull requests from the remembered list and the pull requests this tick's events named, or `whole` when the list cannot be patched.
 *
 * WHICH SCOPES NAME A PULL REQUEST, for `repo` only (the scopes of every repository may be handed in):
 * - a `pr` scope, and
 * - an `issue` scope whose number is a remembered pull request: a comment on a pull request arrives as `issue_comment` with the PULL REQUEST'S number
 *   and no mark of what it is, and the entry carries `comments`, so reading it as an issue would leave the comment out of the list;
 * - a `sha` scope equal to a remembered pull request's `headRefOid`.
 * A `sha` scope that matches none, and a `merge-group` scope, name no pull request this list can place, so the answer is `whole`. An `issue` scope
 * that is not a remembered number is an issue and costs nothing.
 *
 * Each named pull request is viewed ONCE: an `OPEN` one replaces its entry (or joins the list), a `MERGED` or `CLOSED` one leaves it. A repository
 * with no such scope returns the memory with ZERO `view` calls. A `view` that throws, or answers something that is not that pull request's state, is
 * `whole`: a patch that failed is not a patch, and the list is not half-applied. The patched list keeps the `readAtMs` of the whole read it came from,
 * so a run of patches ages out and is read whole, instead of drifting for ever on events that were never delivered.
 *
 * @param given the repository, the remembered list, the scopes this tick's events named and the view of one pull request
 * @param given.repo the repository the list is for
 * @param given.memory the remembered list, as `readPrList` read it
 * @param given.scopes the scopes of every repository this tick's events named
 * @param given.view answers one pull request as `pr list --json` shapes it, plus `state`, which says it left the list: a patched entry and a listed one must have one shape, so the fields are the `openPrsArgs` list in `work-gate.ts`
 */
export function narrowedPrList({ repo, memory, scopes, view }: {
  repo: string;
  memory: PrListRead;
  scopes: readonly Scope[];
  view: (number: number) => unknown;
}): NarrowedPrList {
  if (!memory.ok) return { mode: "whole", reason: memory.reason, detail: memory.detail };
  const namedPull = namedPullRequests(memory, repo, scopes);
  if ("whole" in namedPull) return namedPull.whole;
  return viewNamed({ memory, named: namedPull.named, view });
}

function viewNamed({ memory, named, view }: { memory: Extract<PrListRead, { ok: true }>; named: Set<number>; view: (number: number) => unknown; }): NarrowedPrList {
  const byNumber = new Map(memory.prs.map((pr) => [pr.number, pr]));
  for (const number of named) {
    const outcome = applyNamedView({ number, view, byNumber });
    if (outcome !== undefined) return outcome;
  }
  const prs = [...byNumber.values()].sort((a, b) => b.number - a.number);
  return { mode: "narrowed", prs, readAtMs: memory.readAtMs, viewed: [...named], remembered: prs.map((pr) => pr.number).filter((number) => !named.has(number)) };
}

/**
 * Applies one named pull request's view to the list: an `OPEN` one replaces its entry or joins the list, a `MERGED` or `CLOSED` one leaves it.
 * Returns the whole-list verdict when the view threw or answered something else; `undefined` when the list was patched.
 * @param given the number, the view of one pull request and the list the view patches
 * @param given.number the pull request the view is for
 * @param given.view answers one pull request as `pr list --json` shapes it, plus `state`
 * @param given.byNumber the list, patched in place
 */
function applyNamedView({ number, view, byNumber }: { number: number; view: (number: number) => unknown; byNumber: Map<number, PrEntry>; }): NarrowedPrList | undefined {
  const viewed = viewPullRequest(view, number);
  if ("whole" in viewed) return viewed.whole;
  const seen = viewed.answer;
  if (seen?.number !== number) return { mode: "whole", reason: "view-failed", detail: `view #${number} answered ${JSON.stringify(seen?.number)}` };
  if (seen.state === "MERGED" || seen.state === "CLOSED") byNumber.delete(number);
  else if (seen.state === "OPEN") {
    byNumber.set(number, withoutKeys(seen, "state") as PrEntry);
  } else return { mode: "whole", reason: "view-failed", detail: `view #${number} has state ${JSON.stringify(seen.state)}` };
  return undefined;
}

function viewPullRequest(view: (number: number) => unknown, number: number): { answer: any } | { whole: NarrowedPrList } {
  try {
    return { answer: view(number) };
  } catch (error) {
    return { whole: { mode: "whole", reason: "view-failed", detail: `view #${number} threw: ${(error as Error).message}` } };
  }
}

/**
 * The numbers of the pull requests this tick's scopes name for `repo`, or the whole-list verdict when a scope names none this list can place.
 * @param memory the remembered list, read whole
 * @param repo the repository the scopes are for
 * @param scopes the scopes this tick's events named
 * @returns the named numbers, or the whole-list verdict
 */
function namedPullRequests(memory: Extract<PrListRead, { ok: true }>, repo: string, scopes: readonly Scope[]): { named: Set<number>; } | { whole: NarrowedPrList; } {
  const named = new Set<number>();
  for (const scope of scopes) {
    const whole = addScopeNames({ named, scope, memory, repo });
    if (whole !== undefined) return whole;
  }
  return { named };
}

function addScopeNames({ named, scope, memory, repo }: { named: Set<number>; scope: Scope; memory: Extract<PrListRead, { ok: true }>; repo: string; }): { whole: NarrowedPrList; } | undefined {
  const outcome = scopeOutcome({ scope, memory, repo });
  if ("whole" in outcome) return outcome;
  outcome.named.forEach((number) => named.add(number));
  return undefined;
}

function scopeOutcome({ scope, memory, repo }: { scope: Scope; memory: Extract<PrListRead, { ok: true }>; repo: string; }): { named: number[]; } | { whole: NarrowedPrList; } {
  if (scope.repo !== repo) return { named: [] };
  if ("number" in scope) return scope.kind === "pr" || memory.prs.some((pr) => pr.number === scope.number) ? { named: [scope.number] } : { named: [] };
  const head = scope.kind === "sha" ? memory.prs.find((pr) => pr.headRefOid === scope.sha) : undefined;
  if (head === undefined) return { whole: { mode: "whole", reason: "unnamed-scope", detail: `${scope.kind} ${scope.sha} names no remembered pull request` } };
  return { named: [head.number] };
}
