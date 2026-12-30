/** Pull requests described in GitHub's own shapes, held by a fake code host. */

import { present } from "../../../../lib/present.ts";
import type { PullFeedback } from "../../../../plugins/contracts/code-host.ts";
import type { CodeHost } from "../../../../plugins/contracts/code-host.types.ts";
import { createFakeCodeHost } from "../../../../plugins/fakes/code-host.ts";
import { feedbackOfDescribed } from "../pull-feedback-fixture.test.support.ts";
import type { Described } from "../pull-feedback-fixture.test.support.types.ts";
import type { World } from "../run-setup-fixture.types.ts";
import { SWEPT_REPO } from "../run-setup-fixture/pull-urls.test.support.ts";
import type { DescribedOf, HoldOf, Holds } from "./described-pulls.test.support.types.ts";

/** The gate's check on a head, green: a reviewer starts only where the checks have settled green. */
const GATE_GREEN = { name: "gate", status: "COMPLETED", conclusion: "SUCCESS" };
const FB_DEFAULTS = { state: "OPEN", head: "h1", reviews: [] as unknown[], comments: [] as unknown[], checks: [] as unknown[], mergeable: "MERGEABLE",
  mergeStateStatus: "CLEAN", base: "main", files: [] as string[], more: false, body: undefined as string | undefined, reviewDecision: undefined as PullFeedback["reviewDecision"] };
export const feedbackPull = (given: Partial<typeof FB_DEFAULTS> = {}) => {
  const { state, head, reviews, comments, checks, mergeable, mergeStateStatus, base, files, more, body, reviewDecision } = { ...FB_DEFAULTS, ...given };
  return { ...(body !== undefined && { body }), ...(reviewDecision !== undefined && { reviewDecision }), state, headRefOid: head, mergeable, mergeStateStatus, baseRefName: base, files: { pageInfo: { hasNextPage: more, endCursor: more ? "c1" : null }, nodes: files.map((path) => ({ path })) },
    reviews: { nodes: reviews },
    comments: { nodes: comments }, reviewThreads: { nodes: [] }, commits: { nodes: [{ commit: { statusCheckRollup: { contexts: { nodes: checks } } } }] } };
};

/**
 * The pull requests `pulls` describes, by number, held by a fake code host: the pull request at a url is held as it is described now, or there is none.
 * Only conversation comments that carry a text are kept as replies, as the plugin reads them.
 * A pull request that reads conflicting is one GitHub refuses to merge the base into here, so its conflict goes straight to a round.
 * The pull requests are in SWEPT_REPO only: every other repository the sweep asks about has none open.
 * @param pulls the pull requests described by number, in GitHub's own shapes
 */
export function ghFor(pulls: Record<number, unknown>): World {
  const host = createFakeCodeHost("worker-bot");
  const described = describedIn(pulls);
  const isHeld = holdOn(host, described);
  return { codeHost: codeHostOf(host, pulls, { described, isHeld }), host };
}

function describedIn(pulls: Record<number, unknown>): DescribedOf {
  return (url) => pulls[Number(/\/pull\/(\d+)/.exec(url)?.[1])] as Described | undefined;
}

function holdOn(host: ReturnType<typeof createFakeCodeHost>, described: DescribedOf) {
  return (url: string, feedback: Partial<PullFeedback> = {}): boolean => {
    const pull = described(url);
    const match = /^https:\/\/github\.com\/([^/]+\/[^/]+)\/pull\/(\d+)/.exec(url);
    if (pull === undefined || match === null) return false;
    host.seedPull(match[1], Number(match[2]), seededPullOf(pull, feedback));
    return true;
  };
}

function seededPullOf(pull: Described, feedback: Partial<PullFeedback>) {
  const rollup = [GATE_GREEN, ...pull.commits.nodes[0].commit.statusCheckRollup.contexts.nodes];
  return {
    ...(pull.body !== undefined && { body: pull.body }), head: pull.headRefOid, base: pull.baseRefName, state: pull.state.toLowerCase() as "open" | "merged" | "closed", settled: rollup.every((check) => check.conclusion === "SUCCESS"), feedback,
    reviews: pull.reviews.nodes.map((r) => ({ author: r.author?.login ?? "", state: String(r.state), commit: r.commit?.oid ?? "", at: Date.parse(r.submittedAt ?? "") || 0 })),
    replies: pull.comments.nodes.filter((c) => typeof c.body === "string" && c.body !== "").map((c) => ({ author: c.author?.login ?? "", at: Date.parse(c.createdAt ?? "") || 0, url: c.url ?? "", text: present(c.body, "the body of the pull comment") })),
  };
}

function codeHostOf(host: ReturnType<typeof createFakeCodeHost>, pulls: Record<number, unknown>, holds: Holds): CodeHost {
  const { described, isHeld } = holds;
  return {
    ...host,
    updateBranch: async (url, expectedHead) => (described(url)?.mergeable === "CONFLICTING" || described(url)?.mergeStateStatus === "DIRTY" ? { kind: "refused", reason: "this world's host does not merge into a conflicting pull request" } : host.updateBranch(url, expectedHead)),
    readPullFeedback: readPullFeedbackOf(host, described, isHeld),
    readReviewState: async (url) => (isHeld(url) ? host.readReviewState(url) : null),
    readPullState: async (url) => (isHeld(url) ? host.readPullState(url) : null),
    openPullUrlsOf: openPullUrlsOf(host, pulls),
  };
}

function readPullFeedbackOf(host: ReturnType<typeof createFakeCodeHost>, described: DescribedOf, isHeld: HoldOf): CodeHost["readPullFeedback"] {
  return async (url, self, options = {}) => {
    const pull = described(url);
    if (pull === undefined || !isHeld(url, feedbackOfDescribed(pull, self, options.alsoIgnore ?? []))) {
      host.calls.push(`readPullFeedback ${url}`);
      return null;
    }
    return host.readPullFeedback(url, self, options);
  };
}

function openPullUrlsOf(host: ReturnType<typeof createFakeCodeHost>, pulls: Record<number, unknown>): CodeHost["openPullUrlsOf"] {
  return async (repository) => {
    host.calls.push(`openPullUrlsOf ${repository}`);
    return repository === SWEPT_REPO ? Object.keys(pulls).filter((number) => (pulls[Number(number)] as Described).state === "OPEN").map((number) => `https://github.com/${SWEPT_REPO}/pull/${number}`) : [];
  };
}
