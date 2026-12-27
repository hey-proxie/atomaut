import type { RowRef } from "../../ticket-mode/seat-prompt/delivered-text.types.ts";
import type { LiveAgent, RefusalOutcome } from "../index.types.ts";
import type { SpareFamily } from "../merge-queue-wait/spare-instances.types.ts";

/** An order the pilot is asked to spawn an engineer for: its session, its cause key, and its cause. */
export type PilotOrder = { session: string; causeKey: string; cause?: string; };

/** An order whose cause key may be absent, as it is when only its session and cause are known. */
export type SpawnOrderFacts = { session: string; causeKey?: string; cause?: string; };

/** The roster options a role is chosen from: the labels in offer order, and the roles held back. */
export type RosterOptions = { roster: string[]; drained?: readonly string[]; };

/** The roster as the drain leaves it: the labels in offer order, the agents running now, and the roles held back. */
export type RosterSeats = { roster: string[]; agents: LiveAgent[]; drained: readonly string[]; };

/** An engineer role chosen for a refused order. */
export type RoleChosen = { role: string; };

/** The role chosen for an order, or the refusal that says why none is. */
export type RoleChoice = RoleChosen | RefusalOutcome;

/** The order's spare seat: the label the spare family names for it, and the row or pull request that name comes from. */
export type SpareSeat = { order: PilotOrder; label: string; ref: RowRef | null; };

/** The row a spare is named for, the tracker's key, and the spare families it is named from. */
export type SpareLabelRow = { row: number | null; key?: string; families?: readonly SpareFamily[]; };
