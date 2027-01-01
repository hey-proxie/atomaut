import type { QueueRemoval } from "../../plugins/contracts/code-host.ts";
import type { PullState } from "../../plugins/contracts/tracker-records.types.ts";
import type { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";

/** The fake code host a fixture instance's board reads. */
export type FixtureCodeHost = ReturnType<typeof createFakeCodeHost>;

/** What a fault does to a pull request's check: cancelled once, so the board's rerun goes green, or cancelled on every run, so no rerun helps. */
export type Cancelling = "once" | "always";

/** The tracker a fixture instance's board reads, as far as it links each pull request to its ticket: the contract's fake, or another tracker's world (`FixtureTracker` of `fixture-instance.ts`). */
export type PullLinks = Readonly<{ linkPull: (key: string, url: string, state: PullState) => void }>;

/** A pull request of a run, as the fixture opened it: its ticket, its address, and the fault on its check, if any. */
export type Pull = { key: string; url: string; cancelling?: Cancelling; attempt?: number };

/** What `pullWorld` keeps: the code host and the tracker, the pull requests it opened, and the counts of the reruns and re-arms the board has been answered for. */
export type FixtureWorld = Readonly<{ host: FixtureCodeHost; tracker: PullLinks; pulls: Map<string, Pull>; seen: { reruns: number; rearms: number } }>;

/** The pull request an ejection names, why the merge queue removed it, and when. */
export type EjectInput = Readonly<{ url: string; removal: Pick<QueueRemoval, "reason" | "actor">; now: number }>;
