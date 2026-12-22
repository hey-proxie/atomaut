/**
 * Split out of `plugins/atomic-reviewer/port.test.ts` so the test file and its support stay within 500 lines (max-lines burndown).
 * Moved: BLOCK_STATUS, DONE_WHEN, FIRST_CLAIM, GREEN, H1, H2, OWNER, PLUGIN_URL, PR_URL, PortOptions, REPLY, Status, assertNamesDeclarationAndClones, at, atomicReviewerPort, claimEntriesOf, claiming, clonedPort, diffPort, ghFor, herdr, refusalOf, review, startingPort, teardownPort, trustingPort, until, verdictFileIn, verdictLine, verdictPort, verdictTree.
 */
// @ts-check

import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpDir } from "../../src/lib/tmp-fixture.ts";
import { createFakeCodeHost } from "../../src/plugins/fakes/code-host.ts";
import type { CodeHost } from "../../src/plugins/contracts/code-host.ts";
import type { ReviewerPort } from "../../src/plugins/contracts/reviewer.ts";
import { reviewingHelpers } from "../../src/plugins/reviewing-helpers.ts";
import type { DoorRunAsync } from "../../src/plugins/manifest.ts";
import { REPO } from "../../src/project-identity.ts";
import {
  atomicReviewerPort as portOver, type Seams, verdictFileIn as verdictFileOver,
} from "./port.ts";
import { answeredReviewDiff } from "./review-diff.test.support.ts";

export const PR_URL = `https://github.com/${REPO}/pull/7`;

export const at = (ms: number) => new Date(ms).toISOString();

export const refusalOf = (answer: object | null): string => answer !== null && "refusal" in answer && typeof answer.refusal === "string" ? answer.refusal : "";

export /** What a test names of the board and the port's seams, as `atomicReviewerPort` took them before the plugin: `heads`, `clones` and `instance` are the board's. */
type PortOptions = Seams & Readonly<{ session: string; run: (args: string[]) => string; codeHost: CodeHost; heads?: Map<string, string>; clones?: Record<string, string>; instance: string }>;

export /** The verdict file of a checkout, found as the port finds it: with the verdict reader the board hands it. */
const verdictFileIn = (tree: string, number: number, head: string): string | null => verdictFileOver(tree, number, head,
  reviewingHelpers({ session: "tickets", run: () => "", runAsync: async () => "", codeHost: () => createFakeCodeHost(), clones: {}, instance: "work", heads: new Map() }).board().verdict);

export const review = (login: string, state: string, commit: string, ms: number) => ({ author: { login }, state, commit: { oid: commit }, submittedAt: at(ms) });

export const GREEN = [{ name: "gate", status: "COMPLETED", conclusion: "SUCCESS" }];

export /** A commit status as GitHub keeps it on a head: its id, its context, when it was written, and its description. */
type Status = { id: number; context: string; created_at: string; description: string };

export /** The claim entries among a pull request's head `statuses`, in the order they were written. */
const claimEntriesOf = (statuses: readonly Status[]) =>
  statuses.filter((status) => status.context === "agent-org/review").map((status) => ({ id: status.id, description: status.description, created: Date.parse(status.created_at) }));

export /** The code host a port is given, which also keeps its claims, so a claim written through one port is read back through another, and no test reaches GitHub. */
const claiming = (fake: ReturnType<typeof ghFor>) => ({ codeHost: fake.codeHost, mint: async () => null });

export /**
 * GitHub as the reviewer's tests see it: the pull request `pr` describes, held by the code host (the fake) for every read of a pull request, and its head's commit statuses, which its claim
 * operations read and write (a write adds one written now, so a claim written through one port is read back through another). `head` is its commit, `base` the branch it merges into (`baseRefName`), `reviews` its reviews as GitHub lists them, `outside` whether its author is outside the org, `checks` its checks (green by default), `state` its
 * state (open by default), `statuses` its head's commit statuses. A test moves the pull request by changing `pr`: each read holds it as it is then.
 */
