import type { Entry } from "../../queue/queue-entries-and-outcomes.ts";
import type { ViewEntry } from "../view-types-and-filters.ts";

/** A pull request of a finished run that has sat changes requested at its head for more than {@link STALE_BLOCK_MINUTES}, with nothing holding it back: its address and its head. */
export type StaleBlock = Readonly<{ url: string; head: string }>;

/** A stand-off as the board reads it. */
export type ViewStandoff = NonNullable<ViewEntry["standoff"]>;

/** The pull request states and the tracker state a stale-block test settles a run with. */
export type SettledState = Readonly<{ pullStates?: Readonly<Record<string, string>>; trackerState?: string }>;

/** The options of a blocked pool in a test: how the run ended, and whether it is paused. */
export type BlockedPoolOptions = { outcome?: Entry["outcome"]; paused?: boolean };

/** The pull request a standoff is looked at for: its address, its head and the time (ms). */
export type StandoffLook = { url: string; head: string; now: number };
