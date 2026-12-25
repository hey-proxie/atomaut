/**
 * The reads of the fake code host's pull requests: what the fake answers about a pull request's state, feedback, merge and reviews, as a test seeded them.
 */
import { DEPENDENCY_PULL_AUTHOR, type ChangeRef, type CodeHost, type DefaultBranchRed, type PullFeedback, type ReviewState } from "../contracts/code-host.ts";
import { HOST, type FakePull, type Pulls } from "./code-host-fake-state.ts";

/**
 * The pull request's state as the reviewer sees it, or null for a pull request the fake was never given.
 * @param pull the pull request the fake holds, if it holds it
 */
const reviewStateOf = (pull: FakePull | undefined): ReviewState | null => (pull === undefined ? null : { head: pull.head, trust: pull.trust, reviews: pull.reviews, settled: pull.settled,
  ...(pull.unrequiredRed === undefined ? {} : { unrequiredRed: pull.unrequiredRed }), view: { number: pull.number, ...(pull.body === undefined ? {} : { body: pull.body }), ...pull.view } });

/**
 * The seeded feedback without its review comment (contract 4.2): what a caller that names no review comments is answered, since a host says nothing of one it was not told how to find.
 * @param feedback the seeded feedback
 * @param feedback.commentReviewAtHead the review comment, which is left out
 * @param feedback.rest the feedback without the review comment
 */
const withoutCommentReview = ({ commentReviewAtHead: _named, ...rest }: Partial<PullFeedback>): Partial<PullFeedback> => rest;

/** What the fake holds for the reads: the pull requests, the repositories a test seeded, the default branches, the account the fake acts as, and where each read is recorded. */
type ReadsState = { pulls: Pulls; repositories: Set<string>; defaultBranches: Map<string, DefaultBranchRed>; login: string | null; calls: string[] };

/**
 * The reads of pull requests: `null` for one the fake was never given, as a host does that cannot read it. A repository the fake was given neither a pull request nor a `seedRepository` of is one it cannot ask about, so null, never "none are open". The trust boundary: only a pull request the dependency bot authored counts, whatever its title says. What `self` wrote, and what the accounts it is told to ignore wrote, is not feedback, as the contract says. A fake has no read to remember, so the peek records none, and the reviewer's start asks for the state it was just handed. Only the accounts the caller names count, and only what was posted after the time: the contract's own filter, so a test seeds every reply and the fake keeps the right ones.
 * @param state the pull requests, repositories and default branches a test seeded, the account the fake acts as, and where each read is recorded
 */
export function readsOf(state: ReadsState): Pick<CodeHost, "readOwnLogin" | "readPullFeedback" | "readDefaultBranchRed" | "readReplies" | "readReviewState" | "peekReviewState" | "readPullState" | "readPullMerge" | "readMergedDescription" | "readMergedFindings" | "openPullUrlsOf" | "pullsNaming" | "openDependencyPulls" | "readChange" | "refreshPull"> {
  return { ...loginAndDefaultBranchReadsOf(state), ...pullStateReadsOf(state), ...reviewAndReplyReadsOf(state), ...repliesReadOf(state), ...changeReadOf(state), ...pullFeedbackReadOf(state), ...pullMergeReadOf(state), ...mergedDescriptionReadOf(state), ...mergedFindingsReadOf(state), ...openPullReadsOf(state), ...openDependencyPullsReadOf(state), ...pullsNamingReadOf(state) };
}

function loginAndDefaultBranchReadsOf({ login, defaultBranches, calls }: ReadsState): Pick<CodeHost, "readOwnLogin" | "readDefaultBranchRed"> {
  return {
    async readOwnLogin() {
      calls.push("readOwnLogin");
      return login;
    },
    async readDefaultBranchRed(repository) {
      calls.push(`readDefaultBranchRed ${repository}`);
      return defaultBranches.get(repository) ?? null;
    },
  };
}

function pullStateReadsOf({ pulls, calls }: ReadsState): Pick<CodeHost, "refreshPull" | "readPullState" | "peekReviewState"> {
  return {
    refreshPull(url) {
      calls.push(`refreshPull ${url}`);
    },
    async readPullState(url) {
      calls.push(`readPullState ${url}`);
      return pulls.get(url)?.state.toUpperCase() ?? null;
    },
    peekReviewState: (url) => reviewStateOf(pulls.get(url)),
  };
}

function reviewAndReplyReadsOf({ pulls, calls }: ReadsState): Pick<CodeHost, "readReviewState"> {
  return {
    async readReviewState(url, options) {
      calls.push(options?.fresh === true ? `readReviewState ${url} fresh` : `readReviewState ${url}`);
      return reviewStateOf(pulls.get(url));
    },
  };
}

function repliesReadOf({ pulls, calls }: ReadsState): Pick<CodeHost, "readReplies"> {
  return {
    async readReplies(url, { since, authors }) {
      calls.push(`readReplies ${url}`);
      const pull = pulls.get(url);
      return pull === undefined ? null : pull.replies.filter((reply) => reply.at > since && authors.includes(reply.author)).sort((a, b) => a.at - b.at);
    },
  };
}

function changeReadOf({ pulls }: ReadsState): Pick<CodeHost, "readChange"> {
  return {
    readChange(ref: ChangeRef) {
      const pull = pulls.get(ref.id);
      if (ref.host !== HOST || pull === undefined) return null;
      return { ref, head: pull.head, checks: [], reviews: [], merge: { state: pull.state, armed: pull.merge.armed, mergeable: pull.merge.mergeable } };
    },
  };
}

