import type { TrackerClaims } from "../../work-gate/claim-stall-tick/tracker-scopes.types.ts";
import type { StallMemory } from "../../claim-stall/stall-memory.test.support.ts";
import type { Scope } from "../../work-gate/vocabulary.ts";
import type { readOtherScopes } from "../../work-gate-program.ts";

/** An order this pass makes about a claimed row, as the tests read it. */
export type StallOrder = { session: string; cause: string; subject: string; causeKey: string; prompt: string; release?: { why: string; row: number; tracker?: string } };

/** The fixture the claim-stall tick reads: the home tracker, the second trackers, the workers and the state. */
export type StallWorld = { home?: { rows: object[]; comments: object[] }; trackers?: TrackerClaims[]; workers?: Record<string, string>; stateDir?: string; ledger?: string;
  io?: object; labelEventsOf?: (row: number, repository: string) => null; agentSessions?: Map<string, string> };

/** The first nudge of a fixture, the minutes at which it was nudged, and the nudge memory left behind. */
export type NudgeReading = { at: number[]; first: StallOrder | undefined; memory: Record<string, any> };

/** The inputs of one claim-stall tick. */
export type StallTickOptions = { minutes: number; world: StallWorld; memory: StallMemory; log?: string[] };

/** A second tracker that could not be read, with the nudge memory it was seeded with. */
export type UnreadTrackerCase = { what: string; tracker: TrackerClaims; seeded: Record<string, { session: string; idleSince: number }>; workers: Record<string, string> };

/** A scope of the gate with its tracker and the rows it read, as `readOtherScopes` gives it. */
export type OtherScopeLane = { scope: Scope; read: ReturnType<typeof readOtherScopes>[number]["read"] };

/** The arguments of one by-label read of the code host, as the fake answers it. */
export type ByLabelRead = { label: string; state: string };

/** The run the by-label read is given, which records the repository it was aimed at. */
export type TrackerRun = (arguments_: string[], repository?: string) => string;

/** The tracker input of the claim-stall pass, which may name the second trackers. */
export type TrackerInput = { trackers?: TrackerClaims[] };