function ghFor(pr: { head: string; reviews?: unknown[]; outside?: boolean; checks?: unknown[]; state?: string; statuses?: Status[]; unrequiredRed?: string[]; base?: string }) {
  const host = createFakeCodeHost("worker-bot");
  const statuses: Status[] = pr.statuses ?? [];
  type Reviewed = { author: { login: string }; state: string; commit: { oid: string }; submittedAt: string; body?: string };
  const hold = (url: string): void => {
    const match = /^https:\/\/github\.com\/([^/]+\/[^/]+)\/pull\/(\d+)/.exec(url);
    if (match === null) return;
    const checks = (pr.checks ?? GREEN) as { conclusion: string | null }[];
    host.seedPull(match[1], Number(match[2]), {
      head: pr.head, state: (pr.state ?? "OPEN").toLowerCase() as "open" | "merged" | "closed", trust: pr.outside === true ? "outside" : "inside", settled: checks.every(({ conclusion }) => conclusion === "SUCCESS"), ...(pr.unrequiredRed === undefined ? {} : { unrequiredRed: pr.unrequiredRed }),
      reviews: ((pr.reviews ?? []) as Reviewed[]).map((r) => ({ author: r.author.login, state: r.state, commit: r.commit.oid, at: Date.parse(r.submittedAt), ...(r.body === undefined ? {} : { body: r.body }) })),
      ...(pr.base === undefined ? {} : { view: { baseRefName: pr.base } }),
    });
  };
  const codeHost: CodeHost = {
    ...host,
    readPullFeedback: async (url, self, alsoIgnore) => { hold(url); return host.readPullFeedback(url, self, alsoIgnore); },
    readReviewState: async (url) => { hold(url); return host.readReviewState(url); },
    peekReviewState: (url) => { hold(url); return host.peekReviewState!(url); },
    readPullState: async (url) => { hold(url); return host.readPullState(url); },
    readReviewClaims: async () => ({ entries: claimEntriesOf(statuses) }),
    writeReviewClaim: async ({ description }) => {
      statuses.push({ id: statuses.length + 1, context: "agent-org/review", created_at: new Date().toISOString(), description });
      return null;
    },
  };
  return { pr: { ...pr, statuses }, codeHost };
}

export /** A port over a green pull request into `base` (none when undefined), whose diff is `reviewDiff`, the herdr it prompts and what it spawned: the start and reprompt the A11-375 tests drive. */
function diffPort({ base, reviewDiff }: { base: string | undefined; reviewDiff: Seams["reviewDiff"] }) {
  const herd = herdr(new Map());
  const spawned: string[] = [];
  const port = atomicReviewerPort({ session: "tickets", instance: "work", run: herd.run, ...claiming(ghFor({ head: "h1", ...(base === undefined ? {} : { base }) })),
    spawn: async (order) => { spawned.push(order.session); return { label: order.session, workspace: "w7", profile: { kind: "codex", model: "m", effort: "e" } }; },
    checkout: async () => ({ path: "/work/pr-7", head: "h1" }), reviewDiff });
  const prompts = (): string[] => herd.calls.filter((args) => args.includes("prompt")).map((args) => args[args.length - 1]);
  return { port, spawned, prompts };
}

export /** A port over a green, ready pull request whose head carries `statuses`, and the herdr it prompts: the reviewer's start, as the re-review tests drive it. */
function startingPort({ reviews = [] as unknown[], statuses = [] as Status[], unrequiredRed }: { reviews?: unknown[]; statuses?: Status[]; unrequiredRed?: string[] } = {}) {
  const herd = herdr(new Map());
  const fake = ghFor({ head: "h1", reviews, statuses, ...(unrequiredRed === undefined ? {} : { unrequiredRed }) });
  const spawned: unknown[] = [];
  const port = atomicReviewerPort({ session: "tickets", instance: "work", run: herd.run, ...claiming(fake),
    spawn: async (order) => { spawned.push(order); return { label: order.session, workspace: "w7", profile: { kind: "codex", model: "m", effort: "e" } }; },
    checkout: async () => ({ path: "/work/pr-7", head: "h1" }) });
  const prompted = (): string => herd.calls.filter((args) => args.includes("prompt")).map((args) => args[args.length - 1]).at(-1) ?? "";
  return { port, spawned, statuses: fake.pr.statuses ?? [], prompted };
}

