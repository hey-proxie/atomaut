/** Builders shared by the gate's test files: the fake code host's seed, pull-request and row shapes, and the fixed clocks. */
import { beforeEach, afterEach } from "node:test";
import { forgetActivation, substituteCodeHost } from "../../plugins/active.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import { readPromotableRows } from "../../work-gate/reads.ts";
import { ANSWER_PREFIX } from "../../holds/waiting-condition.ts";
import { forgetRefusedReads } from "../../ticket-port/rows-by-label.ts";
import { connectionOf } from "../row-state/rows-by-label-fixtures.ts";
import type { FakeRow } from "../row-state/rows-by-label-fixtures.types.ts";
import type { NumberedRow } from "./index.types.ts";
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

export const TODAY = "2026-09-23";

export const NOW = Date.parse("2026-09-23T12:00:00Z");

export const blockedByClosed = { blockedBy: { nodes: [{ number: 1918, state: "CLOSED" }] } };

export const heldRow = (rowNumber: number, session: string, extra: Record<string, unknown> = {}) => ({
  number: rowNumber,
  labels: [{ name: "in-progress" }, { name: `session:${session}` }],
  ...extra,
});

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
