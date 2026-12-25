import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpDir } from "../../../src/lib/tmp-fixture.ts";
import { createFakeCodeHost } from "../../../src/plugins/fakes/code-host.ts";
import type { CodeHost } from "../../../src/plugins/contracts/code-host.types.ts";
import type { ReviewerPort } from "../../../src/plugins/contracts/reviewer.types.ts";
import { reviewingHelpers } from "../../../src/plugins/reviewing-helpers.ts";
import type { DoorRunAsync } from "../../../src/plugins/manifest.types.ts";
import { REPO } from "../../../src/project/project-identity.ts";
import { atomicReviewerPort as portOver, type Seams, verdictFileIn as verdictFileOver } from "../port.ts";
import { answeredReviewDiff } from "../review-diff.test.support.ts";

export const PR_URL = `https://github.com/${REPO}/pull/7`;
export const at = (ms: number) => new Date(ms).toISOString();
export const refusalOf = (answer: object | null): string => answer !== null && "refusal" in answer && typeof answer.refusal === "string" ? answer.refusal : "";

/** What a test names of the board and the port's seams, as `atomicReviewerPort` took them before the plugin: `heads`, `clones` and `instance` are the board's. */
export type PortOptions = Seams & Readonly<{ session: string; run: (args: string[]) => string; codeHost: CodeHost; heads?: Map<string, string>; clones?: Record<string, string>; instance: string }>;

/**
 * The verdict file of a checkout, found as the port finds it: with the verdict reader the board hands it.
 * @param tree the checkout the verdict file is looked for in
 * @param number the pull request's number, as the file names it
 * @param head the commit the verdict must be at
 */
export const verdictFileIn = (tree: string, number: number, head: string): string | null => verdictFileOver(tree, { number, head, verdict:
  reviewingHelpers({ session: "tickets", run: () => "", runAsync: async () => "", codeHost: () => createFakeCodeHost(), clones: {}, instance: "work", heads: new Map() }).board().verdict });

export const review = ({ login, state, commit, ms }: { login: string; state: string; commit: string; ms: number }) => ({ author: { login }, state, commit: { oid: commit }, submittedAt: at(ms) });

export const GREEN = [{ name: "gate", status: "COMPLETED", conclusion: "SUCCESS" }];

/** A commit status as GitHub keeps it on a head: its id, its context, when it was written, and its description. */
export type Status = { id: number; context: string; created_at: string; description: string };

/** The claim entries among a pull request's head `statuses`, in the order they were written. */
export const claimEntriesOf = (statuses: readonly Status[]) =>
  statuses.filter((status) => status.context === "agent-org/review").map((status) => ({ id: status.id, description: status.description, created: Date.parse(status.created_at) }));

/**
 * The code host a port is given, which also keeps its claims, so a claim written through one port is read back through another, and no test reaches GitHub.
 * @param fake the fake GitHub from `ghFor`, whose code host and claims it shares
 */
export const claiming = (fake: ReturnType<typeof ghFor>) => ({ codeHost: fake.codeHost, mint: async () => null });

/**
 * GitHub as the reviewer's tests see it: the pull request `pr` describes, held by the code host (the fake) for every read of a pull request, and its head's commit statuses, which its claim
 * operations read and write (a write adds one written now, so a claim written through one port is read back through another). `head` is its commit, `base` the branch it merges into (`baseRefName`), `reviews` its reviews as GitHub lists them, `outside` whether its author is outside the org, `checks` its checks (green by default), `state` its
 * state (open by default), `statuses` its head's commit statuses. A test moves the pull request by changing `pr`: each read holds it as it is then.
 */
export type HeldPull = { head: string; reviews?: unknown[]; outside?: boolean; checks?: unknown[]; state?: string; statuses?: Status[]; unrequiredRed?: string[]; base?: string };
type Reviewed = { author: { login: string }; state: string; commit: { oid: string }; submittedAt: string; body?: string };

export function ghFor(pr: HeldPull) {
  const host = createFakeCodeHost("worker-bot");
  const statuses: Status[] = pr.statuses ?? [];
  const codeHost = heldCodeHost(host, pr, statuses);
  return { pr: { ...pr, statuses }, codeHost };
}

