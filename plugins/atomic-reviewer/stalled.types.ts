import type { ReviewerSettings, Seams } from "./port/port-context.types.ts";

/** A reviewer seat as a test sets it: the status herdr lists for it, or null for none. */
export type SeatStatus = { status: string | null };

/** The options of a port a test builds: the reviewer settings and the seams it is given. */
export type PortForOptions = Readonly<{ pane?: string; settings?: ReviewerSettings; seams?: Seams; screen?: Screen }>;

/** What a test changes as it reads: the status herdr lists for the seat and the pane it shows. */
export type Screen = Readonly<{ status: string; pane: string }>;

/** How a test asks for the fallback model: only when it is asked for. */
export type FallbackHow = { fallback: true };

/** A spawn order a test records, which may name a model. */
export type ModelOrder = { model?: string };
