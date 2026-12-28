/** The scenario of HEY-256's tests: a red check after a round that ended with no push, and one "not mine" reply on the pull request. A module of its own, so that a test can run it in another process too. */
import { present } from "../../lib/present.ts";
import type { PullFeedback } from "../../plugins/contracts/code-host.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";
import { answerChecks } from "./pool-checks.ts";

export const BOARD = "x-scheduler[bot]";
const URL_1 = "https://github.com/a11ign/agent-org/pull/1946";
const HEAD = "fc707690".padEnd(40, "0");
const SUITE_JOB = "https://github.com/a11ign/agent-org/actions/runs/40382975143/job/2";
const NOW = Date.parse("2026-12-22T12:00:00Z");
const MINUTE = 60_000;
const NOT_MINE = "No change: this failure is unrelated to my change, it is the runner's.";

const red: PullFeedback = {
  state: "open", feedbackAt: null, authors: [], failing: ["suite (2)"], failures: [{ name: "suite (2)", detailsUrl: SUITE_JOB }], failedAt: null, conflicting: false,
  mergeable: true, head: HEAD, approvedAtHead: false, base: "main", files: [], filesComplete: true, pendingRequired: [],
};

/** The answer of a board whose own login is {@link BOARD} after a reply by `author`: the reruns the host was asked for, and the record of the head. */
export async function answerAfterReplyBy(author: string) {
  const host = createFakeCodeHost();
  host.checksAndClaims.logs.set(SUITE_JOB, "FAIL  src/a.test.ts > a test");
  host.seedPull("a11ign/agent-org", 1946, { head: HEAD });
  present(host.pullAt(URL_1), "the pull request at the first url").replies = [{ author, at: NOW - 5 * MINUTE, url: `${URL_1}#issuecomment-1`, text: NOT_MINE }];
  const context = { codeHost: host, now: () => NOW, flakes: { record: () => undefined, view: () => [] }, repliesRead: new Set<string>(), ownLogin: { value: BOARD } } as unknown as PoolContext;
  const entry = { ticket: { key: "A11-294", description: "" }, paths: [], phase: "finished", startedAt: NOW - 30 * MINUTE, outcome: { kind: "reviewed", prs: [{ repo: "agent-org", url: URL_1 }] },
    pullStates: { [URL_1]: "open" }, checkHeads: { [URL_1]: { head: HEAD, step: "round" } } } as unknown as Entry;
  const { heads } = await answerChecks(context, entry, { open: [{ url: URL_1, read: red }] });
  return { reruns: host.checksAndClaims.reruns.length, step: heads[URL_1]?.step, rerunFor: heads[URL_1]?.rerun?.for };
}
