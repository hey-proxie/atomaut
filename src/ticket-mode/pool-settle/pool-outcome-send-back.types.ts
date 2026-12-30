import type { TicketSource } from "../../plugins/contracts/tracker.types.ts";
import type { poolFixture } from "../pool/pool-fixture.ts";
import type { RunPlace } from "../pool/pool-paths.types.ts";
import type { PoolDependencies } from "../pool/pool-seams.types.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";
import type { OutcomeKind } from "../ticket-source/outcome/contract-fields.ts";

/** What the board refused: its words, as the run's end would give them, and whether it is a proposed `edit` it does not take. */
export type RefusedOutcome = Readonly<{ refusal: string; edit?: boolean }>;

/** A refused outcome and `park`, which ends the run as the board always has, given the run as the queue holds it then. */
export type ParkedUnlessSentBack = RefusedOutcome & Readonly<{ park: (current: Entry) => void }>;

/** One send-back under way: the run, where it lives, the kinds it can end on, and what was refused. */
export type SendBack = Readonly<{ entry: Entry; place: RunPlace; kinds: readonly OutcomeKind[]; refused: ParkedUnlessSentBack }>;

/** The work a run holds its place for, which settles when it is done. */
export type HeldWork = () => Promise<void>;

/** One site's case: the outcome the worker writes twice, the reason the board parks it with today, and the kinds the run is told it can end on. */
export type Case = Readonly<{ outcome: Record<string, unknown>; reason: RegExp; kinds: readonly OutcomeKind[] }>;

/** What a live run is started as: a planning run, the machine's settings, its tracker, the board's other fakes, and what the run is made after it starts (a review round, a step, sub-issues). */
export type RunShape = Readonly<{ planning?: boolean; tickets?: Record<string, unknown>; source?: TicketSource; over?: (made: ReturnType<typeof poolFixture>) => Partial<PoolDependencies>; as?: (entry: Entry) => Entry; holds?: boolean }>;
