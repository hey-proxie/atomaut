/** The lines the teardown prints about what each test file left in its TMPDIR. */
import type { DirectoryDetail, EntryDetail, Leak } from "../private-temporary.types.ts";

export const ENTRIES_NAMED_PER_FILE = 5;

/**
 * The report's lines: one per leaking file naming the file and what it left, then a total. Empty when nothing leaked, so a clean run adds nothing to the output.
 * Each line KEEPS its earlier text as a prefix and appends what each named entry is, so a log grep for `<file> left N in its TMPDIR` still matches.
 * @param leaks the test files that left something, sorted by file
 */
export function leakReport(leaks: Leak[]): string[] {
  if (leaks.length === 0) return [];
  const lines = leaks.map(({ file, entries, details }) => {
    const shown = entries.slice(0, ENTRIES_NAMED_PER_FILE).join(", ");
    const more = entries.length > ENTRIES_NAMED_PER_FILE ? `, ... and ${entries.length - ENTRIES_NAMED_PER_FILE} more` : "";
    const what = details.length > 0 ? `; ${details.map(describeDetail).join("; ")}` : "";
    return `  ${file} left ${entries.length} in its TMPDIR: ${shown}${more}${what}`;
  });
  return [`private-tmp: ${leaks.length} test file(s) left something in their private TMPDIR (removed with the run):`, ...lines];
}

function describeDetail(detail: EntryDetail): string {
  switch (detail.kind) {
    case "vanished": { return `${detail.name}: vanished before it could be read`; }
    case "unreadable": { return `${detail.name}: unreadable (${detail.reason})`; }
    case "file": { return `${detail.name}: file, modified ${ago(detail.ageMs)} before the teardown`; }
    case "other": { return `${detail.name}: not a file or directory, modified ${ago(detail.ageMs)} before the teardown`; }
    case "directory": { return describeDirectory(detail); }
  }
}

function describeDirectory(detail: DirectoryDetail): string {
  const what = detail.count === 0
    ? "empty directory"
    : `directory of ${detail.count} ${detail.count === 1 ? "entry" : "entries"} (${detail.first.join(", ")}${detail.count > detail.first.length ? ", ..." : ""})`;
  return `${detail.name}: ${what}, modified ${ago(detail.ageMs)} before the teardown`;
}

/**
 * `120ms`, `5.0s`, `3m07s`, `2h05m`: how long before the teardown, to the precision that tells a late writer from a removal that never ran.
 * @param ms the age in milliseconds
 */
function ago(ms: number): string {
  if (ms < 1000) return `${Math.round(ms)}ms`;
  const seconds = ms / 1000;
  if (seconds < 60) return `${seconds.toFixed(1)}s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m${String(Math.floor(seconds % 60)).padStart(2, "0")}s`;
  return `${Math.floor(minutes / 60)}h${String(minutes % 60).padStart(2, "0")}m`;
}
