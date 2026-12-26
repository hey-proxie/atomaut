// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- `gh` is a stub that answers GraphQL from memory; herdr, the reviewer and the clock are fakes, and nothing is spawned
/**
 * HEY-329: a pull request with more checks than one page holds gets its reviewer from the newest `gate`, wherever in the list it is. The pool reads the review state through the real GitHub plugin over a scripted `gh`.
 */
import assert from "node:assert/strict";
import { testEach } from "../../../lib/test-each.ts";
import { createCodeHost as createGithubCodeHost } from "../../../../plugins/github/code-host/code-host.ts";
import { createFakeCodeHost } from "../../../plugins/fakes/code-host.ts";
import { fakePluginDependencies } from "../../../plugins/fakes/dependencies.ts";
import { createFakeReviewer } from "../../../plugins/fakes/reviewer.ts";
import { corePolicy } from "../../../plugins/policy.ts";
import { poolFixture } from "../pool-fixture.ts";
import { loadReviewerGate, reviewedRepositoriesOf, warmOrigins } from "../../reviewer-port/reviewer-port.ts";
import { unrequiredRedOf, isSettledGreenOf } from "../../reviewer-gate/verdict-orders.ts";
import { programStandIns } from "../fixtures/program-stand-ins.test.support.ts";

const run = (name: string, conclusion: string, minute: number) => ({ __typename: "CheckRun", name, status: "COMPLETED", conclusion, startedAt: `2026-12-23T05:${minute}:00Z`, completedAt: `2026-12-23T05:${minute}:30Z`, detailsUrl: null });

/** The 128 checks of the pull request: 100 with no `gate`, then 28 whose older `gate` runs are red and cancelled and whose newest concluded `newest`. */
const pagesOf = (newest: string) => [
  Array.from({ length: 100 }, (_, at) => run(`job-${at}`, "SUCCESS", 10)),
  [...Array.from({ length: 25 }, (_, at) => run(`later-${at}`, "SUCCESS", 11)), run("gate", "FAILURE", 20), run("gate", "CANCELLED", 30), run("gate", newest, 44)],
];

/** A code host that lists pull request 11 of `repository` and reads its review state through the GitHub plugin over `pages` of checks. */
function hostOver(repository: string, pages: ReturnType<typeof pagesOf>) {
  const host = createFakeCodeHost("worker-bot");
  const { url } = host.seedPull(repository, 11, { head: "h1" });
  const node = { number: 11, state: "OPEN", url, headRefOid: "h1", author: { login: "worker-bot", __typename: "User" }, isCrossRepository: false, isDraft: false, reviews: { nodes: [] },
    baseRef: { rules: { nodes: [{ type: "REQUIRED_STATUS_CHECKS", parameters: { requiredStatusChecks: [{ context: "gate" }] } }] }, branchProtectionRule: null },
    commits: { nodes: [{ commit: { oid: "h1", statusCheckRollup: { contexts: { pageInfo: { hasNextPage: true, endCursor: "c1" }, nodes: pages[0] } } } }] } };
  const exec = (_file: string, arguments_: readonly string[]) => {
    const isLater = arguments_.includes("cursor=c1");
    const repository = isLater ? { object: { statusCheckRollup: { contexts: { pageInfo: { hasNextPage: false }, nodes: pages[1] } } } } : { isPrivate: false, bot: null, pullRequests: { pageInfo: { hasNextPage: false, endCursor: null }, nodes: [structuredClone(node)] } };
    return { status: 0, stdout: JSON.stringify({ data: { repository } }), stderr: "" };
  };
  const policy = corePolicy(() => ({ fields: "headRefOid,reviews,author,statusCheckRollup", trustOf: () => "inside", settledOf: isSettledGreenOf, unrequiredRedOf }));
  const plugin = createGithubCodeHost(fakePluginDependencies({ policy, exec, execAsync: async (file, arguments_) => exec(file, arguments_) }));
  return { url, codeHost: { ...host, readReviewState: plugin.readReviewState, peekReviewState: plugin.peekReviewState } };
}

testEach("HEY-329: with 128 checks, the newest gate on page two decides whether the reviewer starts", [
  { name: "green", newest: "SUCCESS", starts: 1 },
  { name: "red", newest: "FAILURE", starts: 0 },
], async ({ newest, starts }) => {
  await loadReviewerGate();
  const fixture = poolFixture({ keys: ["NBF-1"], tickets: { reviewer: "atomic", drafts: false } });
  const repository = reviewedRepositoriesOf(fixture.settings.clones, await warmOrigins(fixture.settings.clones, programStandIns().originRun)).find((each) => each.endsWith("/nbl-ui-netbox"))!;
  const { url, codeHost } = hostOver(repository, pagesOf(newest));
  const reviewer = createFakeReviewer();
  await reviewer.load();
  await fixture.restart({ codeHost, reviewer }).startGreenReviewers();
  assert.deepEqual(reviewer.started, Array.from({ length: starts }, () => ({ pr: url, head: "h1" })));
});
