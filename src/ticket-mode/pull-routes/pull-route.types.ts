import type { ClosedWork } from "../../plugins/contracts/code-host/pull-reads.types.ts";
import type { TicketSource } from "../../plugins/contracts/tracker.types.ts";
import type { FakePull } from "../../plugins/fakes/code-host.ts";
import type { Body, PullRef } from "./index.types.ts";

/** The request the pull request routes are given: its path, its body, and its query string. */
export type PullRouteRequest = { path: string; body: Body; query: URLSearchParams };

/** What a pull request's close comment is written from: the ticket's key, the decision line, the heading of the carry-over, the work, and the successor pull request when there is one. */
export type CloseSaid = Readonly<{ key: string; decision: string; heading: string; work: ClosedWork; successor: PullRef | null }>;

/** The `waitsForRunner` field of a record's answer. */
export type WaitsForRunnerField = Readonly<{ waitsForRunner?: string }>;

/** What holds an open pull request for its paperwork at the record's head (HEY-393): the misses, since when, and whether the description was edited since they were read. */
export type RecordHold = Readonly<{ misses: readonly string[]; since: number; edited: boolean }>;

/** The `paperworkHold` field of a record's answer. */
export type PaperworkHoldField = Readonly<{ paperworkHold?: RecordHold }>;

/** The close a test asks for: its body, answered with its status and its answer. */
export type CloseCall = (body: Record<string, unknown>) => Promise<[number, unknown]>;

/** The url of a record as a test reads it. */
export type UrlField = { url: string };

/** The record with the pull requests that overlap it, as a test reads it. */
export type OverlappingField = { overlapping: UrlField[] };

/** What a test's board is built from: the ticket's description, the tracker operations to replace, and the fields laid over pull request 7. */
export type BoardOptions = Readonly<{ description?: string; source?: Partial<TicketSource>; pull?: Partial<FakePull> }>;

/** The removal from the merge queue that a recorded pull request file holds, with the commits it was taken from. */
export type RecordedRemovalFile = { headCommit: { oid: string }; removal: { beforeCommit: { oid: string; parents: { nodes: { oid: string }[] } } } };

/** The answer of the record route with `queue=1` for a head the queue run built, as the test reads it. */
export type QueueRecordAnswer = { head: string; queueRun: { builtHead: string } };

/** The `uncheckedSince` a pull request record holds, or null when none is recorded. */
export type UncheckedSinceRecord = { uncheckedSince: string | null };