function heldCodeHost(host: ReturnType<typeof createFakeCodeHost>, pr: HeldPull, statuses: Status[]): CodeHost {
  return {
    ...host,
    readPullFeedback: async (url, self, options) => { holdPull(host, pr, url); return host.readPullFeedback(url, self, options); },
    readReviewState: async (url) => { holdPull(host, pr, url); return host.readReviewState(url); },
    peekReviewState: (url) => { holdPull(host, pr, url); return host.peekReviewState!(url); },
    readPullState: async (url) => { holdPull(host, pr, url); return host.readPullState(url); },
    readReviewClaims: async () => ({ entries: claimEntriesOf(statuses) }),
    writeReviewClaim: reviewClaimWriter(statuses),
  };
}

function holdPull(host: ReturnType<typeof createFakeCodeHost>, pr: HeldPull, url: string): void {
  const match = /^https:\/\/github\.com\/([^/]+\/[^/]+)\/pull\/(\d+)/.exec(url);
  if (match === null) return;
  const checks = (pr.checks ?? GREEN) as { conclusion: string | null }[];
  host.seedPull(match[1], Number(match[2]), {
    head: pr.head, state: (pr.state ?? "OPEN").toLowerCase() as "open" | "merged" | "closed", trust: pr.outside === true ? "outside" : "inside", settled: checks.every(({ conclusion }) => conclusion === "SUCCESS"), ...(pr.unrequiredRed === undefined ? {} : { unrequiredRed: pr.unrequiredRed }),
    reviews: ((pr.reviews ?? []) as Reviewed[]).map((r) => ({ author: r.author.login, state: r.state, commit: r.commit.oid, at: Date.parse(r.submittedAt), ...(r.body === undefined ? {} : { body: r.body }) })),
    ...(pr.base === undefined ? {} : { view: { baseRefName: pr.base } }),
  });
}

function reviewClaimWriter(statuses: Status[]): CodeHost["writeReviewClaim"] {
  return async ({ description }) => {
    statuses.push({ id: statuses.length + 1, context: "agent-org/review", created_at: new Date().toISOString(), description });
    return null;
  };
}

/**
 * A port over a green, ready pull request whose head carries `statuses`, and the herdr it prompts: the reviewer's start, as the re-review tests drive it.
 * @param options the pull request's reviews and statuses, and the checks that may stay red
 * @param options.reviews the reviews GitHub lists for the pull request
 * @param options.statuses the commit statuses on its head
 * @param options.unrequiredRed the checks that may be red without blocking, when given
 */
export function startingPort({ reviews = [] as unknown[], statuses = [] as Status[], unrequiredRed }: { reviews?: unknown[]; statuses?: Status[]; unrequiredRed?: string[] } = {}) {
  const herd = herdr(new Map());
  const fake = ghFor({ head: "h1", reviews, statuses, ...(unrequiredRed === undefined ? {} : { unrequiredRed }) });
  const spawned: unknown[] = [];
  const port = atomicReviewerPort({ session: "tickets", instance: "work", run: herd.run, ...claiming(fake),
    spawn: async (order) => { spawned.push(order); return { label: order.session, workspace: "w7", profile: { kind: "codex", model: "m", effort: "e" } }; },
    checkout: async () => ({ path: "/work/pr-7", head: "h1" }) });
  const prompted = (): string => herd.calls.filter((args) => args.includes("prompt")).map((args) => args[args.length - 1]).at(-1) ?? "";
  return { port, spawned, statuses: fake.pr.statuses ?? [], prompted };
}

export const DONE_WHEN = "## Done-when\n\n### Before merge\n\n- the test\n\n### After merge (who runs it)\n\n- the chairman, after 0.9.0";
export const BLOCK_STATUS = (): Status => ({ id: 2, context: "agent-org/review", created_at: at(Date.now() - 30 * 60_000), description: `not-convinced by work at ${at(Date.now() - 30 * 60_000)}` });
export const FIRST_CLAIM = (): Status => ({ id: 1, context: "agent-org/review", created_at: at(Date.now() - 40 * 60_000), description: `claimed by work at ${at(Date.now() - 40 * 60_000)}, lease 60 min` });
export const REPLY = { author: "worker-bot", url: `${PR_URL}#issuecomment-9`, text: "Not a defect in this diff: the live run is after the release." };

