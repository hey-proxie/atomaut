/** A comment on a fake issue, in GitHub's shape. */
export type FakeComment = { id: number; body: string; created_at: string; user: { login: string; type: string } };

/** An issue of the in-memory GitHub, with the fields the board reads. */
export type FakeIssue = {
  id: number; number: number; title: string; body: string; state: "open" | "closed"; state_reason: string | null; labels: string[]; assignee: string | null; milestone: number | null;
  parent: number | null; comments: FakeComment[]; blockedBy: number[]; events: { event: string; commit_id: string | null; actor: { type: string } }[]; pullRequest?: boolean;
  crossReferences: { html_url: string; title: string; state: string; merged_at: string | null }[];
  /** The repository that holds the issue, as `owner/name`: the fake repository's unless named, so a blocker can be an issue of another repository. */
  repo?: string;
};

/** A milestone of the fake repository. */
export type Milestone = { number: number; title: string; description: string | null };

/** What the fake answers a request with: a status and an optional body. */
export type Answer = { status: number; body?: unknown };

/** The fake repository's state, and how it answers an issue in GitHub's shape. */
export type World = Readonly<{ held: Map<number, FakeIssue>; milestones: readonly Milestone[]; json: (issue: FakeIssue) => Record<string, unknown>; tick: () => string; nextCommentId: () => number }>;

/** A request the fake receives, parsed for its method, body and query. */
export type FakeRequest = Readonly<{ method: string; body: Record<string, unknown>; query: URLSearchParams }>;

/** A request the in-memory GitHub was sent, as the fetch saw it. */
export type RecordedRequest = { method: string; path: string; body: unknown };

/** The state of the fake repository that the world is built from. */
export type FakeRepositoryState = { held: Map<number, FakeIssue>; milestones: readonly Milestone[] };

/** The state a pull request can be linked in. */
export type FakePullState = "open" | "merged" | "closed";

/** Links a pull request to an issue number, by its address and state. */
export type PullLinker = (number: number, url: string, state: FakePullState) => void;

/** What answering one request about an issue is given: the world, the issue, the rest of the path and the request. */
export type AnswerIssueInput = { world: World; issue: FakeIssue; rest: string; request: FakeRequest };

/** What answering one route about an issue is given: the world, the issue, the rest of the path, the method, body and query. */
export type IssueRouteInput = { world: World; issue: FakeIssue; rest: string; method: string; body: Record<string, unknown>; query: URLSearchParams };
