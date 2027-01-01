import type { createFakeTracker } from "../../../plugins/fakes/tracker.ts";
import type { TrackerWriteDependencies } from "../../board-routes/tracker-write-route.types.ts";
import type { Entry } from "../../queue/queue-entries-and-outcomes.ts";
import type { HeldEntry } from "../held/held.types.ts";
import type { findingsBoard } from "./findings-board.test.support.ts";

/** A board of workers' findings, as the tests of HEY-674 make one. */
export type TestBoard = ReturnType<typeof findingsBoard>;

/** What runs while the first ticket of a board is being filed. */
export type During = (board: TestBoard, id: string) => Promise<void>;

/** What the filings routes answer the tests. */
export type ListedView = Readonly<{ groups: readonly Readonly<{ members: readonly Readonly<{ id: string; text?: string }>[] }>[] }>;

/** What a route answers when it refuses. */
export type RefusedBody = Readonly<{ error?: string }>;

/** A detail answer that leaves groups out. */
export type OmittingAnswer = Readonly<{ omitted: Readonly<{ groups: Readonly<{ keys: string[]; get: string }> }> }>;

/** What the routes and the pass of a test board are given. */
export type BoardState = Readonly<{ stateDir: string; tracker: ReturnType<typeof createFakeTracker>; entries: Entry[]; settings: Readonly<{ stateDir: string; filing: Readonly<{ afterHours: number; dailyCap: number }> }>; dependencies: TrackerWriteDependencies & Readonly<{ stateDir: string }> }>;

/** A filing to hold: its age, reason and escalation have defaults. */
export type Holding = Omit<HeldEntry, "since" | "why" | "escalation"> & Partial<HeldEntry>;

/** Holds a filing and answers its id. */
export type Hold = (entry: Holding) => string;
