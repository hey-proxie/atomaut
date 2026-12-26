import type { HerdrPlace } from "./herdr-place.types.ts";
import type { MoveDependencies } from "./herdr-move.types.ts";
import type { RunResult } from "../service.ts";

/** A Mac that answers the herdr move from memory: its HOME, where the server runs, and the answers and start it gives. */
export type MacStandIn = Readonly<{
  /** A directory the caller owns: the stand-in's HOME, which holds the unit's log folder. */
  home: string;
  /** Where the server runs when the move starts. */
  from: HerdrPlace;
  /** Where it runs once launchd has bootstrapped the unit: `IN_UNIT`, or `none` for a unit whose server never comes up. */
  afterStart?: HerdrPlace;
  /** Answers that replace the stand-in's own, by the command's first words (`launchctl bootstrap`). */
  answers?: Record<string, RunResult>;
  /** Starts the unit in place of `startService`: a promise that never settles shows the move's time-out. */
  start?: MoveDependencies["start"];
}>;

/** One program call the stand-in answers: the program and its arguments. */
export type ProgramCall = Readonly<{ file: string; args: readonly string[] }>;
