/** Builders shared by the gate's test files: the fake code host's seed, pull-request and row shapes, and the fixed clocks. */
import { beforeEach, afterEach } from "node:test";
import { forgetActivation, substituteCodeHost } from "../../plugins/active.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import { decide as decideOnHost } from "../../work-gate/tick/tick-decisions-and-flags.ts";
import { readPromotableRows } from "../../work-gate/reads.ts";
import { ANSWER_PREFIX } from "../../holds/waiting-condition.ts";
import { forgetRefusedReads } from "../../ticket-port/rows-by-label.ts";
import { connectionOf } from "../row-state/rows-by-label-fixtures.ts";
import type { FakeRow } from "../row-state/rows-by-label-fixtures.types.ts";
import type { NumberedRow, PrComment } from "./index.types.ts";
import assert from "node:assert/strict";

/**
 * A11-160 (step 6): the readers this file tests that moved into the GitHub plugin's rows (the required checks, `main`'s tip, the closed answer rows, the recently closed rows, a row's timeline, a pull request's commits and
 * patch, the ready flip) read the FAKE code host's world, which a test seeds; nothing here hands them GitHub's answers. What each operation sends and how it reads GitHub's answer is the plugin's, and tested there
 * (`plugins/github/rows/gate-reads.test.ts`, `gate-pull-reads.test.ts`, `required-contexts.test.ts`).
 */
export const seedHost = () => {
  const host = createFakeCodeHost();
  substituteCodeHost(host);
  return host;
};

export const seedWorld = () => seedHost().rowsWorld;

/** A `run` for a reader that takes one: the fake code host acts on its own state, so a call to it means a reader reached for GitHub. */
export const noGh = (): string => {
  throw new Error("the fake code host acts on its own state: no gh is run");
};

afterEach(() => forgetActivation());

beforeEach(() => forgetRefusedReads());

/**
 * Each check carries a name, because `newestPerName` keys on it: a check without one is dropped and every PR reads as having no checks.
 */
export const GREEN = [{ name: "ci", status: "COMPLETED", conclusion: "SUCCESS" }];

export const RED = [{ name: "ci", status: "COMPLETED", conclusion: "FAILURE" }];

export const PENDING = [{ name: "ci", status: "IN_PROGRESS", conclusion: null }];

export const HEAD = "abc12345deadbeefcafe000011112222";

/**
 * The numbers of the rows the promotion reader keeps from a fixture shelf, reading it as the gate does.
 * @param rows the fixture rows, as the shelf holds them
 */
export const promotableNumbers = (rows: unknown[]) => {
  const got = readPromotableRows(() => connectionOf(rows as FakeRow[]));
  assert.ok(got !== null, "the fixture read must not be refused");
  return got.map((r: NumberedRow) => r.number);
};

export const blockedRow = (n: number, daysAgo: number) =>
  ({ number: n, title: `row ${n}`, updatedAt: new Date(Date.now() - daysAgo * 86_400_000).toISOString() });

/** A clock inside the first two hours of a UTC day, the only hours the order is emitted in. */
export const IN_WINDOW = Date.parse("2026-10-02T00:30:00Z");

/**
 * WHY A WINDOW NEEDS MORE THAN AN OFF SWITCH. `ceo` announced a capture-free window for #63's history
 * purge and told `orchestrator` to hold the fleet; thirty minutes later two fresh agent branches had been
 * pushed, because the fleet has a hold and the work tick does not. Step 2 force-pushes a rewritten
 * history, so any branch created after the rewrite is stranded.
 *
 * And stopping the timer would have stranded them just as surely: the two drafts already open still
 * needed a reviewer verdict and a ready-marking to LAND. So the test that matters here is the pair --
 * what a drain withholds, and what it must keep delivering.
 */
export const inFlight = () => [draft(1705, GREEN), { number: 1706, isDraft: true, isCrossRepository: false, headRefOid: HEAD,
  statusCheckRollup: GREEN, author: { login: "worker-tooling" }, labels: [],
  comments: [{ body: `Review of #1706 at \`${HEAD}\`, by reviewer: convinced` }] }];

