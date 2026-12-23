/**
 * Which rows a pull request body closes: its `Closes` lines read as `#n` and `owner/repo#n` references, and each one named as the row of the declared tracker it is in.
 */
import { rowName } from "./reading-report.ts";
import type { RowRef, TrackerRef } from "./wakes-types.ts";

/**
 * The rows a pull request body closes. `Closes: none -- ...` closes nothing, and a reference to another repository's issue is not a row.
 * @param body the string
 * @param rowRepo the repository rows live in (the project's own tracker): a bare `#n` is one of ITS rows
 */
export function rowsClosedBy(body: string, rowRepo: string): number[] {
  const rows = new Set<number>();
  for (const ref of closingReferences(body)) if (!ref.repo || ref.repo === rowRepo) rows.add(ref.number);
  return [...rows];
}

/**
 * Every `#n` or `owner/repo#n` a body's `Closes` lines name, `repo` absent for a bare one. `Closes: none -- ...` closes nothing.
 * @param body the pull request body
 */
function closingReferences(body: string): { repo: string | undefined; number: number; }[] {
  const found: { repo: string | undefined; number: number; }[] = [];
  for (const line of body.split("\n")) found.push(...closingReferencesOfLine(line));
  return found;
}

function closingReferencesOfLine(line: string): { repo: string | undefined; number: number; }[] {
  const closing = /^\s*closes\b:?\s*(.*)$/i.exec(line);
  if (!closing || /^none\b/i.test(closing[1])) return [];
  return [...closing[1].matchAll(/(?:([\w.-]+\/[\w.-]+))?#(\d+)/g)].map((ref) => ({ repo: ref[1], number: Number(ref[2]) }));
}

/**
 * @param key the tracker's key, empty for the project's own
 * @param row the row's number
 */
export const rowRef = (key: string, row: number): RowRef => (key === "" ? row : rowName(key, row));

export const refOf = (entry: { key?: string; row: number; }) => rowRef(entry.key ?? "", entry.row);

/**
 * The rows a pull request body closes in ANY declared tracker (#4080), each as `{ key, row }`. A bare `#n` is the project's own tracker's row (the empty key), as
 * `pr-open` reads it; `owner/repo#n` is the row of the tracker declared at that repository, and an `owner/repo` that is no declared tracker is not a row.
 * @param body the pull request body
 * @param trackers the declared trackers
 */
export function rowsClosedInTrackers(body: string, trackers: TrackerRef[]): { key: string; row: number; }[] {
  const own = trackers.find((tracker) => tracker.key === "");
  const rows: Map<RowRef, { key: string; row: number; }> = new Map();
  for (const ref of closingReferences(body)) {
    const tracker = ref.repo ? trackers.find((candidate) => candidate.repo === ref.repo) : own;
    if (tracker) rows.set(rowRef(tracker.key, ref.number), { key: tracker.key, row: ref.number });
  }
  return [...rows.values()];
}
