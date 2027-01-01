import type { RunSeen, TranscriptRead } from "./allowance.types.ts";

/** What a transcript was read to end in. */
export type SaidRead = NonNullable<TranscriptRead["said"]>;

/** A held run that is told to carry on: its agent's place in herdr, and where its wait stands. */
export type ToldRun = Pick<RunSeen, "place"> & Readonly<{ held: ProviderWait }>;

/** Where a run's wait for the model provider stands: when it was last told to carry on or first held, and how often it was told. */
export type ProviderWait = Readonly<{ at: number; tries: number }>;

/** What says whether a run's wait is the present agent's: the wait on record, and when the run started. */
export type WaitingRun = Readonly<{ providerWait?: ProviderWait; startedAt?: number }>;
