import type { readFileSync } from "node:fs";
/** How a wake class is served: the standing seat or a one-shot run. */
export type SeatMode = "seat" | "run";
/** Something that says whether a cause has a registered class: the `Map` `loadClasses` returns, or a `Set` of names. */
export type KnownCauses = Readonly<{ has(cause: string): boolean }>;
/** The seats file, the registry and the diagnostic sink that seatModeOf reads. */
export type SeatModeDependencies = Readonly<{
  /** The seats file (see {@link seatsPath}). */
  path: string;
  /** The causes the registry holds: a cause outside it is `seat` whatever the file says. */
  known: KnownCauses;
  read?: typeof readFileSync;
  diagnostic?: (line: string) => void;
  /** What has been said already, so a line is said once per file and once per cause. Defaults to this process's. */
  warned?: Set<string>;
}>;
/** The parsed seats file, or the error that stopped the read. */
export type SeatsRead = { parsed: unknown } | { error: unknown };
/** An error that may carry a Node error code. */
export type ErrorWithCode = { code?: string };
/** A read that fails with the given error code. */
export type ReadFailure = { code: string };

/** A seats file rigged for a test, with the diagnostic lines and the reads it recorded. */
export type RiggedSeats = { deps: SeatModeDependencies; lines: string[]; reads: string[] };
