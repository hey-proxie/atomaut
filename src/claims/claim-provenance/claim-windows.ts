/** Who held a row and when, from GitHub's own label events. PURE. */
import { SESSION_PREFIX } from "../../project/project-vocabulary.ts";
import type { Claim, LabelEvent, ParsedJson } from "../claim-provenance.types.ts";

/**
 * Pure: render one row's claim windows as a sentence, or say plainly that no session ever claimed it.
 * "Nobody claimed this" and "the record is missing" are different states, so they must not produce the identical blank.
 * @param claims the row's claim windows, from claimsFromEvents
 */
export function describeClaims(claims: Claim[]): string {
  if (claims.length === 0) return "no session ever claimed this row -- UNATTRIBUTABLE";
  return claims.map(({ session, from = "an unrecorded time", to = "still labelled" }) =>
    `claimed by ${session} from ${from} to ${to}`).join("; ");
}

/**
 * Pure: the session:<name> claims a row's label history records, each with the window it was held for.
 * `to` is absent for a claim whose label is still on the row: an open window, which must not render like an unknown one.
 * A session that claimed, declined and claimed again yields two windows, since the gap is where another session could have held the row.
 * An unlabeled with no open window before it is a claim with a known end and an unknown start, because the label was applied at creation, where GitHub records no labeled event.
 * @param events the row's label events
 */
export function claimsFromEvents(events: LabelEvent[]): Claim[] {
  const sorted = [...events].filter((event) => event.label.startsWith(SESSION_PREFIX))
    .toSorted((a, b) => a.at.localeCompare(b.at));
  const claims: Claim[] = [];
  for (const entry of sorted) applyLabelEvent(claims, entry);
  return claims;
}

function applyLabelEvent(claims: Claim[], { event, label, at }: LabelEvent): void {
  const session = label.slice(SESSION_PREFIX.length);
  if (event === "labeled") {
    claims.push({ session, from: at });
    return;
  }
  const open = claims.findLast((c) => c.session === session && c.to === undefined);
  if (open) open.to = at;
  else claims.push({ session, to: at });
}

/**
 * Pure: group the projected repository event log into `issue number -> label events`.
 * @param events the event log's lines, parsed
 */
export function labelEventsByIssue(events: unknown[]): Map<number, LabelEvent[]> {
  const byNumber: Map<number, LabelEvent[]> = new Map();
  for (const raw of events) addLabelEvent(byNumber, (raw as ParsedJson));
  return byNumber;
}

function addLabelEvent(byNumber: Map<number, LabelEvent[]>, event: ParsedJson): void {
  const isMalformedEvent = typeof event?.number !== "number" || typeof event?.label !== "string" || typeof event?.at !== "string"
    || (event?.event !== "labeled" && event?.event !== "unlabeled");
  if (isMalformedEvent) {
    throw new Error(`claim-provenance: a label event is missing its issue, label, kind or time -- `
      + `refusing to guess. Got: ${JSON.stringify(event).slice(0, 200)}`);
  }
  const list = byNumber.get(event.number) ?? [];
  list.push({ event: event.event, label: event.label, at: event.at });
  byNumber.set(event.number, list);
}

/**
 * Pure: one JSON object per line into a list. A line that does not parse throws, since skipping it would drop a claim and report its row as unattributable.
 * One object per line survives concatenating the pages, which a per-page array would not, since gh cannot slurp and jq together.
 * @param raw the event log's text, one object per line
 */
export function parseEventLines(raw: string): unknown[] {
  return raw.split("\n").filter((line) => line.trim().length > 0).map((line, index) => {
    try {
      return JSON.parse(line);
    } catch (error) {
      throw new Error(`claim-provenance: line ${index + 1} of the event log was not JSON -- refusing to `
        + `guess. First 200 chars: ${line.slice(0, 200)}`, { cause: error });
    }
  });
}
