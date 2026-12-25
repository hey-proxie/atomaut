import type { PullRecord, PullRecordCheck } from "../../plugins/contracts/code-host-pull-record.types.ts";
import type { Holds } from "../merge-holds/decide.types.ts";
import type { Entry, Queue } from "../queue/queue-entries-and-outcomes.ts";
import type { FakePull } from "../../plugins/fakes/code-host.ts";
import type { Body, PullRef, PullRouteDependencies } from "./index.types.ts";

/** What the route reads and writes beside {@link PullRouteDependencies}: the board's state directory and its queue, both absent on a board that serves none. */
export type PullDisarmDependencies = PullRouteDependencies & Readonly<{ stateDir?: string; queue?: () => Queue }>;

/** A request as the route reads it: its method, its path, and its JSON body. */
export type PullDisarmRequest = Readonly<{ method: string; path: string; body: Body }>;

/** What became of `why` for the run that owns the pull request: the heading it stands under, or why it was not recorded. */
export type RecordedWhy = Readonly<{ key: string; heading: string }> | Readonly<{ key: string; notRecorded: string }>;

/** What a disarm that took the hold answers: the pull request as it was before (`place` null when the host reports none), and what became of `why` (null when no run owns it). */
export type Disarmed = Readonly<{ url: string; head: string; queued: boolean; armed: boolean; place: number | null; checks: readonly PullRecordCheck[]; why: RecordedWhy | null }>;

/** What a disarm that had nothing to do answers: a hand hold is on it, whole. */
export type AlreadyDisarmed = Readonly<{ url: string; already: true }>;

/** Everything a disarm has read, on a board that can make one. */
export type Disarming = Readonly<{ dependencies: PullDisarmDependencies & Required<Pick<PullDisarmDependencies, "stateDir" | "queue">>; body: Body; pull: PullRef; record: PullRecord; held: Holds }>;

/** The record of holds, or why it cannot be read. */
export type HeldRead = Readonly<{ held: Holds }> | Readonly<{ error: string }>;

/** What a recorded `why` is written from: the pull request's record, and the request's body. */
export type RecordedWhyInput = Readonly<{ record: PullRecord; body: Body }>;

/** The decision text a `why` is recorded as, and who recorded it when given. */
export type DecisionText = Readonly<{ text: string; who?: string }>;

/** What a test's board is built from: the record of the pull request, its seed in the fake host, the run queue, and the holds on record. */
export type World = Readonly<{ record?: Partial<PullRecord> | null; pull?: Partial<FakePull>; entries?: readonly Entry[]; holds?: Holds }>;

/** A refusal a test asks for: the world it is in, the body sent, the status it answers with, and the sentence it says. */
export type Refusal = World & { name: string; body?: Record<string, unknown>; status: number; said: RegExp };

/** The `why` field of a disarm's answer, as a test reads it. */
export type WhyField = { why: unknown };
