// @ts-check
/**
 * It never re-parses the acceptance text or reads prose: it reads the grammar through the consumer-declaration parser. It is pure: the consumer's
 * file is read only through the injected reader. A file or key that could not be read is UNKNOWN: never an incident, never a pass.
 */
import { parseConsumerDeclarations, valueAtKey, doesValueMatch } from "../project/consumer-declaration.ts";
import type { ConsumerDeclaration } from "../project/consumer-declaration.types.ts";
import type { FailureEvent } from "./failure-ledger.ts";

const MINUTE_MS = 60_000;

/** The ledger kind: an EXISTING class of a11ign's `.agent-org/failure-classes.json`, so this names no class of its own. */
export const CLOSED_ON_MERGE_NOT_OUTCOME = "closed-on-merge-not-outcome";

/** How long a consumer has to set a declared option after the merge before it is an incident: the chairman's figure, not a derived one. */
export const INERT_OPTION_MINUTES = 120;
export const INERT_OPTION_MS = INERT_OPTION_MINUTES * MINUTE_MS;

/** A merged pull request of `repo` with the acceptance text it added (`null`: it could not be read, which is unknown and never "no declaration"). `body` is read only for the switch row. */
export type MergedOptionPr = { repo: string, number: number, mergedAt?: string | null, acceptanceText: string | null, body?: string | null };

/** What the consumer's file holds at the key: `absent`, or `holds` with the value it wrote. */
export type FoundValue = { state: "absent" } | { state: "holds", value: unknown };

export type InertOptionIncident = {
  ref: string, pr: { repo: string, number: number }, consumer: string, path: string, key: string, wanted: string, found: FoundValue,
  openMinutes: number, switchRow: string | null,
};
export type InertOptionUnknown = { ref: string, reason: string };
export type InertOptionReading = { incidents: InertOptionIncident[], unknown: InertOptionUnknown[] };

/** The file's text, or `null` when it could not be READ (missing, unreadable, the call failed). Injected: the live one is a gh call, and a test's is a table. */
export type ConsumerFileReader = (repo: string, path: string) => string | null;

