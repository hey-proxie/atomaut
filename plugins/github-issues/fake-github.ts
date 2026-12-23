// @ts-check
export type FakeComment = { id: number; body: string; created_at: string; user: { login: string; type: string } };
export type FakeIssue = {
  id: number; number: number; title: string; body: string; state: "open" | "closed"; state_reason: string | null; labels: string[]; assignee: string | null; milestone: number | null;
  parent: number | null; comments: FakeComment[]; blockedBy: number[]; events: { event: string; commit_id: string | null; actor: { type: string } }[]; pullRequest?: boolean;
  crossReferences: { html_url: string; title: string; state: string; merged_at: string | null }[];
  /** The repository that holds the issue, as `owner/name`: the fake repository's unless named, so a blocker can be an issue of another repository. */
  repo?: string;
};
type Milestone = { number: number; title: string; description: string | null };
type Answer = { status: number; body?: unknown };

const OWNER = "acme";
const REPO = "tracker";
const BASE = `/repos/${OWNER}/${REPO}`;
const VIEWER = "dan";

/** An issue of the fake repository, numbered `number`, open and unlabeled, with `over` replacing any field. */
export function fakeIssue(number: number, over: Partial<FakeIssue> = {}): FakeIssue {
  return {
    id: 1000 + number, number, title: `Title ${number}`, body: `About ${number}`, state: "open", state_reason: null, labels: [], assignee: VIEWER, milestone: null,
    parent: null, comments: [], blockedBy: [], events: [], crossReferences: [], ...over,
  };
}

/** The fake repository's settings, as a host's tracker block names it. */
export const FAKE_REPO = `${OWNER}/${REPO}`;

/** The fake repository's state, and how it answers an issue in GitHub's shape. */
type World = Readonly<{ held: Map<number, FakeIssue>; milestones: readonly Milestone[]; json: (issue: FakeIssue) => Record<string, unknown>; tick: () => string; nextCommentId: () => number }>;
type FakeRequest = Readonly<{ method: string; body: Record<string, unknown>; query: URLSearchParams }>;

/** The repository that holds `issue`, as `owner/name`. */
const repoOf = (issue: FakeIssue): string => issue.repo ?? FAKE_REPO;
/** Whether `issue` is one of the fake repository's own, not another repository's. */
const isOwn = (issue: FakeIssue): boolean => repoOf(issue) === FAKE_REPO;

/** The fake repository's own issues whose title holds the words of the search `query`, only those open when it says `is:open`; `held` is every issue the fake has. */
const searched = ({ held }: World, query: string): FakeIssue[] => {
  const words = query.split(" ").filter((word) => !word.includes(":")).join(" ").toLowerCase();
  const openOnly = query.includes("is:open");
  return [...held.values()].filter((issue) => isOwn(issue) && (!openOnly || issue.state === "open") && issue.title.toLowerCase().includes(words));
};

const listIssues = ({ held }: World, query: URLSearchParams) => [...held.values()].filter((issue) => isOwn(issue) && (query.get("state") !== "open" || issue.state === "open")
  && (query.get("assignee") === null || issue.assignee === query.get("assignee")) && (query.get("milestone") === null || String(issue.milestone) === query.get("milestone")));

/** A fake GitHub holding `issues` and `milestones`: its `fetch`, the requests it was sent, and its state. */
export function fakeGitHub(issues: readonly FakeIssue[], milestones: readonly Milestone[] = []) {
  const held = new Map(issues.map((issue) => [issue.number, issue]));
  const requests: { method: string; path: string; body: unknown }[] = [];
  const world = worldOf({ held, milestones });
  return { fetch: fetchOf(world, requests), requests, held, linkPull: linkPullOf(world) };
}

function worldOf({ held, milestones }: { held: Map<number, FakeIssue>; milestones: readonly Milestone[] }): World {
  let clock = 0;
  let commentIds = 0;
  const tick = (): string => new Date(Date.UTC(2026, 10, 13, 12, 0, (clock += 1))).toISOString();
  const world: World = { held, milestones, json: (issue) => issueJsonOf(world, issue), tick, nextCommentId: () => (commentIds += 1) };
  return world;
}

