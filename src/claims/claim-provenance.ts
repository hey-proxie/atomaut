// @ts-check
/**
 * This module reads GitHub's own label events and writes no second copy of them: a second copy would be a fact nothing compares.
 */
import { REPO } from "../project/project-identity.ts";
import { SESSION_PREFIX } from "../project/project-vocabulary.ts";
import { rows } from "../plugins/rows.ts";
import type { RowsRun } from "../plugins/contracts/code-host-rows.ts";

/**
 * The timeout for each read the audit makes. A bound meant for one read would cut a complete read short as the repository grows, and a check that dies as its population grows stops running when it matters most.
 */
const CALL_MS = 10 * 60_000;

const defaultRun: RowsRun = (commandArguments) => rows().gateRun({ timeoutMs: CALL_MS, capture: false })(commandArguments);

/**
 * The most closed rows the listing asks for: a listing of exactly this many is refused, since a truncated one looks the same.
 */
const CLOSED_ROW_LIMIT = 1000;

export type LabelEvent = { event: "labeled" | "unlabeled", label: string, at: string };
export type ClosedRowEvents = { number: number, title: string, closedAt: string, stateReason?: string, events: LabelEvent[] };
export type Claim = { session: string, from: string, to: string | null };

type ParsedJson = ReturnType<typeof JSON.parse>;
type Attribution = { verdict: "worker" | "work" | "undeclared"; line: string; };

/**
 * Pure: render one row's claim windows as a sentence, or say plainly that no session ever claimed it.
 * "Nobody claimed this" and "the record is missing" are different states, so they must not produce the identical blank.
 * @param claims the row's claim windows, from claimsFromEvents
 */
export function describeClaims(claims: Claim[]): string {
  if (claims.length === 0) return "no session ever claimed this row -- UNATTRIBUTABLE";
  return claims.map(({ session, from, to }) =>
    `claimed by ${session} from ${from || "an unrecorded time"} to ${to ?? "still labelled"}`).join("; ");
}

/**
 * Rows taken by hand before row-claim.ts was the only route in carry no claim event, and nothing recovers them, so the check binds from this date.
 * The older rows are reported and never counted as findings; a row closed after this date that names no claimant is a hand claim that got past row-claim's guard, which is worth a person's attention.
 */
export const PROVENANCE_REQUIRED_FROM = "2026-09-09T13:00:00Z";

/**
 * Pure: the rows an audit should REPORT, out of the ones it cannot attribute. Having no claim event is not the same as needing a person:
 * a row closed NOT_PLANNED was never worked, so its missing claimant is no defect and it is left out.
 * A row with no stateReason stays reportable, since a missing field must not empty the finding.
 * @param rows the closed rows, with their events
 * @param opts the options
 * @param opts.since when given, only rows closed after this ISO time count
 */
export function reportableUnattributable(rows: ClosedRowEvents[], { since }: { since?: string; } = {}): ClosedRowEvents[] {
  return unattributableClosedRows(rows, { since }).filter((r) => r.stateReason !== "NOT_PLANNED");
}

/**
 * Pure: which closed rows have no claim event at all. These must be named, never skipped: a row claimed by hand leaves no event to find, so it is a real population, not a synthetic one.
 * @param rows the closed rows, with their events
 * @param opts the options
 * @param opts.since when given, only rows closed after this ISO time are returned
 */
export function unattributableClosedRows(rows: ClosedRowEvents[], { since }: { since?: string; } = {}): ClosedRowEvents[] {
  return rows.filter((r) => claimsFromEvents(r.events).length === 0
    && (since === undefined || r.closedAt > since));
}

/**
 * Pure: the session:<name> claims a row's label history records, each with the window it was held for.
 * `to` is null for a claim whose label is still on the row: an open window, which must not render like an unknown one.
 * A session that claimed, declined and claimed again yields two windows, since the gap is where another session could have held the row.
 * An unlabeled with no open window before it is a claim with a known end and an unknown start, because the label was applied at creation, where GitHub records no labeled event.
 * @param events the row's label events
 */
export function claimsFromEvents(events: LabelEvent[]): Claim[] {
  const sorted = [...events].filter((e) => e.label.startsWith(SESSION_PREFIX))
    .sort((a, b) => a.at.localeCompare(b.at));
  const claims: Claim[] = [];
  for (const entry of sorted) applyLabelEvent(claims, entry);
  return claims;
}

