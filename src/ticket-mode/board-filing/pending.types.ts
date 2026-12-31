import type { HoldReason } from "./agent-filing/agent-hold.types.ts";
import type { Asked } from "./agent-filing/writer-requests.types.ts";
import type { Drainable, Severity } from "./drain-order.types.ts";
import type { Place } from "./held/place.types.ts";

/** What a ticket is filed with, beyond what every filing shares: its title and description, who it is filed as and the Decisions entry's text. */
/** The text a pending filing is made with: its title and description, who it is for, and the decision it records. */
export type Filing = Readonly<{ title: string; description: string; who: string; decision: string }>;

/** What every unsettled filing says of itself. `runKey` is null for the board's own detector item. */
/** What every pending filing has: its id and title, and the fields the drain order reads. */
export type Base = Drainable & Readonly<{ id: string; title: string }>;

/** A detector item that is due, with the target a covering ticket names. */
export type PendingDetector = Base & Readonly<{ kind: "detector"; runKey: null; target: string; filing: Filing }>;

/** A worker's finding. */
export type PendingFinding = Base & Readonly<{ kind: "finding"; runKey: string; filing: Filing; exempt: boolean }>;

/** A run's request to the ticket writer. */
export type PendingRequest = Base & Readonly<{ kind: "request"; runKey: string; asked: Asked }>;

/** A filing that waits to be drained: a detector's, a finding's or a request's. */
export type Pending = PendingDetector | PendingFinding | PendingRequest;

/** Filings that say the same thing, filed as one ticket: `first` is the one that is filed, and `others` are recorded under its ticket. Only findings are ever grouped. */
export type PendingGroup = Drainable & Readonly<{ first: Pending; others: readonly PendingFinding[] }>;

/** A group that a guard rail holds, and why. */
export type HeldPending = Readonly<{ group: PendingGroup; why: HoldReason }>;

/** The place a finding names, when it names one (HEY-628). */
export type PlaceField = Readonly<{ place?: Place }>;

/** The severity of a filing, when a person has marked it. */
export type SeverityField = Readonly<{ severity?: Severity }>;
