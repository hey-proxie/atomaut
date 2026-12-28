import type { TicketSource } from "../../plugins/contracts/tracker.types.ts";
import type { createFakeTracker } from "../../plugins/fakes/tracker.ts";

/** Records on the tracker that the ticket `key` is blocked by the tickets `blockerKeys`. */
export type BlockerAdd = (key: string, blockerKeys: readonly string[]) => Promise<void>;

/** The blockers of one ticket to record: the recording of each, the ticket's key, and its blockers. */
export type BlockerRecording = { add: BlockerAdd; key: string; blockers: readonly string[] };

/** The blockers of one ticket to record by their keys: the recording, the ticket's key, and the keys of its blockers. */
export type KeysBlockerRecording = { add: BlockerAdd; key: string; keys: readonly string[] };

/** A test's change of the fake tracker that a planning case reads its tickets from. */
export type TrackerOverride = (tracker: ReturnType<typeof createFakeTracker>) => TicketSource;