function applyLabelEvent(claims: Claim[], { event, label, at }: LabelEvent): void {
  const session = label.slice(SESSION_PREFIX.length);
  if (event === "labeled") {
    claims.push({ session, from: at, to: null });
    return;
  }
  const open = claims.findLast((c) => c.session === session && c.to === null);
  if (open) open.to = at;
  else claims.push({ session, from: "", to: at });
}

/**
 * Pure: what a row with no claim event can honestly be said to be, given its closing pull request.
 * The middle verdict is the point: a row closed by a merged PR that names the work is not a finding, and calling it undeclared would put shipped work beside a row whose history cannot be rebuilt.
 * - `worker`: a PR opened after ARM_LABELS_FROM that carries a session:* label names the worker.
 * - `work`: a PR opened before that cutoff names the work and not the worker, and no PR carried a label then, so its absence says nothing about the process.
 * - `undeclared`: no merged closing PR, so nothing declared the work; or a PR after the cutoff with no session label, which means the row was never claimed through row-claim.
 * A row reaches this function only with no claim event, so arm-pr never copied a session label onto its PR; after the cutoff, no label is what every such PR looks like.
 * It is a verdict rather than a boolean, because a boolean put the middle case beside the undeclared one, and the record gaps stayed in the finding forever.
 * The date is compared with the PR's createdAt rather than when its label was applied, which under-attributes a PR opened before the cutoff and armed after it; that is deliberate, since a missed attribution is a row a person looks at.
 * @param pr the closing pull request, or null when nothing closed the row
 */
export function attributionFor(pr: ClosingPr | null): { verdict: "worker" | "work" | "undeclared"; line: string; } {
  if (pr === null || !pr.merged) return unmergedAttribution();
  if (pr.createdAt < ARM_LABELS_FROM) return beforeArmAttribution(pr);
  if (pr.sessionLabels.length === 0) return unlabelledAttribution(pr);
  return armedAttribution(pr);
}

function unmergedAttribution(): Attribution {
  return { verdict: "undeclared", line: "no session ever claimed this row and no merged pull request "
    + "declared it -- the work landed with nothing recording who did it" };
}

function beforeArmAttribution(pr: ClosingPr): Attribution {
  return { verdict: "work", line: `closed by merged PR #${pr.number} (${pr.headRefName}) -- that names `
    + `the WORK, not the worker; PRs before ${ARM_LABELS_FROM} carry no session label (#839)` };
}

function unlabelledAttribution(pr: ClosingPr): Attribution {
  return { verdict: "undeclared", line: `closed by merged PR #${pr.number} (${pr.headRefName}), opened `
    + `after #839 and carrying no session label -- the row was never claimed through row-claim` };
}

function armedAttribution(pr: ClosingPr): Attribution {
  return { verdict: "worker", line: `closed by merged PR #${pr.number} `
    + `(${pr.headRefName}), armed with ${pr.sessionLabels.join(", ")}` };
}

export type ClosingPr = { number: number, headRefName: string, merged: boolean, createdAt: string, sessionLabels: string[] };

/**
 * One row's closing pull request, read one row at a time. The batched timeline narrows each row's history to a budget shared across the request and reports a totalCount within that window,
 * so a check can pass while history is missing; asking per row is the only shape whose bound is knowable.
 * A failed read throws, since null would report that no PR declared the row, the most serious verdict, on a network error.
 * @param number the row's issue number
 * @param deps the read's options, optional
 * @param deps.run the runner the read goes through
 */
export function fetchClosingPullRequest(number: number, { run = defaultRun }: { run?: RowsRun; } = {}): ClosingPr | null {
  return closingPrFromResponse(closingTimelineText(number, run), number);
}

function closingTimelineText(number: number, run: RowsRun): string {
  try {
    return rows().closingTimelineTextOf({ repo: REPO, number, run });
  } catch (error) {
    throw new Error(`claim-provenance: could not read #${number}'s closing pull request -- refusing to `
      + `report it as undeclared on a failed read. ${(error as Error).message}`, { cause: error });
  }
}

/**
 * Pure: the closing PR out of fetchClosingPullRequest's response, or null when the closer was not a pull request. A response this cannot parse throws rather than reading as "nothing closed it".
 * createdAt is the one field whose absence would leave the finding, so it throws where the others default: a missing merged reads false and missing labels read [], and both fail closed into undeclared.
 * A defaulted createdAt would compare as earlier than the cutoff, reading as work and silently emptying the finding.
 * @param raw the response text, as the closing read returned it
 * @param number the row's issue number, for the errors
 */
