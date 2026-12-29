import type { Ticket } from "../../../plugins/contracts/tracker-records.types.ts";
import type { createFakeCodeHost } from "../../../plugins/fakes/code-host.ts";
import type { Queue, RunChoice } from "../../queue/queue-entries-and-outcomes.ts";
import type { DependencySweepDependencies } from "../context.types.ts";
import type { TicketRequest } from "../request.types.ts";
import type { Clock, World } from "./board-fixture.ts";

/** The settings a test of the rig replaces, each one optional. */
export type Overrides = Partial<{ dependencyEpic: string | null; toolRepository: string | null; repositories: () => readonly string[]; writer: { model: string; effort: string } | null; clones: Record<string, string>; cloneKeyOf: (repository: string) => string | undefined; queueRefuses: boolean; sourceHas: boolean;
  /** The add puts the ticket on the queue and then throws, as a queue whose save fails does. */
  queueSaveFails: boolean;
  /** What the tracker answers for the epic the requests' team is read from: its ticket (the default, in team A11), none, or a failed read. */
  epic: Ticket | null | "throws";
  /** The release the board runs, or null for one it cannot read. */
  release: string | null;
  /** Hand the sweep no `release` at all, as the board does. */
  handsNoRelease: boolean;
  /** What a run cleared off the board had found, as the board reads it from the run's folder. */
  foundNothing: NonNullable<DependencySweepDependencies["foundNothing"]>;
  requests: readonly TicketRequest[] }>;

/** The arguments of the rig's `major`: each field defaults as the one fixed pull request does. */
export type MajorPull = { number?: number; title?: string; body?: string; headRefName?: string };

/** The fake code host the rig runs against. */
export type Host = ReturnType<typeof createFakeCodeHost>;

/** A queue add the sweep made: the keys of the tickets, the run's model and effort, and whether it plans. */
export type Queued = { keys: string[]; choice: RunChoice; plan: boolean };

/** The board's queue as the sweep reads and writes it. */
export type Store = { get: () => Queue; set: (next: Queue) => void };

/** Everything the rig holds for one sweep: the host, the world, the store, the state file, what was queued and said, and the clock. */
export type Dependencies = { host: Host; world: World; store: Store; statePath: string; queued: Queued[]; logs: string[]; clock: Clock };

/** Reads a ticket from the stub tracker, or null when it is not there. */
export type ReadTicket = (key: string) => Promise<Ticket | null>;

/** The options a queue add takes in the rig: whether the run plans. */
export type QueueAddOptions = { plan: boolean };

/** How a writer run ends in the rig: the index of the run, the keys it made, and the failure it ended with, if any. */
export type RunEndOptions = { index: number; keys: readonly string[]; failure?: string };

/** The options of a red pull request in the rig: its address, the failing checks' names, and the fields it replaces. */
export type RedPullOptions = { url: string; names?: readonly string[]; over?: object };

/** The options of a filed run in the rig: the keys it files and the failure it ends with, if any. */
export type FiledOptions = { keys: readonly string[]; failure?: string };