/**
 * @param prNumber the number GitHub gave the draft
 * @param rollup the status checks the PR reports
 * @param comments the comments on the PR
 */
export function draft(prNumber: number, rollup: unknown[], comments: PrComment[] = []) {
  return { number: prNumber, isDraft: true, headRefOid: HEAD, statusCheckRollup: rollup, isCrossRepository: false,
    author: { login: "worker-judge" }, comments, labels: [] };
}

/**
 * AN EPIC WITH NO CHILDREN IS WORK NOBODY HAS FILED -- the third instance of one defect.
 *
 *   `fleet-gated`  not the pool's | IS orchestrator's         -- fixed, ROUTED_TO
 *   `blocked`      not startable  | a claim with no referent  -- fixed, blockedBy/Not-before
 *   `epic`         not pickable   | NOBODY HAS FILED THIS YET -- this
 *
 * MEASURED 2026-09-20, and it is why the chairman found six engineers idle on a healthy fleet: 40 open
 * rows, 0 ready, 0 open PRs, ONE claimable row -- and that one titled "Human:" because it needs the
 * chairman. Meanwhile 17 open epics, 16 with zero sub-issues, nine also `fleet-gated`. #34 is the
 * plainest: "Sixteen built cases have never been captured." The org had not run out of work; it had run
 * out of FILED work, and no cause could tell the difference.
 * A recorded blocker is a waiting condition, not an unfiled epic, and ignoring it makes a session that declined correctly look like one ignoring its orders.
 * @param n the epic's issue number
 * @param total how many sub-issues the epic has
 */
export const epic =(n: number, total = 0) => ({ number: n, title: `epic ${n}`,
  labels: [{ name: "backlog" }, { name: "epic" }], subIssuesSummary: { total, completed: 0 } });

/**
 * A QUESTION ONE SESSION OWES ANOTHER, SAID IN A FIELD RATHER THAN A SENTENCE.
 *
 * MEASURED OVERNIGHT 2026-09-20: `orchestrator` needed a ruling from `product-manager`, wrote the
 * question as a COMMENT on #914, and nothing in this org reads comments. It asked FIVE TIMES over 6.5
 * hours. `product-manager`'s own reply: "I should have confirmed sooner rather than let five asks go
 * unanswered since 01:55Z." Both behaved correctly; the escalation path simply had no mechanism behind
 * it, so it ran at the speed of someone happening to look.
 *
 * A LABEL AND NOT AN ASSIGNEE, decided by data: `repos/:o/:r/assignees` returns FOUR accounts which the
 * EIGHT sessions share, so an assignee structurally cannot say WHICH session owes the answer.
 * @param n the row's issue number
 * @param session the session the bare label names as owing the answer
 */
export const owedRow = (n: number, session: string) => ({ number: n,
  labels: [{ name: "backlog" }, { name: `${ANSWER_PREFIX}${session}` }] });

/**
 * A SESSION GETS ONE ORDER PER TICK, SO EVERY ORDER MUST NAME THE REST OF ITS QUEUE.
 *
 * `wake.ts`'s `deliver` marks a session `working` the moment it is prompted, so a second order in the
 * same tick is refused -- correct, since two prompts cannot be typed into one live terminal. Before
 * 2026-09-20 that cost nothing: this cause emitted ONE order per owner naming up to eight rows, and a
 * session got its whole queue in one prompt.
 *
 * #1799's fix re-keyed per row so a standing judgment stopped being re-litigated when an unrelated row
 * moved. That was right. THE IMPLEMENTATION SERIALISED THE QUEUE: one order per row, one delivered per
 * tick, the rest deduped for two hours each.
 *
 * MEASURED 2026-09-21: `orchestrator` spent the day reasoning correctly about #1768 -- a row that cannot
 * move for TWELVE HOURS -- while #1663, #1042, #914 and #1830 sat with nothing stopping them and ten
 * workers idle. Every answer it gave was sound. It was never told the others existed in the same breath.
 * @param n the row's issue number
 */