function issueJsonOf(world: Pick<World, "held" | "milestones" | "tick">, issue: FakeIssue): Record<string, unknown> {
  const children = [...world.held.values()].filter((child) => child.parent === issue.number);
  return {
    id: issue.id, number: issue.number, title: issue.title, body: issue.body, updated_at: world.tick(), html_url: `https://github.com/${repoOf(issue)}/issues/${issue.number}`,
    repository_url: `https://api.github.com/repos/${repoOf(issue)}`, state: issue.state, state_reason: issue.state_reason, labels: issue.labels.map((name) => ({ name })),
    assignee: issue.assignee === null ? null : { id: 7, login: issue.assignee }, milestone: world.milestones.find(({ number }) => number === issue.milestone) ?? null,
    parent_issue_url: issue.parent === null ? null : `https://api.github.com${BASE}/issues/${issue.parent}`,
    sub_issues_summary: { total: children.length, completed: children.filter((child) => child.state === "closed").length },
    ...(issue.pullRequest === true ? { pull_request: {} } : {}),
  };
}

function fetchOf(world: World, requests: { method: string; path: string; body: unknown }[]): typeof globalThis.fetch {
  return (async (input: string | URL | Request, init: RequestInit = {}) => {
    const url = new URL(String(input));
    const method = init.method ?? "GET";
    const body = init.body === undefined || init.body === null ? {} : JSON.parse(String(init.body)) as Record<string, unknown>;
    requests.push({ method, path: `${url.pathname}${url.search}`, body });
    if (url.origin !== "https://api.github.com") return new Response(JSON.stringify({ message: `not GitHub's API: ${url.origin}` }), { status: 501 });
    const answered = answer(world, url, { method, body, query: url.searchParams });
    return new Response(answered.body === undefined ? null : JSON.stringify(answered.body), { status: answered.status });
  }) as typeof globalThis.fetch;
}

function linkPullOf({ held, tick }: Pick<World, "held" | "tick">): (number: number, url: string, state: "open" | "merged" | "closed") => void {
  return (number, url, state) => {
    const issue = held.get(number)!;
    const pull = { html_url: url, title: `Pull request for #${number}`, state: state === "open" ? "open" : "closed", merged_at: state === "merged" ? tick() : null };
    issue.crossReferences = [...issue.crossReferences.filter(({ html_url }) => html_url !== url), pull];
  };
}

/**
 * Answers a call no route lists with a 501, so a test that drifts from what the plugin asks fails loudly.
 *
 * @param world the fake repository's state
 * @param url the request's URL, whose pathname names the route
 * @param request the request's method, body and query
 */
function answer(world: World, url: URL, request: FakeRequest): Answer {
  const listed = listedAnswer(world, url, request);
  if (listed !== null) return listed;
  const { method } = request;
  const path = url.pathname;
  const comment = new RegExp(`^${BASE}/issues/comments/(\\d+)$`).exec(path);
  if (comment !== null && method === "DELETE") return deleteComment(world, Number(comment[1]));
  const issue = issueRouteAnswer(world, url, request);
  if (issue !== null) return issue;
  return { status: 501, body: { message: `the fake does not answer ${method} ${path}` } };
}

/**
 * The answer to the repository's list paths -- the viewer, the issue search, the milestones and the
 * issues -- or `null` for any other path, which the caller answers next.
 *
 * @param world the fake repository's state
 * @param url the request's URL, whose pathname and search decide the answer
 * @param request the request's method
 * @returns the answer, or `null` for a path this function does not list
 */
function listedAnswer(world: World, url: URL, request: FakeRequest): Answer | null {
  const { milestones, json } = world;
  const { method } = request;
  const path = url.pathname;
  if (path === "/user" && method === "GET") return { status: 200, body: { login: VIEWER } };
  if (path === "/search/issues" && method === "GET") {
    return { status: 200, body: { items: searched(world, url.searchParams.get("q") ?? "").map(json) } };
  }
  if (path === `${BASE}/milestones` && method === "GET") return { status: 200, body: paged([...milestones], url.searchParams) };
  if (path === `${BASE}/issues` && method === "GET") return { status: 200, body: paged(listIssues(world, url.searchParams).map(json), url.searchParams) };
  return null;
}

