import type { CodeHost } from "../../../plugins/contracts/code-host.ts";
import type { TicketSource } from "../../../plugins/contracts/tracker.types.ts";
import type { PullState } from "../../../plugins/contracts/tracker-records.types.ts";
import type { createFakeCodeHost } from "../../../plugins/fakes/code-host.ts";
import type { Queue } from "../../queue/queue-entries-and-outcomes.ts";
import type { ReviewerPort } from "../../reviewer-port/reviewer-port.ts";
import type { parseTicketSettings } from "../../settings/settings-parse.ts";
import type { PoolDependencies } from "../pool-seams.types.ts";
import type { PreflightExec } from "../preflight.types.ts";

/**
 * GitHub as the pool's tests see it (A11-160): the pull requests `pulls` describes, by number, in GitHub's own shapes, held by the code host (the fake) for every read of one, and a
 * and the logs and reruns of its failing checks, which `withCi` seeds. `pulls` is read as each read is made, so a test moves a pull
 * request by changing it; a number it has no answer for is one the code host cannot read, as `gh` refusing it was. The fake holds what the plugin would have made of the answer: the
 * feedback is worked out here from the description, as the plugin works it out from GitHub's (that is `plugins/github`'s own tests, not this file's).
 */
export type World = { codeHost: CodeHost; host: ReturnType<typeof createFakeCodeHost> };

export type SetupGiven = { max?: number; keys?: string[]; tickets?: Record<string, unknown>; source?: TicketSource; parents?: Record<string, string>; planFirst?: string[]; batch?: boolean; pluginRecord?: string; gh?: World; codeHost?: ReturnType<typeof createFakeCodeHost>; reviewerPort?: ReviewerPort; preflight?: PreflightExec; now?: () => number; clones?: Record<string, string>; wait?: (ms: number) => Promise<void>; queueWritten?: PoolDependencies["queueWritten"]; trustDirs?: PoolDependencies["trustDirs"]; git?: PoolDependencies["git"] }

/** A comment the board posts on a ticket: the ticket key it is posted to, and its body. */
export type PostedComment = { key: string; body: string };

/** The options a pool test queues its first runs with: each ticket's parent, the keys planned first, and whether they form one batch. */
export type InitialQueueGiven = { parents: Record<string, string>; planFirst: string[]; batch: boolean };

/** A pre-trust of a run's folders: the folders, and how many herdr calls had been made before it. */
export type TrustRecord = { dirs: string[]; at: number };

/** The options the extra dependencies of a pool test are made from, each one named as `setup` names it. */
export type ExtrasGiven = { root: string; settings: ReturnType<typeof parseTicketSettings>; pluginRecord?: string; gh?: World; codeHost?: ReturnType<typeof createFakeCodeHost>; reviewerPort?: ReviewerPort; preflight?: PreflightExec; wait?: (ms: number) => Promise<void>; queueWritten?: PoolDependencies["queueWritten"]; git?: PoolDependencies["git"] };

export type CompletingOptions = {
  state?: string; pull?: PullState; refuse?: number; keywords?: TicketSource["keywords"]; note?: string; without?: "complete";
  pulls?: Record<string, PullState>; description?: string;
  comments?: PostedComment[];
  refuseComments?: number;
};

/** The tracker a completing run is read through: the state, pull request and notes it answers with, and the calls it records. */
export type CompletingTrackerGiven = { state: string; pull: PullState; pulls?: Record<string, PullState>; keywords?: TicketSource["keywords"]; note: string | null; refuse: number; comments?: PostedComment[]; refuseComments: number; without?: "complete"; reads: string[][]; calls: [string, string][] };

/** A ticket block a test gives the tracker: its status, and the state of each pull request it names. */
export type BlockerGiven = { status: string; pulls?: Record<string, "open" | "merged" | "closed"> };

/** A fake herdr's record of the calls made to it. */
export type CallLog = { calls: string[][] };

/** A queue held in memory: read whole, and replaced whole. */
export type QueueStore = { get: () => Queue; set: (queue: Queue) => void };

/** A step a test runs, which resolves with `T` (nothing by default). */
export type AsyncAct<T = void> = () => Promise<T>;

/** What a step came to, and the lines it wrote to the board's log. */
export type Captured<T> = { value: T; written: string[] };
