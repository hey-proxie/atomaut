// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the pool over the fake code host
/** What the tests of the pass over the pull requests no ticket holds (HEY-31) share: a host with one such pull request, and what the board logged of a sweep. */
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { createFakeCodeHost, fakePullUrl, type FakePull } from "../../plugins/fakes/code-host.ts";
import { poolFixture } from "../pool/pool-fixture.ts";
import { ticketOf } from "../pull-reading/kept-pulls-fixture.ts";
import { emptyQueue } from "../queue-store/queue.ts";
import { enqueue, type Queue } from "../queue/queue-entries-and-outcomes.ts";
import { loadReviewerGate } from "../reviewer-port/reviewer-port.ts";
import { logged } from "../stacked-pulls/stack-sweep-fixture.ts";

export const NOW = 1_000_000;
export const KEY = "A11-1";
/** The repository of the pull request no ticket holds: a11ign/auth-capture-check#1 sat CONFLICTING for a month with no line in the board's log. */
export const LONE_REPOSITORY = "a11ign/auth-capture-check";
export const LONE = fakePullUrl(LONE_REPOSITORY, 1);
export const BEHIND_LINE = "a11ign/auth-capture-check #1 is behind main: merging main in";
export const CONFLICT_LINE = "a11ign/auth-capture-check #1 conflicts with main: no ticket holds it, so no round is started";

/** A queued ticket that holds no pull request. */
export const queuedWithNoPull = (): Queue => enqueue(emptyQueue(3), [ticketOf(KEY)], { choice: { model: "sonnet", effort: "high" }, now: 0 });

/** What a test says of its world: what the feedback on the lone pull request reads (`pull`), the rest of it (`seed`), and the queue, which holds no ticket unless one is given. */
type LoneOptions = Readonly<{ pull?: FakePull["feedback"]; seed?: Partial<FakePull>; queue?: Queue }>;

/**
 * The pool over a host with the lone pull request, as `pull`, `seed` and `queue` say. The reviewer's gate is loaded, which names the repositories. `sweep` resolves to the lines the board logged of one pass, and `over` swaps the code host
 * the pool reads.
 */
export async function loneWorld({ pull = { behind: true }, seed = {}, queue = emptyQueue(3) }: LoneOptions = {}) {
  await loadReviewerGate();
  const host = createFakeCodeHost("worker-bot");
  host.seedPull(LONE_REPOSITORY, 1, { feedback: pull, ...seed });
  const clock = { at: NOW };
  const fixture = poolFixture({ keys: [KEY], now: () => clock.at, clones: { "auth-capture-check": "/repos/auth-capture-check" } });
  fixture.store.set(queue);
  const asked = () => host.branchUpdates.asked.length;
  return { host, fixture, clock, asked, ...sweeperOf(fixture, host) };
}

/** The sweeps of a pool over `fixture` that reads `first`, until `over` gives it another code host. Its host file is there: the CI sweep says in the log, which these tests read, when it cannot read one (HEY-122). */
function sweeperOf(fixture: ReturnType<typeof poolFixture>, first: ReturnType<typeof createFakeCodeHost>) {
  const hostFile = join(fixture.root, "host.json");
  writeFileSync(hostFile, "{}");
  const poolOver = (codeHost: typeof first) => fixture.restart({ codeHost, hostFile });
  let pool = poolOver(first);
  const sweep = async (): Promise<string[]> => linesOf(await logged(async () => {
    await pool.watchFeedback();
    await pool.keptWatchDone();
    await pool.startReadsSettled();
  }));
  return { sweep, over: (codeHost: typeof first) => { pool = poolOver(codeHost); } };
}

/** The lines of `written`, what the board wrote to its log, without the log's prefix. */
export const linesOf = (written: readonly string[]): string[] => written.join("").split("\n").filter((line) => line !== "").map((line) => line.replace("ticket:serve: ", ""));
