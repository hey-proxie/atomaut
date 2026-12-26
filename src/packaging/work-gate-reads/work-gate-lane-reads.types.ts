/** One call the gate made, as the fake records it: its argv and the repository it was made against. */
export type Call = { args: string[]; repo: string | undefined };

/** What a fake call answers: its stdout, or a failure with its stderr, status and code. */
export type Answer = { stdout: string } | { failed: true; stdout: string; stderr: string; status: number | null; code?: string };

/** The options a fake batch answers from: the chairman rows, the words refused, and the open rows. */
export type FakeBatchOptions = { chairmanRows?: unknown[]; refuse?: string[]; open?: unknown[] };

/** The options of the fake code host world: whether the claimed row 42 is added. */
export type LanesWorldOptions = { claimed?: boolean };

/** A row a lane reads, by its number. */
export type NumberedRow = { number: number };

/** A row a lane reads, by its number, with whether its chairman read was refused. */
export type ChairmanRow = { number: number; chairmanReadRefused?: boolean };

/** A label of a row, by its name. */
export type NamedLabel = { name: string };

/** The request of a read of the rows that carry one label. */
export type LabelRequest = { label: string; state: string };

/** The request of a read of the labels that carry one prefix. */
export type PrefixRequest = { prefix: string };

/** The request of a read of the closed rows of one kind. */
export type KindRequest = { kind: string };

import type { readTrackerLanes } from "../../work-gate/tick.ts";

/** What the full-page reads made: the batches, the calls made one at a time, and the lanes. */
export type FullPageRead = { batches: Call[][]; seen: Call[]; together: ReturnType<typeof readTrackerLanes> };

/** One named check on the full-page reads. */
export type FullPageCheck = { name: string; check: (read: FullPageRead) => void };