/**
 * The answer to an issue's path: the issue's own answer, or the 404 for an issue path whose number is
 * not held or belongs to another repository. `null` for a path that names no issue, which the caller
 * answers 501.
 *
 * @param world the fake repository's state
 * @param url the request's URL, whose pathname names the issue
 * @param request the request's method, body and query
 * @returns the answer, or `null` for a path that names no issue
 */
function issueRouteAnswer(world: World, url: URL, request: FakeRequest): Answer | null {
  const { held } = world;
  const issuePath = /^\/repos\/([^/]+\/[^/]+)\/issues\/(\d+)(\/.*)?$/.exec(url.pathname);
  if (issuePath === null) return null;
  const found = held.get(Number(issuePath[2]));
  const issue = found !== undefined && repoOf(found) === issuePath[1] ? found : undefined;
  if (issue === undefined) return { status: 404, body: { message: "Not Found" } };
  return answerIssue({ world, issue, rest: issuePath[3] ?? "", request });
}

/** Takes the comment numbered `id` off whichever issue of those `held` has it. */
function deleteComment({ held }: World, id: number): Answer {
  const owner = [...held.values()].find((issue) => issue.comments.some((entry) => entry.id === id));
  if (owner === undefined) return { status: 404 };
  owner.comments = owner.comments.filter((entry) => entry.id !== id);
  return { status: 204 };
}

/**
 * One page of `items`, as `per_page` and `page` ask.
 *
 * @param items the whole list the page is taken from
 * @param query the request's query, for the page size and number
 */
function paged<T>(items: T[], query: URLSearchParams): T[] {
  const size = Number(query.get("per_page") ?? 30);
  const page = Number(query.get("page") ?? 1);
  return items.slice((page - 1) * size, page * size);
}

function answerIssue({ world, issue, rest, request }: { world: World; issue: FakeIssue; rest: string; request: FakeRequest }): Answer {
  const { json } = world;
  const { method, body, query } = request;
  if (rest === "" && method === "GET") return { status: 200, body: json(issue) };
  if (rest === "" && method === "PATCH") return patchIssue(world, issue, body);
  const commentLabel = commentLabelAnswer({ world, issue, rest, method, body, query });
  if (commentLabel !== null) return commentLabel;
  const related = relatedAnswer({ world, issue, rest, method, body, query });
  if (related !== null) return related;
  return { status: 501, body: { message: `the fake does not answer ${method} /repos/${repoOf(issue)}/issues/${issue.number}${rest}` } };
}

/**
 * The answer to an issue's comments and labels paths, or `null` for any other `rest`: the comments list
 * and a new comment, a label added, and a label taken off.
 *
 * @param seams the issue, the request and the state the answers are made from
 * @param seams.world the fake repository's state, for the new comment's number and time
 * @param seams.issue the issue the path is on
 * @param seams.rest the path below the issue
 * @param seams.method the request's method
 * @param seams.body the request's body, for a new comment's text and an added label
 * @param seams.query the request's query, for the comments page
 * @returns the answer, or `null` for a `rest` this function does not answer
 */
function commentLabelAnswer({ world, issue, rest, method, body, query }: { world: World; issue: FakeIssue; rest: string; method: string; body: Record<string, unknown>; query: URLSearchParams; }): Answer | null {
  if (rest === "/comments" && method === "GET") return { status: 200, body: paged(issue.comments, query) };
  if (rest === "/comments" && method === "POST") return postComment(world, issue, body);
  if (rest === "/labels" && method === "POST") {
    issue.labels.push(...(body.labels as string[]).filter((label) => !issue.labels.includes(label)));
    return { status: 200, body: issue.labels.map((name) => ({ name })) };
  }
  if (rest.startsWith("/labels/") && method === "DELETE") return deleteLabel(issue, decodeURIComponent(rest.slice("/labels/".length)));
  return null;
}

