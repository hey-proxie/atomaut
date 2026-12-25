import type { RunPlace } from "../pool/pool-paths.types.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";
import type { OutcomeKind } from "../ticket-source/outcome.ts";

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
