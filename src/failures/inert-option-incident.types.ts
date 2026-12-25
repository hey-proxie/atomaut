import type { ConsumerDeclaration } from "../project/consumer-declaration.types.ts";

/** A merged pull request of `repo` with the acceptance text it added (`null`: it could not be read, which is unknown and never "no declaration"). `body` is read only for the switch row. */
export type MergedOptionPr = { repo: string, number: number, mergedAt?: string | null, acceptanceText: string | null, body?: string | null };

/** What the consumer's file holds at the key: `absent`, or `holds` with the value it wrote. */
export type FoundValue = { state: "absent" } | { state: "holds", value: unknown };

/** One declared option that a consumer did not set, past the time it had to set it. */
export type InertOptionIncident = {
  ref: string, pr: { repo: string, number: number }, consumer: string, path: string, key: string, wanted: string, found: FoundValue,
  openMinutes: number, switchRow: string | null,
};

/** A declared option that could not be judged, with the reason. */
export type InertOptionUnknown = { ref: string, reason: string };

/** Every incident and every unknown of one reading. */
export type InertOptionReading = { incidents: InertOptionIncident[], unknown: InertOptionUnknown[] };

/** The file's text, or `null` when it could not be READ (missing, unreadable, the call failed). Injected: the live one is a gh call, and a test's is a table. */
export type ConsumerFileReader = (repository: string, path: string) => string | null;

/** A consumer's file parsed as JSON, or the parse error, or `null` when the file could not be read. */
export type ConsumerJsonReader = (repository: string, path: string) => unknown | Error | null;

/** The inputs of one merged pull request's pass. */
export type NoteMergedPr = Readonly<{ pr: MergedOptionPr; already: Set<string>; now: number; fileJson: ConsumerJsonReader; result: InertOptionReading; }>;

/** The inputs of one declared option of a merged pull request. */
export type NoteWantedPr = Readonly<{ wanted: ConsumerDeclaration; where: string; pr: MergedOptionPr; already: Set<string>; mergedAt: number; now: number; fileJson: ConsumerJsonReader; result: InertOptionReading; }>;

/** The inputs of recording one incident. */
export type NoteIncidentPr = Readonly<{ ref: string; wanted: ConsumerDeclaration; pr: MergedOptionPr; mergedAt: number; now: number; json: unknown; result: InertOptionReading; }>;

/** The counts and first refs of an incident reading, as the daily pass prints them. */
export type InertOptionSummary = { count: number, unknown: number, first: string[], details: string[] };

/** The inputs of {@link inertOptionIncidents}: the merged pull requests, the consumer reader, the clock and the refs already recorded. */
export type InertOptionDependencies = {
  mergedPrs: MergedOptionPr[], readConsumerFile: ConsumerFileReader, now: number, recorded?: Iterable<string>,
};

/** The arguments the live read hands its acceptance reader: the repository, the file, the merge commit, and the file reader. */
export type AcceptanceRead = { repo: string, path: string, oid: unknown, readFile: unknown };

/** A merged pull request as the test code host fixture lists it. */
export type MergedFixturePull = { number: number; body?: string; mergedAt: string; mergeCommit?: { oid: string } | null; files?: { path: string }[] };