const NAMED_ROW = /(?:[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)?#\d+/;

/**
 * Every declared option of every merged pull request, read once per distinct consumer file.
 * INCIDENT: past `INERT_OPTION_MINUTES` of `mergedAt` (exactly at it is not), the key absent or holding another value, and the ref not in `recorded`. The ref is
 * `<repo>#<pr>:<key>`, so a second pull request on the same key is a second incident and one pull request's key is one.
 * UNKNOWN: the acceptance text, the consumer's file or its JSON could not be read, or `mergedAt` does not parse. Neither an incident nor a pass.
 * A key already satisfied is reported as nothing at all.
 * @param given the merged pull requests, the consumer reader, the clock and the refs already recorded
 * @param given.mergedPrs the merged pull requests, each with the acceptance text it added
 * @param given.readConsumerFile reads a consumer's file text, or null when it cannot
 * @param given.now the current time in milliseconds
 * @param given.recorded the refs already logged, which are not reported again
 */
export function inertOptionIncidents({ mergedPrs, readConsumerFile, now, recorded = [] }: {
  mergedPrs: MergedOptionPr[], readConsumerFile: ConsumerFileReader, now: number, recorded?: Iterable<string>,
}): InertOptionReading {
  const already = new Set(recorded);
  const fileJson = consumerJsonReader(readConsumerFile);
  const result: InertOptionReading = { incidents: [], unknown: [] };
  for (const pr of mergedPrs) noteMergedPr({ pr, already, now, fileJson, result });
  return result;
}

function consumerJsonReader(readConsumerFile: ConsumerFileReader): (repo: string, path: string) => unknown | Error | null {
  const files = new Map<string, unknown | Error | null>();
  return (repo, path) => {
    const id = `${repo}:${path}`;
    if (!files.has(id)) files.set(id, readConsumerJson(readConsumerFile, repo, path));
    return files.get(id) as unknown | Error | null;
  };
}

function readConsumerJson(readConsumerFile: ConsumerFileReader, repo: string, path: string): unknown | Error | null {
  const text = readConsumerFile(repo, path);
  return text === null ? null : parseJson(text);
}

type NoteMergedPr = Readonly<{ pr: MergedOptionPr; already: Set<string>; now: number; fileJson: (repo: string, path: string) => unknown | Error | null; result: InertOptionReading; }>;

function noteMergedPr({ pr, already, now, fileJson, result }: NoteMergedPr): void {
  const where = `${pr.repo}#${pr.number}`;
  if (pr.acceptanceText === null) {
    result.unknown.push({ ref: where, reason: "the acceptance file this pull request added could not be read" });
    return;
  }
  const { declarations } = parseConsumerDeclarations(pr.acceptanceText);
  if (declarations.length === 0) return;
  const mergedAt = Date.parse(pr.mergedAt ?? "");
  for (const wanted of declarations) noteWanted({ wanted, where, pr, already, mergedAt, now, fileJson, result });
}

function parseJson(text: string): unknown | Error {
  try { return JSON.parse(text); } catch (err) { return err instanceof Error ? err : new Error(String(err)); }
}

type NoteWantedPr = Readonly<{ wanted: ConsumerDeclaration; where: string; pr: MergedOptionPr; already: Set<string>; mergedAt: number; now: number; fileJson: (repo: string, path: string) => unknown | Error | null; result: InertOptionReading; }>;

function noteWanted({ wanted, where, pr, already, mergedAt, now, fileJson, result }: NoteWantedPr): void {
  const ref = `${where}:${wanted.key}`;
  if (already.has(ref)) return;
  if (!Number.isFinite(mergedAt)) { result.unknown.push({ ref, reason: "the merge time is absent or does not parse" }); return; }
  if (now - mergedAt <= INERT_OPTION_MS) return;
  const json = fileJson(wanted.repo, wanted.path);
  if (json === null) { result.unknown.push({ ref, reason: `${wanted.repo}:${wanted.path} could not be read` }); return; }
  if (json instanceof Error) { result.unknown.push({ ref, reason: `${wanted.repo}:${wanted.path} is not JSON` }); return; }
  noteIncident({ ref, wanted, pr, mergedAt, now, json, result });
}

type NoteIncidentPr = Readonly<{ ref: string; wanted: ConsumerDeclaration; pr: MergedOptionPr; mergedAt: number; now: number; json: unknown; result: InertOptionReading; }>;

function noteIncident({ ref, wanted, pr, mergedAt, now, json, result }: NoteIncidentPr): void {
  const got = valueAtKey(json, wanted.key);
  if (got.found && doesValueMatch(got.value, wanted.value)) return;
  result.incidents.push({
    ref, pr: { repo: pr.repo, number: pr.number }, consumer: wanted.repo, path: wanted.path, key: wanted.key, wanted: wanted.value,
    found: got.found ? { state: "holds", value: got.value } : { state: "absent" },
    openMinutes: Math.floor((now - mergedAt) / MINUTE_MS), switchRow: switchRowOf(pr.body),
  });
}

/**
 * The row the pull request's `Closes: none -- <reason>` names as the consumer's switch row, or `null`. A row in prose elsewhere in the body is not read.
 * @param body the pull request's body, or null when it has none
 */
function switchRowOf(body: string | null | undefined): string | null {
  const line = (body ?? "").split(/\r?\n/).find((text) => /^\s*Closes:\s*none\b/i.test(text));
  return line === undefined ? null : NAMED_ROW.exec(line)?.[0] ?? null;
}

/**
 * The ledger events: one per incident. `recordFailures` skips a (kind, ref) already logged, so the ref is what makes one episode one line.
 * @param incidents the incidents to log
 */
export function inertOptionEvents(incidents: InertOptionIncident[]): FailureEvent[] {
  return incidents.map(({ ref }) => ({ classKey: CLOSED_ON_MERGE_NOT_OUTCOME, ref }));
}

const FIRST_REFS = 3;

/**
 * What the daily pass prints: counts and the first refs. `null` is a population nobody could read (`unknown`, never 0).
 * @param reading the reading to summarise, or null when none was taken
 */
export function inertOptionSummary(reading: InertOptionReading | null | undefined): { count: number, unknown: number, first: string[], details: string[] } | null {
  if (reading === null || reading === undefined) return null;
  const foundText = (found: FoundValue) => (found.state === "absent" ? "absent" : `holds ${JSON.stringify(found.value)}`);
  const details = reading.incidents.slice(0, FIRST_REFS).map((incident) => {
    const fix = incident.switchRow === null ? "file the consumer's switch row" : `the consumer's switch row is ${incident.switchRow}`;
    return `${incident.ref}: ${incident.consumer}:${incident.path} \`${incident.key}\` must be \`${incident.wanted}\`, ${foundText(incident.found)}, ${incident.openMinutes} minutes after the merge; ${fix}`;
  });
  return { count: reading.incidents.length, unknown: reading.unknown.length, first: reading.incidents.slice(0, FIRST_REFS).map(({ ref }) => ref), details };
}
