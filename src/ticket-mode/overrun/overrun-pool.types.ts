import type { PullFeedback } from "../../plugins/contracts/code-host.ts";
import type { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import type { CheckHead } from "../board-view/view-types-and-filters.ts";
import type { poolFixture } from "../pool/pool-fixture.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";
import type { world } from "./overrun-pool-fixture.ts";

/** A board whose ticket finished on the pull request watched: what a test's world is made over. */
export type SeededBoard = {
  clock: { ms: number };
  host: ReturnType<typeof createFakeCodeHost>;
  fixture: ReturnType<typeof poolFixture>;
  change: (over: Partial<Entry>) => void;
  restarted: () => ReturnType<ReturnType<typeof poolFixture>["restart"]>;
  running: { pool: ReturnType<ReturnType<typeof poolFixture>["restart"]> };
};

/** The board the overrun's pool tests drive. */
export type World = ReturnType<typeof world>;

/** The known head, standing feedback and past durations a pool test starts from. */
export type OverrunSetup = { known?: CheckHead; standing?: Partial<PullFeedback>; past?: readonly number[] };

/** How the board that judges a check after a hold came to be: restarted since the hold went, or not. */
export type AfterHold = Readonly<{ isRestarted: boolean }>;