export const owned = (n: number) => ({ number: n, title: `row ${n}`,
  labels: [{ name: "backlog" }, { name: "lane:ceo" }] });

export const doneEpic = (n: number, total = 1) => ({ number: n, title: `epic ${n}`,
  labels: [{ name: "backlog" }, { name: "epic" }], subIssuesSummary: { total, completed: total } });

export const TODAY = "2026-09-23";

export const NOW = Date.parse("2026-09-23T12:00:00Z");

export const blockedByClosed = { blockedBy: { nodes: [{ number: 1918, state: "CLOSED" }] } };

export const heldRow = (rowNumber: number, session: string, extra: Record<string, unknown> = {}) => ({
  number: rowNumber,
  labels: [{ name: "in-progress" }, { name: `session:${session}` }],
  ...extra,
});

/** An open pull request as `readPrs` returns it: only `number` and `body` matter to this screen. */
export const openPr = (number: number, body: string) => ({ number, body, isDraft: true, files: [], changedFiles: 0 });

/**
 * An unclaimed backlog row -- the population `blocker-cleared` cannot see, by the one label it lacks.
 * @param rowNumber the row's issue number
 * @param extra fields added to the row, such as its `blockedBy` or `body`
 */
export const backlogRow = (rowNumber: number, extra: Record<string, unknown> = {}) => ({
  number: rowNumber,
  title: "a row whose blocker closed",
  labels: [{ name: "backlog" }, { name: "lane:any" }],
  ...extra,
});

/**
 * A Ready row as `readReadyRows` returns it: `ready`, no `session:`, no `in-progress`.
 * @param n the row's issue number
 * @param extra fields added to the row, such as its `body`
 */
export const readyRow = (n: number, extra: Record<string, unknown> = {}) =>
  ({ number: n, title: `row ${n}`, labels: [{ name: "ready" }], ...extra });

/** A body stating all three template sections (#2791): a row with a `body` and any of them missing is not stock. */
export const COMPLETE_BODY = "## Region\n\nx.mjs\n\n## Acceptance\n\nnpm test\n\n## Open-check\n\nfalse today\n";

/**
 * #2084: A PULL REQUEST THAT LOOKS EXACTLY LIKE FINISHED WORK, with one field added.
 *
 * `isDraft: false` and green, so it is past `pr-checks-failing`, which needs a red check. It CARRIES A
 * CONVINCED VERDICT AT ITS HEAD (#2176), because since that row a ready pull request with none is a
 * `draft-awaiting-verdict` subject, and these tests are about `reviewDecision`, not about review routing.
 * The `reviewDecision` is the ONLY thing that distinguishes a mergeable pull request from one GitHub is
 * holding, and until #2084 no line of this repository read it.
 * @param prNumber the pull request number
 * @param reviewDecision GitHub's review decision: a string, null, or absent
 * @param labels label names to put on the pull request
 */
// eslint-disable-next-line clean-code/ts-no-null-and-undefined -- GitHub gives `reviewDecision` as null when no review is required, and a query that does not select it leaves it undefined; pull-request-review-orders.test.ts feeds the reader each.
export function ready(prNumber: number, reviewDecision: string | null | undefined, labels: string[] = []) {
  const pr: Record<string, unknown> = { number: prNumber, isDraft: false, isCrossRepository: false, headRefOid: HEAD,
    statusCheckRollup: [{ name: "gate", status: "COMPLETED", conclusion: "SUCCESS" }],
    author: { login: "a11ign-ai-workers" },
    comments: [{ body: `Review of #${prNumber} at \`${HEAD.slice(0, 8)}\`, by \`reviewer\`: convinced.` }],
    labels: labels.map((name) => ({ name })) };
  if (reviewDecision !== undefined) pr.reviewDecision = reviewDecision;
  return pr;
}

export const TEST_IDENTITIES = { exact: ["a11ign-ai-workers", "worker-judge", "worker-1", "worker-tooling"], pattern: [] };

export const decide = (commandArguments: Parameters<typeof decideOnHost>[0]) => decideOnHost({ identities: TEST_IDENTITIES, ...commandArguments });