export function closingPrFromResponse(raw: string, number: number): ClosingPr | null {
  const nodes = timelineNodesOf(parseClosingResponse(raw, number), number);
  const pr = nodes.map((n: ParsedJson) => n?.closer)
    .findLast((c: ParsedJson) => typeof c?.number === "number");
  if (!pr) return null;
  refuseWithoutCreatedAt(pr, number);
  return closingPrRecord(pr);
}

function parseClosingResponse(raw: string, number: number): ParsedJson {
  try {
    return JSON.parse(raw);
  } catch (error) {
    throw new Error(`claim-provenance: #${number}'s closing-PR response was not JSON -- refusing to `
      + `guess. First 200 chars: ${raw.slice(0, 200)}`, { cause: error });
  }
}

function timelineNodesOf(parsed: ParsedJson, number: number): ParsedJson[] {
  const nodes = parsed?.data?.repository?.issue?.timelineItems?.nodes;
  if (!Array.isArray(nodes)) {
    throw new TypeError(`claim-provenance: #${number}'s closing-PR response had no timeline -- refusing to `
      + `guess. Got: ${JSON.stringify(parsed ?? null).slice(0, 200)}`);
  }
  return nodes;
}

function refuseWithoutCreatedAt(pr: ParsedJson, number: number): void {
  if (typeof pr.createdAt !== "string" || pr.createdAt === "") {
    throw new Error(`claim-provenance: #${number}'s closing PR #${pr.number} came back with no createdAt -- `
      + "refusing to guess which side of #839 it was opened on, because read as the earlier side it leaves "
      + "the finding.");
  }
}

function closingPrRecord(pr: ParsedJson): ClosingPr {
  return {
    number: pr.number,
    headRefName: typeof pr.headRefName === "string" ? pr.headRefName : "an unrecorded branch",
    merged: pr.merged === true,
    createdAt: pr.createdAt,
    sessionLabels: (pr.labels?.nodes ?? []).map((label: ParsedJson) => label?.name)
      .filter((n: unknown) => typeof n === "string" && n.startsWith(SESSION_PREFIX)),
  };
}

/**
 * The instant the closing pull requests began to carry their worker: a boundary in time, not a tuning value.
 * arm-pr copies the row's session label onto the PR from this instant, and before it no merged PR carried labels, so a rule reading a PR's session label earlier never fires.
 */
export const ARM_LABELS_FROM = "2026-09-09T17:11:53Z";

/**
 * Every CLOSED row's label history, from two reads: the closed rows, and the repository's whole event log.
 * The log is read whole rather than through the timeline, because GitHub keeps each label event after its label is removed, so the log records who claimed a row.
 * stateReason is asked for in the listing, or reportableUnattributable can never see a NOT_PLANNED row.
 * gh failing throws at either read: an empty list here would report every closed row as unattributable at once, turning one broken query into hundreds of false findings.
 * @param deps the reads' options, optional
 * @param deps.run the runner the reads go through
 * @param deps.openIssues the open rows, with their labels, which the log is checked against
 */
export function fetchClosedRowEvents({ run = defaultRun, openIssues }: { run?: RowsRun; openIssues?: { number: number; labels: string[]; }[]; } = {}): ClosedRowEvents[] {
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

function refuseShortLog(openIssues: { number: number; labels: string[]; }[], byNumber: Map<number, LabelEvent[]>): void {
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
export function claimsWithNoEvent(openIssues: { number: number; labels: string[]; }[], byNumber: Map<number, LabelEvent[]>): number[] {
  const missing = [];
  for (const { number, labels } of openIssues) {
    if (hasUnseenClaim(labels, byNumber.get(number) ?? [])) missing.push(number);
  }
  return missing;
}

function hasUnseenClaim(labels: string[], events: LabelEvent[]): boolean {
  const live = labels.filter((label) => label.startsWith(SESSION_PREFIX));
  const seen = new Set(events.filter((e) => e.event === "labeled").map((e) => e.label));
  return live.some((label) => !seen.has(label));
}

/**
 * Parses `gh issue list --json number,title,closedAt,stateReason`. A response of exactly `limit` rows throws: it is
 * indistinguishable from a truncated one, and a closed row missing from this listing is silently not audited rather than reported.
 * stateReason is optional, and absent is not NOT_PLANNED: reading a missing field as not planned would silently empty the finding.
 * @param raw the listing's text, as gh printed it
 * @param limit the most rows the listing asked for
 */
export function parseClosedRows(raw: string, limit: number): { number: number; title: string; closedAt: string; stateReason?: string; }[] {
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