/**
 * The answer to an issue's relations and history paths, or `null` for any other `rest`: the sub-issues,
 * the blockers in both directions, the timeline and the events.
 *
 * @param seams the issue, the request and the state the answers are made from
 * @param seams.world the fake repository's state, for the blockers the issues name
 * @param seams.issue the issue the path is on
 * @param seams.rest the path below the issue
 * @param seams.method the request's method
 * @param seams.body the request's body, for the blocker a POST adds
 * @param seams.query the request's query, for the page
 * @returns the answer, or `null` for a `rest` this function does not answer
 */
function relatedAnswer({ world, issue, rest, method, body, query }: { world: World; issue: FakeIssue; rest: string; method: string; body: Record<string, unknown>; query: URLSearchParams; }): Answer | null {
  const { held, json } = world;
  if (rest === "/sub_issues" && method === "GET") return { status: 200, body: paged([...held.values()].filter((child) => child.parent === issue.number).map(json), query) };
  if (rest === "/dependencies/blocked_by" && method === "GET") return { status: 200, body: paged(issue.blockedBy.map((number) => json(held.get(number)!)), query) };
  if (rest === "/dependencies/blocked_by" && method === "POST") return addBlocker(world, issue, body.issue_id);
  if (rest === "/timeline" && method === "GET") return { status: 200, body: paged(issue.crossReferences.map((pull) => ({ event: "cross-referenced", source: { issue: { ...pull, pull_request: { merged_at: pull.merged_at } } } })), query) };
  if (rest === "/events" && method === "GET") return { status: 200, body: paged(issue.events, query) };
  return null;
}

/** Changes `issue` as a PATCH with `body` does, records in its events that it was closed or reopened, and answers it as `json` writes it. */
function patchIssue({ json }: World, issue: FakeIssue, body: Record<string, unknown>): Answer {
  Object.assign(issue, patchOf(body));
  if (body.state === "closed" || body.state === "open") issue.events.push({ event: body.state === "open" ? "reopened" : "closed", commit_id: null, actor: { type: "User" } });
  return { status: 200, body: json(issue) };
}

/** Adds the comment of `body` to `issue`, numbered and timed by the `world`. */
function postComment(world: World, issue: FakeIssue, body: Record<string, unknown>): Answer {
  const comment = { id: world.nextCommentId(), body: String(body.body), created_at: world.tick(), user: { login: VIEWER, type: "User" } };
  issue.comments.push(comment);
  return { status: 201, body: comment };
}

/** Takes the label `name` off `issue`, or answers 404 when it does not carry it. */
function deleteLabel(issue: FakeIssue, name: string): Answer {
  if (!issue.labels.includes(name)) return { status: 404 };
  Object.assign(issue, { labels: issue.labels.filter((label) => label !== name) });
  return { status: 200, body: [] };
}

/** Records in `issue` that the one of the `held` issues whose id is `blockerId` blocks it, and answers the blocker as `json` writes it. */
function addBlocker({ held, json }: World, issue: FakeIssue, blockerId: unknown): Answer {
  const blocker = [...held.values()].find(({ id }) => id === blockerId);
  if (blocker === undefined) return { status: 404 };
  if (issue.blockedBy.includes(blocker.number)) return { status: 422 };
  issue.blockedBy.push(blocker.number);
  return { status: 201, body: json(blocker) };
}

/** The fields a PATCH of an issue with `body` changes: its title, its text, and its state with the reason GitHub gives it. */
function patchOf(body: Record<string, unknown>): Partial<FakeIssue> {
  const state: Partial<FakeIssue> = body.state === "closed" || body.state === "open" ? { state: body.state, state_reason: body.state === "open" ? "reopened" : (body.state_reason ?? "completed") as string } : {};
  return { ...(typeof body.title === "string" ? { title: body.title } : {}), ...(typeof body.body === "string" ? { body: body.body } : {}), ...state };
}
