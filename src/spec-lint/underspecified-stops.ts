/**
 * The reading of the `underspecified` stops in the row comments: which spec field each worker named, counted by field over a window. A leaf with no imports, so the retro and the tests can read it without the lint.
 */
/** The fields a spec block has, in the order a reader meets them; also the vocabulary an "underspecified" stop names one from. */
export const SPEC_FIELDS = Object.freeze(["files", "tests.path", "tests.cases", "tests", "run", "out_of_scope", "errors", "examples"] as const);

/** A field above this many stops in a day files a class row, to tighten the lint or the spec writer's prompt. */
export const UNDERSPECIFIED_DAILY_LIMIT = 2;
/** A stop that names no field in {@link SPEC_FIELDS} is counted here, never dropped: "which field" being unanswered is itself the finding. */
export const UNNAMED_FIELD = "unnamed";

export type UnderspecifiedStop = { at: number; row: number | null; field: string };
export type UnderspecifiedReading = { status: "read"; total: number; byField: Record<string, number>; overLimit: string[] };

const STOP_LINE = /^[ \t>*_-]*underspecified[*_]*[ \t]*:[*_]*[ \t]*(.*)$/i;

/**
 * THE STOPS in a window, from GitHub issue comments (`created_at`, `body`, `issue_url`): a worker that stops "underspecified" writes a
 * line `Underspecified: <field>[, <field>]` in its comment on the row. Only a line that BEGINS with the word and a colon counts, so the retro's own
 * report line ("Underspecified stops by field: ...") posted on a row is not read back as stops.
 *
 * @param comments the row comments, as GitHub returns them
 * @param window the window to read
 * @param window.since the window's start, in milliseconds
 * @param window.until the window's end, in milliseconds
 */
export function underspecifiedStops(comments: readonly unknown[], { since, until }: { since: number; until: number }): UnderspecifiedStop[] {
  return comments.flatMap((comment) => {
    const { body, created_at: createdAt, issue_url: issueUrl } = (comment ?? {}) as { body?: unknown; created_at?: unknown; issue_url?: unknown };
    const at = typeof createdAt === "string" ? Date.parse(createdAt) : Number.NaN;
    if (typeof body !== "string" || !inWindow(at, since, until)) return [];
    const row = typeof issueUrl === "string" ? Number(issueUrl.split("/").pop()) : Number.NaN;
    return body.split(/\r?\n/).flatMap((line) => {
      const match = STOP_LINE.exec(line);
      return match === null ? [] : fieldsOfLine(match[1]).map((field) => ({ at, row: Number.isInteger(row) ? row : null, field }));
    });
  });
}

/**
 * Whether `at` falls inside the window: at or past `since`, and before `until`. PURE.
 * @param at the comment's time, when it parsed
 * @param since the window's start
 * @param until the window's end
 * @returns whether `at` falls inside the window
 */
function inWindow(at: number, since: number, until: number): boolean {
  return at >= since && at < until;
}

function fieldsOfLine(rest: string): string[] {
  const tokens = rest.split(/[,;]|\band\b/i).map((token) => token.trim()).filter((token) => token !== "");
  return tokens.length === 0 ? [UNNAMED_FIELD] : tokens.map(fieldOf);
}

/**
 * The spec field a stop's token names: `tests.cases[2].then` is `tests.cases`, `` `Files` `` is `files`, and anything else is {@link UNNAMED_FIELD}.
 * Only emphasis markers go: an underscore inside `out_of_scope` is part of the field's name, so only the edge underscores of `_files_` are stripped.
 *
 * @param token the text of one field the stop names
 */
export function fieldOf(token: string): string {
  const cleaned = token.toLowerCase().replace(/[`*]/g, "").trim().replace(/^_+|_+$/g, "").replace(/\[\d+\]/g, "");
  return SPEC_FIELDS.find((field) => cleaned === field || cleaned.startsWith(`${field}.`)) ?? UNNAMED_FIELD;
}

/**
 * The count by field, and the fields above {@link UNDERSPECIFIED_DAILY_LIMIT} (the unnamed bucket included: it says the worker was not made to name one).
 *
 * @param stops the stops in the window
 */
export function underspecifiedReading(stops: readonly UnderspecifiedStop[]): UnderspecifiedReading {
  const byField: Record<string, number> = {};
  for (const { field } of stops) byField[field] = (byField[field] ?? 0) + 1;
  const overLimit = Object.entries(byField).filter(([, count]) => count > UNDERSPECIFIED_DAILY_LIMIT).sort((a, b) => b[1] - a[1]).map(([field]) => field);
  return { status: "read", total: stops.length, byField, overLimit };
}

/**
 * The report's lines. `null` is a read nobody made or that was refused: `unknown`, never `none`.
 *
 * @param reading the count by field, or null when it was not read
 */
export function underspecifiedLines(reading: UnderspecifiedReading | null | undefined): string[] {
  const label = "- Underspecified stops by field";
  if (reading === null || reading === undefined) return [`${label}: unknown (the row comments could not be read)`];
  if (reading.total === 0) return [`${label}: none in the 24 hours`];
  const counts = Object.entries(reading.byField).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([field, count]) => `${field} ${count}`).join(", ");
  const over = reading.overLimit.map((field) => `  - \`${field}\` is above ${UNDERSPECIFIED_DAILY_LIMIT} a day (${reading.byField[field]}): file a \`ready\` class row to tighten the lint or the spec writer's prompt for it`);
  return [`${label}: ${counts} (${reading.total} in all)`, ...over];
}