/** The heads the verdict tests use: hex, as the door and the verdict parser read them. */
export const H1 = "a1".repeat(20);
export const H2 = "c3".repeat(20);

/**
 * The verdict line a reviewer writes for pull request 7 at `head`, as the door reads it.
 * @param head the commit the verdict is for
 * @param word the verdict word the reviewer writes
 */
export const verdictLine = (head: string, word: string) => `**Review of #7 at \`${head.slice(0, 8)}\`, by reviewer-7: ${word} (CI run 41)**`;

/**
 * An atomic port over a checkout `tree`, whose reviewer is listed as `status`, recording each mint and door run in order.
 * @param tree the checkout the reviewer works in
 * @param options the herdr listing, the token mint and the door run
 * @param options.status the herdr listing: each reviewer's label and its status
 * @param options.mint the token mint, which answers a token or null
 * @param options.door the door run, which takes the file, its arguments and its environment
 */
export function verdictPort(tree: string, { status = new Map([["reviewer-7", "idle"]]), mint = (async () => null) as (path: string) => Promise<string | null>, door = (async () => {}) as DoorRunAsync } = {}) {
  const order: string[] = [];
  const herd = herdr(status);
  const port = atomicReviewerPort({ session: "tickets", instance: "work", run: herd.run, ...claiming(ghFor({ head: "h1" })), heads: new Map([["reviewer-7", "h1"]]),
    checkoutOf: () => tree,
    mint: async (path) => { order.push(`mint ${path}`); return mint(path); },
    door: async (file, args, env) => { order.push("door"); await door(file, args, env); } });
  return { port, herd, order };
}

/**
 * A fresh checkout whose `verdict-7.md` holds `content`: the checkout and the file's path.
 * @param prefix the prefix of the checkout's temporary folder
 * @param content what the verdict file holds
 */
export function verdictTree(prefix: string, content: string): { tree: string; file: string } {
  const tree = tmpDir(prefix);
  const file = join(tree, "verdict-7.md");
  writeFileSync(file, content);
  return { tree, file };
}

/** A herdr that opens workspaces and starts agents, and lists each label in `status` as a workspace. */
export function herdr(status: Map<string, string>) {
  const calls: string[][] = [];
  let next = 0;
  const run = (args: string[]) => {
    calls.push(args);
    if (!args.includes("create")) return herdrReply(args, status);
    next += 1;
    return openedWorkspace(next);
  };
  return { run, calls };
}

function herdrReply(args: string[], status: Map<string, string>): string {
  if (args.includes("agent") && args.includes("list")) return JSON.stringify({ result: { agents: [...status].map(([label]) => ({ name: null, workspace_id: `w${label.replace(/\D/g, "")}`, agent_session: { value: `session-${label}` } })) } });
  if (args.includes("list")) return JSON.stringify({ result: { workspaces: [...status].map(([label, s]) => ({ label, workspace_id: `w${label.replace(/\D/g, "")}`, agent_status: s })) } });
  return JSON.stringify({ type: "ok" });
}

function openedWorkspace(next: number): string {
  return JSON.stringify({ result: { root_pane: { pane_id: `w${next}:p1` }, workspace: { workspace_id: `w${next}` } } });
}

/**
 * The port the board makes: over the real helpers of core, with the board's collaborators these options name.
 * @param options the board's collaborators and the port's seams
 * @param options.session the session the herdr listing is read under
 * @param options.run the herdr call, given its arguments
 * @param options.codeHost the code host the helpers read pull requests from
 * @param options.heads the commit each reviewer was started at
 * @param options.clones the clones the board knows, by name
 * @param options.instance the board's instance name
 * @param options.seams the port's other seams, passed on unchanged
 */
export function atomicReviewerPort({ session, run, codeHost, heads = new Map<string, string>(), clones = {}, instance, ...seams }: PortOptions): ReviewerPort {
  return portOver(reviewingHelpers({ session, run, runAsync: async (args) => run(args), codeHost: () => codeHost, clones, instance, heads }), { reviewDiff: answeredReviewDiff().reviewDiff, ...seams });
}
