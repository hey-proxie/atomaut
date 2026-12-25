import type { App, Call, Fetch } from "../../event-tunnel.types.ts";
import type { Stop } from "./start.types.ts";

/** What a look for failed deliveries is given: the App the webhook belongs to, the receiver's queue, the log, the clock, the timer and, for a test, the fetch. */
export type RedeliveryDependencies = Readonly<{
  /** The App the webhook belongs to, or null when the host declares none. */
  app: App | null;
  /** The receiver's queue, whose ledger of stored delivery ids is beside it. */
  queuePath: string;
  log: (line: string) => void;
  now: () => number;
  /** Runs `run` every `ms`, and returns what stops it. */
  schedule: (run: () => void, ms: number) => Stop;
  fetch?: Fetch;
}>;

/** The dependencies of a look, which asks GitHub as its App. */
export type RedeliveryLookDependencies = RedeliveryDependencies & { app: App };

/** What is remembered between looks: when each GUID was last asked for, and whether the last look failed or one is under way. */
export type Memory = Readonly<{ asked: Map<string, number>; state: Set<"failing" | "looking"> }>;

/** One look: asks for the deliveries that are missing, and settles when it has. */
export type Look = () => Promise<void>;

/** What a request for one delivery is made with: the call, the memory, and the dependencies whose log says it. */
export type AskForGiven = { call: Call; memory: Memory; dependencies: RedeliveryDependencies };

/** What the receiver has stored, what was asked for, and the clock's reading. */
export type KnownDeliveries = { stored: ReadonlySet<string>; asked: ReadonlyMap<string, number>; now: number };

/** One failed delivery as the fake GitHub lists it in the tests, with its age in minutes. */
export type DeliveryAttempt = { id: string; guid: string; event?: string; status_code?: number; minutesAgo?: number };
