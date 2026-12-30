/**
 * The rows and pull requests the wakes name, and which of them the store already settles.
 */

import type { TraceEvent } from "../../store.ts";
import { subjectOf, subjectsOf as subjectsOfKey } from "../../store/subjects/cause-key.ts";
import type { Named } from "./wake-subjects.types.ts";

/**
 * Which row or pull request, as one string: the form `githubEventsOfMerged` keeps its `merged` set in.
 * @param named the row or pull request
 * @param named.number its number
 * @param named.isPull whether it is a pull request
 * @param named.repo its repository's short name, or null for the primary repository
 */
export const nameOf = ({ number, isPull, repo }: Named) => (isPull ? `${repo ?? "primary"}#${number}` : `row ${number}`);

/**
 * The rows and pull requests the wakes of the window name, each once, in the order a wake first named it. The oldest first, so that when the budget stops the reading it is the newest wakes that stay unexplained.
 * @param held the events the store holds
 * @param since the earliest wake time read
 */
export function namedByWakes(held: TraceEvent[], since: number) {
  const wakes = held.filter((event) => event.kind === "wake" && event.causeKey && event.at >= since).toSorted((a, b) => a.at - b.at);
  return new Map(wakes.flatMap((wake) => namedByKey(String(wake.causeKey))).map((subject) => [nameOf(subject), subject])).values().toArray();
}

/**
 * The numbers in `list` that are numbers.
 * @param list the values to keep the numbers of
 */
const numbers = (list: unknown[]) => list.filter((number) => typeof number === "number");

/**
 * The rows and pull requests ONE ledger key names, the way `aggregate/` reads it, so what is read here is what a repeat is judged by. A key naming none (`ready-queue-empty`) names none.
 * @param key the cause key of a wake
 */
function namedByKey(key: string): Named[] {
  const named = { ...subjectOf(key), ...subjectsOfKey(key) };
  return [
    ...numbers([named.row, ...(named.rows ?? [])]).map((number) => ({ number, isPull: false, repo: null })),
    ...numbers([named.pr, ...(named.prs ?? [])]).map((number) => ({ number, isPull: true, repo: named.repo ?? null })),
  ];
}

/**
 * What a reading can no longer change: a row that was closed, a pull request that was merged or closed. A subject with none of these is open, so its record grows and a stored reading may be stale.
 * @param held the events the store holds
 */
export function settledIn(held: TraceEvent[]) {
  const github = held.filter((event) => event.source === "github");
  return new Set([
    ...github.flatMap(({ kind, row }) => (kind === "closed" && typeof row === "number" ? [nameOf({ number: row, isPull: false, repo: null })] : [])),
    ...github.flatMap(({ kind, pr, repo: repository = null }) => (typeof pr === "number" && isSettlingEvent(kind) ? [nameOf({ number: pr, isPull: true, repo: repository })] : [])),
  ]);
}

/**
 * Whether the event settles the pull request it names: it was merged, or it was closed. PURE.
 * @param kind the event's kind
 * @returns whether the event settles its pull request
 */
function isSettlingEvent(kind: string): boolean {
  return kind === "merged" || kind === "closed";
}
