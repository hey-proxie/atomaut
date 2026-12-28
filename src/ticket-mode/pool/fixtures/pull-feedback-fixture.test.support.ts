/** What a described pull request reads as in a fake code host: its feedback, its checks and the files it changes. */
import { present } from "../../../lib/present.ts";
import type { PullFeedback } from "../../../plugins/contracts/code-host.ts";
import { corePolicy } from "../../../plugins/policy.ts";
import type { Described, Node } from "./pull-feedback-fixture.test.support.types.ts";

/**
 * The feedback on a described pull request that is not `self`'s and not `ignored`'s: what the plugin reads of GitHub's answer.
 * @param pull the described pull request
 * @param self the login of the workers' own account, whose comments are not feedback
 * @param ignored the logins whose comments are not feedback either
 */
export function feedbackOfDescribed(pull: Described, self: string, ignored: readonly string[]): Partial<PullFeedback> {
  return feedbackFields(pull, feedbackParts(pull, self, ignored));
}

function feedbackParts(pull: Described, self: string, ignored: readonly string[]) {
  const isOther = (author: Node["author"]) => author?.login !== undefined && author.login !== self && !ignored.includes(author.login);
  const items = [
    ...pull.reviews.nodes.filter((r) => ["COMMENTED", "CHANGES_REQUESTED"].includes(String(r.state)) && isOther(r.author)).map((r) => ({ at: Date.parse(r.submittedAt ?? ""), author: present(present(r.author, "the author of the review").login, "the login of the review's author") })),
    ...pull.comments.nodes.filter((c) => isOther(c.author)).map((c) => ({ at: Date.parse(c.createdAt ?? ""), author: present(present(c.author, "the author of the comment").login, "the login of the comment's author") })),
  ];
  const contexts = pull.commits.nodes[0].commit.statusCheckRollup.contexts.nodes;
  const required = new Set(contexts.filter((check) => check.isRequired === true).map((check) => String(check.name)));
  const red = corePolicy().redChecksOf({ rollup: contexts, labels: [] }).map(({ name, failedAt }) => ({ name, at: Number.isNaN(failedAt) ? null : failedAt,
    detailsUrl: (contexts.findLast((check) => check.name === name)?.detailsUrl ?? null) as string | null, counted: required.size === 0 || required.has(name) }));
  return { items, contexts, red };
}

function feedbackFields(pull: Described, parts: ReturnType<typeof feedbackParts>): Partial<PullFeedback> {
  const { items, contexts, red } = parts;
  const failing = red.filter(({ counted }) => counted);
  return {
    feedbackAt: newestOf(items.map(({ at }) => at)), authors: [...new Set(items.toSorted((x, y) => y.at - x.at).map(({ author }) => author))],
    failing: failing.map(({ name }) => name), failures: red.map(({ name, detailsUrl }) => ({ name, detailsUrl })), failedAt: newestOf(failing.map(({ at }) => at)),
    conflicting: pull.mergeable === "CONFLICTING" || pull.mergeStateStatus === "DIRTY", mergeable: pull.mergeable === "MERGEABLE",
    pendingRequired: contexts.filter((check) => check.isRequired === true && (check.conclusion === null || check.conclusion === undefined)).map((check) => String(check.name)),
    ...(pull.reviewDecision !== undefined && { reviewDecision: pull.reviewDecision }),
    ...filesOfDescribed(pull.files),
  };
}

/**
 * The latest of the times that are not null, or null when none is.
 * @param times the times, null where there is none
 */
function newestOf(times: (number | null)[]) {
  let newest: number | null = null;
  for (const at of times) {
    const isNewer = at !== null && (newest === null || at > newest);
    if (isNewer) newest = at;
  }
  return newest;
}

/**
 * The files a described page lists, and whether it is all of them: a page that is missing or of another shape lists none and is not complete, as the plugin reads one.
 * @param page the described page of files
 */
function filesOfDescribed(page: Partial<Described["files"]> | undefined): Pick<PullFeedback, "files" | "filesComplete"> {
  const valid = typeof page === "object" && Array.isArray(page.nodes) && page.nodes.every((file) => typeof file?.path === "string") && typeof page.pageInfo?.hasNextPage === "boolean";
  return valid ? { files: present(page.nodes, "the file nodes of the page").map(({ path }) => path), filesComplete: !present(page.pageInfo, "the page info of the file list").hasNextPage } : { files: [], filesComplete: false };
}
