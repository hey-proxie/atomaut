/** Every closed row with its label history, refused when either read is partial. */
import type { RowsRun } from "../../plugins/contracts/code-host-rows/record-shapes.types.ts";
import { rows } from "../../plugins/rows.ts";
import { REPO } from "../../project/project-identity.ts";
import { SESSION_PREFIX } from "../../project/project-vocabulary.ts";
import type { ClosedRowEvents, ClosedRowListingEntry, ClosedRowReadOptions, LabelEvent, OpenIssue, ParsedJson } from "../claim-provenance.types.ts";
import { labelEventsByIssue, parseEventLines } from "./claim-windows.ts";
import { defaultReadRun } from "./read-runner.ts";

/**
 * The most closed rows the listing asks for: a listing of exactly this many is refused, since a truncated one looks the same.
 */
const CLOSED_ROW_LIMIT = 1000;

/**
 * Every CLOSED row's label history, from two reads: the closed rows, and the repository's whole event log.
 * The log is read whole rather than through the timeline, because GitHub keeps each label event after its label is removed, so the log records who claimed a row.
 * stateReason is asked for in the listing, or reportableUnattributable can never see a NOT_PLANNED row.
 * gh failing throws at either read: an empty list here would report every closed row as unattributable at once, turning one broken query into hundreds of false findings.
 * @param deps the reads' options, optional
 * @param deps.run the runner the reads go through
 * @param deps.openIssues the open rows, with their labels, which the log is checked against
 */
export function fetchClosedRowEvents({ run = defaultReadRun, openIssues }: ClosedRowReadOptions = {}): ClosedRowEvents[] {
  const closed = parseClosedRows(closedRowListingText(run), CLOSED_ROW_LIMIT);
  const byNumber = labelEventsByIssue(parseEventLines(labelEventLogText(run)));
  if (openIssues) refuseShortLog(openIssues, byNumber);
  return closed.map(({ number, title, closedAt, stateReason }) =>
    ({ number, title, closedAt, stateReason, events: byNumber.get(number) ?? [] }));
}

function closedRowListingText(run: RowsRun): string {
  try {
    return rows().closedRowListingTextOf({ repo: REPO, limit: CLOSED_ROW_LIMIT, run });
  } catch (error) {
    throw new Error(`claim-provenance: could not list closed rows from ${REPO} -- refusing to audit a `
      + `population it could not read. ${(error as Error).message}`, { cause: error });
  }
}

function labelEventLogText(run: RowsRun): string {
  try {
    return rows().labelEventLogTextOf({ repo: REPO, run });
  } catch (error) {
    throw new Error(`claim-provenance: could not read ${REPO}'s issue-event log -- refusing to report `
      + `every closed row as unattributable on a failed read. ${(error as Error).message}`,
    { cause: error });
  }
}

function refuseShortLog(openIssues: OpenIssue[], byNumber: Map<number, LabelEvent[]>): void {
  const missing = claimsWithNoEvent(openIssues, byNumber);
  if (missing.length > 0) {
    throw new Error(`claim-provenance: ${missing.length} row(s) carry a \`${SESSION_PREFIX}\` label right now `
      + `whose \`labeled\` event is not in the log read back (${missing.map((n) => `#${n}`).join(", ")}) `
      + `-- the log is SHORT, so every "unattributable" verdict drawn from it would be wrong. Refusing `
      + `to report a partial history as a complete one.`);
  }
}

/**
 * The floor: a row carrying a session: label right now must have the event that applied it.
 * Nothing else here can tell a complete event log from a partial one, so the check tests the log against a population it derives independently: every open row's live claim label is shown by GitHub on the issue itself, so a log missing its labeled event is short, and every unattributable verdict drawn from it is worthless.
 * @param openIssues the open rows, with their labels
 * @param byNumber the label events of each issue, from the log
 * @returns rows whose live claim label has no event -- empty is the passing answer
 */
export function claimsWithNoEvent(openIssues: OpenIssue[], byNumber: Map<number, LabelEvent[]>): number[] {
  const missing = [];
  for (const { number, labels } of openIssues) {
    if (hasUnseenClaim(labels, byNumber.get(number) ?? [])) missing.push(number);
  }
  return missing;
}

function hasUnseenClaim(labels: string[], events: LabelEvent[]): boolean {
  const live = labels.filter((label) => label.startsWith(SESSION_PREFIX));
  const seen = new Set(events.filter((event) => event.event === "labeled").map((event) => event.label));
  return live.some((label) => !seen.has(label));
}

/**
 * Parses `gh issue list --json number,title,closedAt,stateReason`. A response of exactly `limit` rows throws: it is
 * indistinguishable from a truncated one, and a closed row missing from this listing is silently not audited rather than reported.
 * stateReason is optional, and absent is not NOT_PLANNED: reading a missing field as not planned would silently empty the finding.
 * @param raw the listing's text, as gh printed it
 * @param limit the most rows the listing asked for
 */
export function parseClosedRows(raw: string, limit: number): ClosedRowListingEntry[] {
  const parsed = parseListingJson(raw);
  if (!Array.isArray(parsed)) {
    throw new TypeError(`claim-provenance: gh's closed-row listing was not a list -- refusing to guess. `
      + `Got: ${JSON.stringify(parsed).slice(0, 200)}`);
  }
  if (parsed.length === limit) {
    throw new Error(`claim-provenance: gh returned exactly the requested limit (${limit}) of closed rows `
      + `-- indistinguishable from a truncated result. Raise CLOSED_ROW_LIMIT.`);
  }
  return parsed.map((entry: unknown) => closedRowFromEntry(entry));
}

function parseListingJson(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch (error) {
    throw new Error(`claim-provenance: gh's closed-row listing was not JSON -- refusing to guess. `
      + `First 200 chars: ${raw.slice(0, 200)}`, { cause: error });
  }
}

function closedRowFromEntry(entry: unknown) {
  const row = (entry as ParsedJson);
  if (typeof row?.number !== "number" || typeof row?.title !== "string" || typeof row?.closedAt !== "string") {
    throw new TypeError(`claim-provenance: a closed row is missing number/title/closedAt -- refusing to `
      + `guess. Got: ${JSON.stringify(entry).slice(0, 200)}`);
  }
  return {
    number: row.number, title: row.title, closedAt: row.closedAt,
    stateReason: typeof row.stateReason === "string" ? row.stateReason : undefined,
  };
}