export /** A herdr that opens workspaces and starts agents, and lists each label in `status` as a workspace. */
function herdr(status: Map<string, string>) {
  const calls: string[][] = [];
  let next = 0;
  const run = (args: string[]) => {
    calls.push(args);
    if (args.includes("create")) {
      next += 1;
      return JSON.stringify({ result: { root_pane: { pane_id: `w${next}:p1` }, workspace: { workspace_id: `w${next}` } } });
    }
    if (args.includes("agent") && args.includes("list")) return JSON.stringify({ result: { agents: [...status].map(([label]) => ({ name: null, workspace_id: `w${label.replace(/\D/g, "")}`, agent_session: { value: `session-${label}` } })) } });
    if (args.includes("list")) return JSON.stringify({ result: { workspaces: [...status].map(([label, s]) => ({ label, workspace_id: `w${label.replace(/\D/g, "")}`, agent_status: s })) } });
    return JSON.stringify({ type: "ok" });
  };
  return { run, calls };
}

export /** The port the board makes: over the real helpers of core, with the board's collaborators these options name. */
function atomicReviewerPort({ session, run, codeHost, heads = new Map<string, string>(), clones = {}, instance, ...seams }: PortOptions): ReviewerPort {
  return portOver(reviewingHelpers({ session, run, runAsync: async (args) => run(args), codeHost: () => codeHost, clones, instance, heads }), { reviewDiff: answeredReviewDiff().reviewDiff, ...seams });
}

export const DONE_WHEN = "## Done-when\n\n### Before merge\n\n- the test\n\n### After merge (who runs it)\n\n- the chairman, after 0.9.0";

export const BLOCK_STATUS = (): Status => ({ id: 2, context: "agent-org/review", created_at: at(Date.now() - 30 * 60_000), description: `not-convinced by work at ${at(Date.now() - 30 * 60_000)}` });

export const FIRST_CLAIM = (): Status => ({ id: 1, context: "agent-org/review", created_at: at(Date.now() - 40 * 60_000), description: `claimed by work at ${at(Date.now() - 40 * 60_000)}, lease 60 min` });

export const REPLY = { author: "worker-bot", url: `${PR_URL}#issuecomment-9`, text: "Not a defect in this diff: the live run is after the release." };

export /** Lets the event loop run until `done` holds, so a test waits for a start to reach the step it is held at without a timer. */
async function until(done: () => boolean): Promise<void> {
  for (let turn = 0; turn < 1_000 && !done(); turn += 1) await new Promise<void>((resolve) => setImmediate(resolve));
  assert.ok(done(), "the start reached the step it is held at");
}

export /**
 * A port over a herdr that lists `status`, for the close and the teardown. Its checkout's uncommitted paths are `paths`, or the read fails, and its
 * removal answers `removal`; nothing is removed and no git runs. `events` names each close, each git read and each removal, in the order they happen.
 */
function teardownPort(status: Map<string, string>, { paths = [] as string[], pathsFail = false, removal = null as string | null } = {}) {
  const herd = herdr(status);
  const events: string[] = [];
  const removed: { pr: number; session: string; key: string }[] = [];
  const heads = new Map([["reviewer-7", "h1"]]);
  const port = atomicReviewerPort({ session: "tickets", instance: "work", run: (args) => { if (args.includes("close")) events.push("close"); return herd.run(args); },
    ...claiming(ghFor({ head: "h1" })), heads, exists: () => true,
    uncommittedPaths: async () => { events.push("read"); if (pathsFail) throw new Error("fatal: not a git repository"); return paths; },
    removeCheckout: async ({ pr, session, key }) => { events.push("removed"); removed.push({ pr, session: String(session), key: String(key) }); return removal; } });
  return { port, herd, events, removed, heads };
}

export /** The heads the verdict tests use: hex, as the door and the verdict parser read them. */
const H1 = "a1".repeat(20);

export const H2 = "c3".repeat(20);

