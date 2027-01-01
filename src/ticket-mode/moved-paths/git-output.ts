// @ts-check
/**
 * The NUL separated output of the git commands the read of moved paths runs (HEY-444, HEY-677).
 */
import type { DiffRow, LoggedCommit } from "./find.types.ts";

/** The byte 1 a log's format starts each commit with, which no status and no id holds. */
export const COMMIT_MARK = String.fromCodePoint(1);

/** The commits of the `output` of a `git log -z --name-status` whose format starts each with {@link COMMIT_MARK} and gives its id, time and subject. PURE. */
export function parseLog(output: string): LoggedCommit[] {
  return output.split(COMMIT_MARK).slice(1).map((record) => {
    const [commit, at, subject, ...rows] = record.split("\0");
    return { commit, at, subject, rows: parseRows(rows.join("\0")) };
  });
}

/** The rows of the `output` of `git diff -z --name-status`: each a status, a path and, for a rename or copy, the new path. PURE. */
export function parseRows(output: string): DiffRow[] {
  const fields = output.split("\0").values();
  const rows: DiffRow[] = [];
  for (const status of fields) if (status !== "") rows.push(rowOf(status.trim().charAt(0), fields));
  return rows;
}

/** The row of `status`, its paths taken from `fields`. */
function rowOf(status: string, fields: Iterator<string>): DiffRow {
  const path = String(fields.next().value);
  return status === "R" || status === "C" ? { status, path, to: String(fields.next().value) } : { status, path };
}