function pullFeedbackReadOf({ pulls, calls }: ReadsState): Pick<CodeHost, "readPullFeedback"> {
  return {
    async readPullFeedback(...asked) {
      const [url, self, { alsoIgnore = [], reviewComments = [] } = {}] = asked;
      calls.push(`readPullFeedback ${url}`);
      const pull = pulls.get(url);
      if (pull === undefined) return null;
      const ignored = (author: string): boolean => author === self || alsoIgnore.includes(author);
      return { ...feedbackBaseOf(pull, self, ignored), ...(pull.queue === undefined ? {} : { queue: pull.queue }), ...(reviewComments.length === 0 ? withoutCommentReview(pull.feedback) : pull.feedback), authors: authorsBut(pull, ignored) };
    },
  };
}

/** The accounts whose feedback on `pull` counts: those that are not `ignored`. */
function authorsBut(pull: FakePull, ignored: (author: string) => boolean): string[] {
  return (pull.feedback.authors ?? []).filter((author) => !ignored(author));
}

function feedbackBaseOf(pull: FakePull, self: string, ignored: (author: string) => boolean) {
  const approvedAtHead = pull.reviews.some((review) => review.commit === pull.head && review.state === "APPROVED" && !ignored(review.author));
  return { state: pull.state, feedbackAt: null, failing: [], failures: [], failedAt: null, conflicting: false, mergeable: pull.merge.mergeable === true, head: pull.head, approvedAtHead,
    base: pull.base, files: pull.files, filesComplete: true, reviewDecision: null, verdictAtHead: verdictAtHead(pull, self), pendingRequired: [], body: pull.body ?? "" };
}

function pullMergeReadOf({ pulls, calls }: ReadsState): Pick<CodeHost, "readPullMerge"> {
  return {
    async readPullMerge(url) {
      calls.push(`readPullMerge ${url}`);
      const pull = pulls.get(url);
      if (pull === undefined) return null;
      const { mergedAt = null, mergeCommit = null, closedAt = null } = pull.ended ?? {};
      return { state: pull.state, mergedAt: pull.state === "merged" ? mergedAt : null, mergeCommit: pull.state === "merged" ? mergeCommit : null, closedAt: pull.state === "open" ? null : closedAt };
    },
  };
}

function mergedDescriptionReadOf({ pulls, calls }: ReadsState): Pick<CodeHost, "readMergedDescription"> {
  return {
    async readMergedDescription(url) {
      calls.push(`readMergedDescription ${url}`);
      const pull = pulls.get(url);
      if (pull?.state !== "merged") return null;
      const { title = `Pull request ${pull.number}`, number = pull.number, body = "" } = pull.findings ?? {};
      return { title, number, body };
    },
  };
}

function mergedFindingsReadOf({ pulls, calls }: ReadsState): Pick<CodeHost, "readMergedFindings"> {
  return {
    async readMergedFindings(url) {
      calls.push(`readMergedFindings ${url}`);
      const pull = pulls.get(url);
      return pull?.state === "merged" ? pull.findings ?? { title: `Pull request ${pull.number}`, number: pull.number, body: "", sections: [] } : null;
    },
  };
}

function openPullReadsOf({ pulls, repositories, calls }: ReadsState): Pick<CodeHost, "openPullUrlsOf"> {
  return {
    async openPullUrlsOf(repository) {
      calls.push(`openPullUrlsOf ${repository}`);
      const inRepository = [...pulls.entries()].filter(([, pull]) => pull.repository === repository);
      return inRepository.length === 0 && !repositories.has(repository) ? null : inRepository.filter(([, pull]) => pull.state === "open").map(([url]) => url);
    },
  };
}

function openDependencyPullsReadOf({ pulls, repositories, calls }: ReadsState): Pick<CodeHost, "openDependencyPulls"> {
  return {
    async openDependencyPulls(repository) {
      calls.push(`openDependencyPulls ${repository}`);
      const inRepository = [...pulls.entries()].filter(([, pull]) => pull.repository === repository);
      if (inRepository.length === 0 && !repositories.has(repository)) return null;
      return inRepository.flatMap(([url, pull]) => (pull.state === "open" && pull.dependency?.author === DEPENDENCY_PULL_AUTHOR
        ? [{ url, number: pull.number, title: pull.dependency.title, headRefName: pull.dependency.headRefName, headSha: pull.head, author: DEPENDENCY_PULL_AUTHOR, body: pull.body ?? "" }] : []));
    },
  };
}

function pullsNamingReadOf({ pulls, repositories, calls }: ReadsState): Pick<CodeHost, "pullsNaming"> {
  return {
    async pullsNaming(key, repos) {
      calls.push(`pullsNaming ${key} ${repos.join(",")}`);
      if (repos.some((repo) => ![...pulls.values()].some((pull) => pull.repository === repo) && !repositories.has(repo))) return null;
      const names = new RegExp(`(?<![A-Za-z0-9])${key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![A-Za-z0-9])`, "i");
      return [...pulls.entries()].filter(([, pull]) => repos.includes(pull.repository) && names.test(pull.body ?? "")).map(([url, pull]) => ({ url, repo: pull.repository, state: pull.state, body: pull.body ?? "" }));
    },
  };
}

/**
 * What the newest review on the pull request's head that approves or requests changes says, by anyone but `self`: the reviewer's too.
 * @param pull the pull request whose reviews are read
 * @param self the reviewer's own login, which is left out
 */
function verdictAtHead(pull: FakePull, self: string): "approved" | "changes-requested" | null {
  const rulings = pull.reviews.filter((review) => review.commit === pull.head && review.author !== self && (review.state === "APPROVED" || review.state === "CHANGES_REQUESTED"));
  const newest = rulings.reduce<ReviewState["reviews"][number] | null>((latest, review) => (latest === null || review.at >= latest.at ? review : latest), null);
  return newest === null ? null : newest.state === "APPROVED" ? "approved" : "changes-requested";
}