export /** The verdict line a reviewer writes for pull request 7 at `head`, as the door reads it. */
const verdictLine = (head: string, word: string) => `**Review of #7 at \`${head.slice(0, 8)}\`, by reviewer-7: ${word} (CI run 41)**`;

export /** An atomic port over a checkout `tree`, whose reviewer is listed as `status`, recording each mint and door run in order. */
function verdictPort(tree: string, { status = new Map([["reviewer-7", "idle"]]), mint = (async () => null) as (path: string) => Promise<string | null>, door = (async () => {}) as DoorRunAsync } = {}) {
  const order: string[] = [];
  const herd = herdr(status);
  const port = atomicReviewerPort({ session: "tickets", instance: "work", run: herd.run, ...claiming(ghFor({ head: "h1" })), heads: new Map([["reviewer-7", "h1"]]),
    checkoutOf: () => tree,
    mint: async (path) => { order.push(`mint ${path}`); return mint(path); },
    door: async (file, args, env) => { order.push("door"); await door(file, args, env); } });
  return { port, herd, order };
}

export /** A fresh checkout whose `verdict-7.md` holds `content`: the checkout and the file's path. */
function verdictTree(prefix: string, content: string): { tree: string; file: string } {
  const tree = tmpDir(prefix);
  const file = join(tree, "verdict-7.md");
  writeFileSync(file, content);
  return { tree, file };
}

export /** A repository this host clones and the project does not declare, under the primary's owner: the atomic reviewer takes its pull requests. */
const OWNER = REPO.split("/")[0];

export const PLUGIN_URL = `https://github.com/${OWNER}/plugin/pull/7`;

export /** An atomic port whose only clone is `plugin`, recording each checkout and each spawn; herdr lists `listed`. */
function clonedPort(listed: Map<string, string>, clones: Record<string, string> = { plugin: "/repos/plugin" }) {
  const herd = herdr(listed);
  const checkouts: object[] = [];
  const spawned: { options: object; env: unknown; cwd: unknown }[] = [];
  const port = atomicReviewerPort({ session: "tickets", instance: "work", run: herd.run, ...claiming(ghFor({ head: "h1" })), clones,
    checkout: async (args) => { checkouts.push(args); return { path: "/work/pr-7", head: "h1" }; },
    spawn: async (order, _agents, options) => { spawned.push({ options, env: options.env, cwd: options.cwd }); return { label: order.session, workspace: "w7", profile: { kind: "codex", model: "m", effort: "e" } }; } });
  return { port, herd, checkouts, spawned };
}

export /** Asserts that the `refusal` of the pull request `pr` names the project's declaration and the host's clones. */
function assertNamesDeclarationAndClones(refusal: string, pr: string): void {
  assert.match(refusal, /project\.json/, `${pr} names the project's declaration`);
  assert.match(refusal, /host\.json/, `${pr} names the host's clones`);
}

export /** A port whose Codex trust is `answer` for the root `rootOf` finds, with the order in which the trust, the claim and the spawn happened. */
function trustingPort({ root = "/repos/alpha" as string | null, answer }: { root?: string | null; answer: (root: string) => import("./codex-trust.ts").Ensured }) {
  const herd = herdr(new Map());
  const fake = ghFor({ head: "h1" });
  const events: string[] = [];
  const logged: string[] = [];
  const asked: string[] = [];
  const port = atomicReviewerPort({ session: "tickets", instance: "work", run: herd.run, ...claiming(fake),
    spawn: async (order) => { events.push(`spawn (${fake.pr.statuses?.length ?? 0} claim statuses)`); return { label: order.session, workspace: "w7", profile: { kind: "codex", model: "m", effort: "e" } }; },
    checkout: async () => ({ path: "/work/pr-7", head: "h1" }),
    codexTrust: { rootOf: async (tree) => { asked.push(tree); return root; }, ensure: (found) => { events.push(`trust ${found} (${fake.pr.statuses?.length ?? 0} claim statuses)`); return answer(found); }, log: (line) => logged.push(line) } });
  return { port, events, logged, asked, herd, statuses: () => fake.pr.statuses ?? [] };
}
