/**
 * Reads the decision log back into one entry per routing, whichever shape wrote its lines. `decision-provider.ts` writes the lines; this module only reads them.
 */
import { isRecord } from "../lib/is-record.ts";

/** The `outcome` of a REQUEST line: the provider was asked and nothing has come of it. An OUTCOME line's is the caller's label, and a still-open decision reads as this one. */
export const OUTCOME_ASKED = "asked";

/** One routing as the log reads: `at` is the REQUEST's when there was one, `asked` says whether the provider was ever asked, and `outcome` is {@link OUTCOME_ASKED} while none has come. */
export type LoggedDecision = { use: string; id?: string; at: number; asked: boolean; outcome: string; reason?: string };

const isLine = (value: unknown): value is Record<string, unknown> & { use: string; at: number } =>
  isRecord(value) && typeof value.use === "string" && typeof value.at === "number";

/**
 * ONE ENTRY PER ROUTING, whichever shape wrote its lines. A request line (it has `answers`, with or without the `outcome: "asked"` it has carried since #4754) opens an entry, and the
 * next outcome line of the same `use` and `id` closes it; an outcome line with nothing open is a routing nobody asked the provider about (an override, a fallback with the use off)
 * and is an entry of its own; a request never closed stays `asked`. Pairing is by `use`, `id` and file order, which is time order because the log is only ever appended. Lines
 * that are not a use and a time are skipped, so a half-written tail does not stop the count.
 *
 * @param lines the log's lines in file order, each as read from the file
 */
export function decisionsIn(lines: readonly unknown[]): LoggedDecision[] {
  const decisions: LoggedDecision[] = [];
  const open = new Map<string, LoggedDecision[]>();
  for (const line of lines) {
    readLogLine({ decisions, open, line });
  }
  return decisions;
}

function readLogLine({ decisions, open, line }: { decisions: LoggedDecision[]; open: Map<string, LoggedDecision[]>; line: unknown; }): void {
  if (!isLine(line)) return;
  const id = typeof line.id === "string" ? line.id : undefined;
  const key = `${line.use}\u0000${id ?? ""}`;
  if (isRecord(line.answers)) {
    openRequestLine({ decisions, open, line, id, key });
    return;
  }
  closeOutcomeLine({ decisions, open, line, id, key });
}

/**
 * A REQUEST line opens an entry: it goes to `decisions`, and when it names an `id` it also goes on `open`'s
 * list for its key, for the outcome line of the same `use` and `id` that closes it.
 *
 * @param seams the log being read and the line being read
 * @param seams.decisions the entries collected so far, in file order
 * @param seams.open the entries still open, by `use` and `id`
 * @param seams.line the request line, already known to be a line and to carry `answers`
 * @param seams.id the line's `id`, when it names one
 * @param seams.key the line's pairing key, `use` and `id`
 */
function openRequestLine({ decisions, open, line, id, key }: { decisions: LoggedDecision[]; open: Map<string, LoggedDecision[]>; line: Record<string, unknown> & { use: string; at: number; }; id: string | undefined; key: string; }): void {
  const request: LoggedDecision = { use: line.use, ...(id === undefined ? {} : { id }), at: line.at, asked: true, outcome: OUTCOME_ASKED };
  decisions.push(request);
  if (id !== undefined) open.set(key, [...(open.get(key) ?? []), request]);
}

/**
 * An OUTCOME line closes the open request of its `use` and `id` when one is open, and is an entry of its
 * own when none is. A line with no `outcome` is not a routing and is skipped.
 *
 * @param seams the log being read and the line being read
 * @param seams.decisions the entries collected so far, in file order
 * @param seams.open the entries still open, by `use` and `id`
 * @param seams.line the outcome line, already known to be a line and to carry no `answers`
 * @param seams.id the line's `id`, when it names one
 * @param seams.key the line's pairing key, `use` and `id`
 */
function closeOutcomeLine({ decisions, open, line, id, key }: { decisions: LoggedDecision[]; open: Map<string, LoggedDecision[]>; line: Record<string, unknown> & { use: string; at: number; }; id: string | undefined; key: string; }): void {
  const outcome = typeof line.outcome === "string" ? line.outcome : undefined;
  if (outcome === undefined) return;
  const reason = typeof line.reason === "string" ? { reason: line.reason } : {};
  const request = id === undefined ? undefined : open.get(key)?.shift();
  if (request !== undefined) Object.assign(request, { outcome, ...reason });
  else decisions.push({ use: line.use, ...(id === undefined ? {} : { id }), at: line.at, asked: false, outcome, ...reason });
}
