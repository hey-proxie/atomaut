import type { MergeFlow } from "../plugins/contracts/code-host.ts";
import type { FakePull } from "../plugins/fakes/code-host.ts";
import { clock, MINUTE, REPO, settled, type standoffRun } from "./pool-standoff-fixture.ts";
import type { Outcome } from "./queue/queue-entries-and-outcomes.ts";
import { respond } from "./queue/queue-transitions.ts";

export const HEAD_2 = "h2";
export const PAST_ARM_WAIT_MINUTES = 16;
export const ARMED = { repo: REPO, number: 2 };
export const APPROVED: Partial<FakePull> = { feedback: { reviewDecision: "approved", verdictAtHead: "approved", armed: false }, queue: { queued: false, removals: [] } };
export const JOB = `https://github.com/${REPO}/actions/runs/7/job/8`;

const FLOW: MergeFlow = { autoMerge: true, armWorkflow: true, defaultBranch: "main", private: false, mergeBot: false };

type Standing = Awaited<ReturnType<typeof standoffRun>>;
type SecondPullRun = ReturnType<typeof withSecondPull<Standing>>;
type HostMethod = "readReplies" | "readReviewState" | "rerunFailedChecks";

/** A stand-off `run` for the tests of what a watch pass records when its run is handed a round (HEY-194, HEY-252): its NBF-1 now holds a second pull request that reads `second`, with a `watch` of its feedback. The queue is paused, so a round stays queued. */
export function withSecondPull<Run extends Standing>(run: Run, second: Partial<FakePull>) {
  const { url } = run.host.seedPull(REPO, 2, { head: HEAD_2, settled: true, trust: "inside", ...second });
  run.host.seedMergeFlow(REPO, FLOW);
  const outcome = { kind: "ready-pr", prs: [{ repo: "nbl-ui-netbox", url: run.url }, { repo: "nbl-ui-netbox", url }] } as Outcome;
  run.fixture.store.set({ ...run.fixture.store.get(), paused: true, entries: [{ ...run.entry(), outcome }] });
  const watch = async () => {
    await run.pool.watchFeedback();
    await settled();
  };
  return { ...run, second: url, watch };
}

/** Runs `then` once, after the first call of `method` of `host` has answered. Answers whether that has happened. */
function afterFirstCall(host: Record<string, (...args: unknown[]) => Promise<unknown>>, method: HostMethod, then: () => void): () => boolean {
  const call = host[method].bind(host);
  let done = false;
  host[method] = async (...args: unknown[]): Promise<unknown> => {
    const answer = await call(...args);
    if (!done) then();
    done = true;
    return answer;
  };
  return () => done;
}

/** The first call of `method` of the fake host of `run` hands the run a round, as a person pressing Respond does, once the call has answered. Answers whether that call has happened. */
export function handRoundAfter(run: SecondPullRun, method: HostMethod): () => boolean {
  const host = run.host as unknown as Record<string, (...args: unknown[]) => Promise<unknown>>;
  return afterFirstCall(host, method, () => run.fixture.store.set(respond(run.fixture.store.get(), "NBF-1", clock.ms)));
}

/** A check of the second pull request of `run` fails, with a log to read, so the pass reruns it. */
export function failSecond(run: SecondPullRun): void {
  run.host.checksAndClaims.logs.set(JOB, "error: the suite failed");
  const pull = run.host.pullAt(run.second)!;
  pull.feedback = { failing: ["test"], failures: [{ name: "test", detailsUrl: JOB }] };
}

/** Ends the round of `run`, and watches `minutes` later, twice, as the board does. */
export async function endRoundAndWatch(run: SecondPullRun, minutes: number): Promise<void> {
  run.endRound();
  await run.watch();
  clock.ms += minutes * MINUTE;
  await run.watch();
}
