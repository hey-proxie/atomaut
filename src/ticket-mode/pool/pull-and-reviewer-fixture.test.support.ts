/** The pull requests, feedback reads, ready and draft runs, publishing and reviewer fakes the watch and sweep tests share. */
import { tmpDir } from "../../lib/tmp-fixture.ts";
import type { Git } from "../worktree-ready/worktree.ts";
import { stackedRepoStandIn } from "./stacked-repo-stand-in.test.support.ts";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { copiedRepository } from "../../lib/copied-repository-fixture.ts";
import { runStatus } from "../board-view/pull-status-and-notes.ts";
import { stackBaseFile, writeStackBase } from "../stacked-pulls/stack-rebase.ts";
import { defaultGit, worktreePath } from "../worktree-ready/worktree.ts";
import { createPool, herdrName, publishDir, ticketDir } from "./pool.ts";
import { approve, queuePublish, pauseQueue } from "../queue/queue-transitions.ts";
import { recordPullHeads } from "../queue/queue-pull-heads.ts";
import { type Queue } from "../queue/queue-entries-and-outcomes.ts";
import type { PoolDeps } from "./pool-context.ts";
import { loadReviewerGate, type ReviewerPort, type ReviewerRef } from "../reviewer-port/reviewer-port.ts";
import type { TicketSource } from "../ticket-source/source.ts";
import type { CodeHost, PullFeedback } from "../../plugins/contracts/code-host.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import { identity, setup, World, approvedPr, spendNoOutcomeFallback, SWEPT_REPO, source, settled } from "./run-setup-fixture.test.support.ts";
import { gitIn } from "./real-git.test.support.ts";
import { feedbackOfDescribed, type Described } from "./pull-feedback-fixture.test.support.ts";

/**
 * Commit `text` to `file` in `cwd` as the test's committer, and return the new head.
 * @param cwd the folder of the repository to commit in
 * @param given the file to write, its text and the commit message
 * @param given.file the file to write, relative to `cwd`
 * @param given.text what the file holds after the commit
 * @param given.message the commit message
 */
const commitTo = (cwd: string, given: { file: string; text: string; message: string }) => {
  const { file, text, message } = given;
  writeFileSync(join(cwd, file), text);
  gitIn(cwd, ["add", file]);
  gitIn(cwd, [...identity, "commit", "-q", "-m", message]);
  return gitIn(cwd, ["rev-parse", "HEAD"]);
};

const BLOCKER = { key: "NBF-1", state: "started", status: "In Progress", branch: "nbf-1-fit", pulls: {} };
export const PULL = { repo: "nbl-ui-netbox", url: "https://github.com/x/nbl-ui-netbox/pull/2" };
/** NBF-2 ended ready for review with its pull request open, which the board resumes on a conflict: a state a stacked run's sweep merges in. */
export const FINISHED_WATCHED = { phase: "finished", outcome: { kind: "ready-pr", prs: [PULL] }, workspace: undefined, finishedAt: 1 };

/**
 * NBF-2 stacked on NBF-1's branch `nbf-1-fit`, in a clone of `nbl-ui-netbox` on a bare origin. Its worktree is on its own branch, with its own commit
 * to `ticket.txt`, and its `stack-base.json` names the commit it was branched at. `setRun` sets the run's fields, and `moveBlocker` commits to the
 * blocker's branch and pushes it, returning the new head. Its repositories are real, so the pool asks the real git unless `git` is given.
 * @param prefix the prefix of the folder the origin and clone are copied to
 * @param git the git the pool runs, the real one by default
 */
export function stackedRun(prefix: string, git: PoolDeps["git"] = defaultGit) {
  const { clone, branchedAt, worktreeRoot, worktree } = stackedRepository(prefix);
  const made = setup(3, ["NBF-2"], { tickets: { worktreeRoot }, clones: { "nbl-ui-netbox": clone }, git });
  writeStackBase(stackBaseFile(made.settings, "NBF-2"), { repo: "nbl-ui-netbox", branch: "nbf-1-fit", sha: branchedAt });
  return { ...made, clone, worktree, branchedAt, setRun: stackedSetRun(made), moveBlocker: moveBlockerOn(clone) };
}

/**
 * {@link stackedRun} over repositories kept in memory, which starts no program.
 * @param around wraps the stand-in's `git`, to act as the pool asks it something
 */
export function stackedRunOverStandIn(around: (git: Git) => Git = (git) => git) {
  const repo = stackedRepoStandIn();
  const folder = tmpDir("ticket-pool-stack-");
  const [clone, worktreeRoot] = [join(folder, "clone"), join(folder, "tickets")];
  const worktree = worktreePath(worktreeRoot, "NBF-2", "nbl-ui-netbox");
  [clone, worktree].forEach((path) => mkdirSync(path, { recursive: true }));
  const made = setup(3, ["NBF-2"], { tickets: { worktreeRoot }, clones: { "nbl-ui-netbox": clone }, git: around(repo.git) });
  writeStackBase(stackBaseFile(made.settings, "NBF-2"), { repo: "nbl-ui-netbox", branch: "nbf-1-fit", sha: repo.branchedAt });
  return { ...made, repo, clone, worktree, branchedAt: repo.branchedAt, setRun: stackedSetRun(made), moveBlocker: repo.moveBlocker };
}

/** The repositories of {@link stackedRun}, built once per file: the origin, the clone with both branches pushed, and NBF-2's worktree. */
export const stackedRepository = copiedRepository("ticket-pool-stack-", (root) => {
  const { clone } = originAndCloneIn(root);
  const branchedAt = blockerBranch(clone);
  const worktreeRoot = join(root, "tickets");
  return { clone, branchedAt, worktreeRoot, worktree: stackWorktree(clone, worktreeRoot) };
});

function blockerBranch(clone: string) {
  gitIn(clone, ["checkout", "-q", "-b", "nbf-1-fit"]);
  commitTo(clone, { file: "blocker.txt", text: "one\n", message: "blocker: first" });
  gitIn(clone, ["push", "-q", "origin", "nbf-1-fit"]);
  return gitIn(clone, ["rev-parse", "HEAD"]);
}

function stackWorktree(clone: string, worktreeRoot: string) {
  const worktree = worktreePath(worktreeRoot, "NBF-2", "nbl-ui-netbox");
  gitIn(clone, ["worktree", "add", "-q", "-b", "nbf-2", worktree, "origin/nbf-1-fit"]);
  commitTo(worktree, { file: "ticket.txt", text: "ours\n", message: "ticket: its work" });
  gitIn(worktree, ["push", "-q", "origin", "HEAD:nbf-2"]);
  return worktree;
}

function stackedSetRun(made: ReturnType<typeof setup>) {
  return (fields: Record<string, unknown>) => made.store.set({ ...made.store.get(), entries: made.store.get().entries.map((e) => (e.ticket.key === "NBF-2"
    ? { ...e, blockers: [BLOCKER], ...fields } : e)) });
}

export function moveBlockerOn(clone: string) {
  return (file: string, text: string) => {
    const head = commitTo(clone, { file: file, text: text, message: `blocker: ${file}` });
    gitIn(clone, ["push", "-q", "origin", "nbf-1-fit"]);
    return head;
  };
}

/**
 * A bare `origin` with `main` pushed, and a clone of it: the real repositories a stacked run is rebased in. Built once per file, and a copy for each call.
 * Its argument is the prefix of the folder the copy is made in.
 */
export const originAndClone: (prefix: string) => { root: string; origin: string; clone: string } = copiedRepository("ticket-pool-origin-", originAndCloneIn);

function originAndCloneIn(root: string) {
  const origin = join(root, "origin.git");
  const clone = join(root, "nbl-ui-netbox");
  gitIn(root, ["init", "-q", "--bare", "-b", "main", origin]);
  gitIn(root, ["clone", "-q", origin, clone]);
  gitIn(clone, [...identity, "commit", "-q", "--allow-empty", "-m", "main"]);
  gitIn(clone, ["push", "-q", "origin", "HEAD:main"]);
  return { root, origin, clone };
}

/** A review run, NBF-1, that ended with no outcome after it was seen working, and parked: its worker waited by ending its turn (NBF-1463). */
export async function parkedReview() {
  const ctx = await approvedRun();
  ctx.status.set(herdrName("NBF-1"), "working");
  await ctx.pool.tick();
  spendNoOutcomeFallback(ctx.store);
  ctx.status.set(herdrName("NBF-1"), "idle");
  await ctx.pool.tick();
  assert.deepEqual([ctx.entry("NBF-1").outcome?.kind, ctx.entry("NBF-1").workspace], ["no-outcome", "w2"], "parked mid-review");
  return ctx;
}

/**
 * A pool whose one run, NBF-1, ended with a draft pull request in a session herdr called `session-t-nbf-1`, then was approved.
 * @param tickets the ticket settings written into the machine's settings file
 * @param given the options of this pool, each one a field below
 * @param given.transcript whether the session's transcript is written
 * @param given.gh the fake GitHub world the code host reads
 * @param given.reviewerPort the reviewer the pool uses
 * @param given.tracker the tracker the pool reads tickets from
 * @param given.now the clock the pool reads
 */
export async function approvedRun(tickets: Record<string, unknown> = {},
  { transcript = true, gh, reviewerPort, tracker, now }: { transcript?: boolean; gh?: World; reviewerPort?: ReviewerPort; tracker?: TicketSource; now?: () => number } = {}) {
  const ctx = setup(1, ["NBF-1"], { tickets: tickets, gh, reviewerPort, source: tracker, now });
  await ctx.pool.tick();
  finishFirstRun(ctx);
  if (transcript) writeTranscript(ctx);
  await ctx.pool.tick();
  approveNbf1(ctx);
  await ctx.pool.tick();
  return { ...ctx, tail: startTail(ctx), dir: ticketDir(ctx.settings, "NBF-1") };
}

function finishFirstRun(ctx: ReturnType<typeof setup>) {
  ctx.status.set(herdrName("NBF-1"), "idle");
  writeApprovedOutcome(ctx);
}

function startTail(ctx: ReturnType<typeof setup>) {
  const start = ctx.fakeHerdr.calls.find((args) => args.includes("start"))!;
  return start.slice(start.indexOf("--") + 1);
}

function writeApprovedOutcome(ctx: ReturnType<typeof setup>) {
  writeFileSync(join(ticketDir(ctx.settings, "NBF-1"), "outcome.json"), JSON.stringify({ kind: "draft-pr", prs: [approvedPr] }));
}

function writeTranscript(ctx: ReturnType<typeof setup>) {
  mkdirSync(join(ctx.root, "transcripts", "-Users-me-work"), { recursive: true });
  writeFileSync(join(ctx.root, "transcripts", "-Users-me-work", "session-t-nbf-1.jsonl"), "{}\n");
}

function approveNbf1(ctx: ReturnType<typeof setup>) {
  ctx.status.delete(herdrName("NBF-1"));
  ctx.store.set(approve(ctx.store.get(), "NBF-1", 200));
  const { calls } = ctx.fakeHerdr;
  calls.length = 0;
}

/** The gate's check on a head, green: a reviewer starts only where the checks have settled green. */
const GATE_GREEN = { name: "gate", status: "COMPLETED", conclusion: "SUCCESS" };
const FB_DEFAULTS = { state: "OPEN", head: "h1", reviews: [] as unknown[], comments: [] as unknown[], checks: [] as unknown[], mergeable: "MERGEABLE",
  mergeStateStatus: "CLEAN", base: "main", files: [] as string[], more: false, body: undefined as string | undefined, reviewDecision: undefined as PullFeedback["reviewDecision"] };
export const feedbackPull = (given: Partial<typeof FB_DEFAULTS> = {}) => {
  const { state, head, reviews, comments, checks, mergeable, mergeStateStatus, base, files, more, body, reviewDecision } = { ...FB_DEFAULTS, ...given };
  return { ...(body === undefined ? {} : { body }), ...(reviewDecision === undefined ? {} : { reviewDecision }), state, headRefOid: head, mergeable, mergeStateStatus, baseRefName: base, files: { pageInfo: { hasNextPage: more, endCursor: more ? "c1" : null }, nodes: files.map((path) => ({ path })) },
    reviews: { nodes: reviews },
    comments: { nodes: comments }, reviewThreads: { nodes: [] }, commits: { nodes: [{ commit: { statusCheckRollup: { contexts: { nodes: checks } } } }] } };
};

/** The pull request read as ready to merge at its head (A11-179): approved there, with no required check red or running, as a watch of a green, approved one records it. */
const READY_HEAD = { head: "1a2b3c4d", approved: true, review: "approved", red: [], pending: [] } as const;
/** `queue` with NBF-1's pull request recorded as ready to merge, so that Publish may tick it. */
export const readRatherReady = (queue: Queue): Queue => recordPullHeads(queue, "NBF-1", { heads: { [approvedPr.url]: READY_HEAD } });
/** Let the tick that a feedback round wakes, which `watchFeedback` does not wait for, start the round. */
export const roundStarted = async () => { for (let i = 0; i < 50; i += 1) await new Promise((resolve) => setImmediate(resolve)); };

/**
 * A red check is rerun before a worker is asked (A11-300): the first watch reruns it, and the next, which reads it red again, starts the round.
 * @param pool the pool that is watched
 */
export async function rerunThenRound(pool: ReturnType<typeof createPool>) {
  await watchRound(pool);
  await watchRound(pool);
}

/**
 * Watches for feedback once, then waits for the round it starts, which must end before the test's directory is removed.
 * @param pool the pool that is watched
 */
export async function watchRound(pool: ReturnType<typeof createPool>) {
  await pool.watchFeedback();
  await roundStarted();
}
/**
 * A round's brief without the line that tells the worker how to say a failure is not its change's (A11-300).
 * @param feedback the round's brief, or nothing
 */
export const briefWithoutAdvice = (feedback: string | undefined): string => (feedback ?? "").split("\n").filter((line) => !line.startsWith("If a check above failed for a reason that is not your change")).join("\n");

export function planFiles(paths: Record<string, string[]>, refuse: (key: string) => void = () => {}): TicketSource {
  return { ...source, download: async (ticket, dir) => {
    refuse(ticket.key);
    const file = join(dir, `${ticket.key}-plan-x.md`);
    writeFileSync(file, `## Paths\n${(paths[ticket.key] ?? []).map((path) => `- \`${path}\``).join("\n")}\n`);
    return [file];
  } };
}

/** NBF-1 finished with a draft pull request, watched with `gh` and not approved: a draft is read for its footprint, and never woken. */
export async function draftRun(gh: World) {
  const ctx = await endedWithPulls(gh, {}, "draft-pr");
  assert.equal(runStatus(ctx.entry("NBF-1")), "awaiting-review");
  return ctx;
}

/** NBF-1 started on `tickets`, then ended on pull requests of `kind` (draft or ready), watched with `gh` and not approved. */
async function endedWithPulls(gh: World, tickets: Record<string, unknown>, kind: "draft-pr" | "ready-pr") {
  const ctx = setup(1, ["NBF-1"], { tickets: tickets, gh });
  await ctx.pool.tick();
  ctx.status.set(herdrName("NBF-1"), "idle");
  writeFileSync(join(ticketDir(ctx.settings, "NBF-1"), "outcome.json"), JSON.stringify({ kind, prs: [approvedPr] }));
  await ctx.pool.tick();
  ctx.status.delete(herdrName("NBF-1"));
  return ctx;
}

/**
 * NBF-1 finished with ready pull requests, on a machine that opens them ready, so no Approve comes and the board watches them.
 * @param gh the fake GitHub world the pull requests are read from
 */
export async function readyPrRun(gh: World) {
  const ctx = await endedWithPulls(gh, { drafts: false }, "ready-pr");
  assert.equal(runStatus(ctx.entry("NBF-1")), "awaiting-review");
  return ctx;
}

export const PUBLISH = { publish: { run: "Run the post-pr-to-slack skill on these pull requests, all in one go: {prs}. Then write {dir}/published.json",
  connectors: ["^mcp__plugin_slack_slack__slack_send_message$"] } };

/** NBF-1 Ready to merge on a machine that publishes, Publish pressed for it, and the publish run started. */
export async function publishing() {
  const ctx = await readyRun(ghFor({}), { tickets: PUBLISH });
  const { pool, store, settings } = ctx;
  store.set(pauseQueue(queuePublish(readRatherReady(store.get()), ["NBF-1"], { now: 300 })));
  ctx.fakeHerdr.calls.length = 0;
  await pool.tick();
  const publish = store.get().publish!;
  return { ...ctx, publish, name: herdrName(`publish-${publish.id}`), pdir: publishDir(settings, publish.id) };
}
/**
 * NBF-1 Ready to merge at 100, its review run ended, watched with `gh`.
 * The round ended `reviewed`; whether GitHub would merge is what a watch reads next (A11-179), so until then the run waits on a read of its pull requests.
 * @param gh the fake GitHub world the run's pull requests are read from
 * @param given the options the call is given, each named below
 * @param given.tickets the ticket settings written into the machine's settings file
 * @param given.reviewerPort the reviewer the pool uses, if one is given
 * @param given.now the clock the pool reads, which reads 100 by default
 */
export async function readyRun(gh: World, given: { tickets?: Record<string, unknown>; reviewerPort?: ReviewerPort; now?: () => number } = {}) {
  const { tickets = {}, reviewerPort, now = () => 100 } = given;
  await loadReviewerGate();
  const ctx = await approvedRun(tickets, { gh, reviewerPort, now });
  ctx.status.set(herdrName("NBF-1"), "idle");
  writeFileSync(join(ctx.dir, "outcome.json"), JSON.stringify({ kind: "reviewed" }));
  await ctx.pool.tick();
  ctx.status.delete(herdrName("NBF-1"));
  assert.deepEqual([ctx.entry("NBF-1").outcome?.kind, runStatus(ctx.entry("NBF-1")), ctx.entry("NBF-1").finishedAt], ["reviewed", "awaiting-review", now()]);
  return ctx;
}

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
  const hold = holdOn(host, described);
  return { codeHost: codeHostOf(host, pulls, { described, hold }), host };
}

function describedIn(pulls: Record<number, unknown>) {
  return (url: string) => pulls[Number(/\/pull\/(\d+)/.exec(url)?.[1])] as Described | undefined;
}

function holdOn(host: ReturnType<typeof createFakeCodeHost>, described: (url: string) => Described | undefined) {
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
    ...(pull.body === undefined ? {} : { body: pull.body }), head: pull.headRefOid, base: pull.baseRefName, state: pull.state.toLowerCase() as "open" | "merged" | "closed", settled: rollup.every((check) => check.conclusion === "SUCCESS"), feedback,
    reviews: pull.reviews.nodes.map((r) => ({ author: r.author?.login ?? "", state: String(r.state), commit: r.commit?.oid ?? "", at: Date.parse(r.submittedAt ?? "") || 0 })),
    replies: pull.comments.nodes.filter((c) => typeof c.body === "string" && c.body !== "").map((c) => ({ author: c.author?.login ?? "", at: Date.parse(c.createdAt ?? "") || 0, url: c.url ?? "", text: c.body! })),
  };
}

function codeHostOf(host: ReturnType<typeof createFakeCodeHost>, pulls: Record<number, unknown>, holds: Holds): CodeHost {
  const { described, hold } = holds;
  return {
    ...host,
    updateBranch: async (url, expectedHead) => (described(url)?.mergeable === "CONFLICTING" || described(url)?.mergeStateStatus === "DIRTY" ? { kind: "refused", reason: "this world's host does not merge into a conflicting pull request" } : host.updateBranch!(url, expectedHead)),
    readPullFeedback: readPullFeedbackOf(host, described, hold),
    readReviewState: async (url) => (hold(url) ? host.readReviewState(url) : null),
    readPullState: async (url) => (hold(url) ? host.readPullState(url) : null),
    openPullUrlsOf: openPullUrlsOf(host, pulls),
  };
}

/** What `ghFor` holds a pull request by: the pull request at a url as it is described, and the hold that seeds it. */
type Holds = { described: (url: string) => Described | undefined; hold: (url: string, feedback?: Partial<PullFeedback>) => boolean };

function readPullFeedbackOf(host: ReturnType<typeof createFakeCodeHost>, described: (url: string) => Described | undefined, hold: (url: string, feedback?: Partial<PullFeedback>) => boolean): CodeHost["readPullFeedback"] {
  return async (url, self, options = {}) => {
    const pull = described(url);
    if (pull === undefined || !hold(url, feedbackOfDescribed(pull, self, options.alsoIgnore ?? []))) {
      host.calls.push(`readPullFeedback ${url}`);
      return null;
    }
    return host.readPullFeedback(url, self, options);
  };
}

function openPullUrlsOf(host: ReturnType<typeof createFakeCodeHost>, pulls: Record<number, unknown>): CodeHost["openPullUrlsOf"] {
  return async (repository) => {
    host.calls.push(`openPullUrlsOf ${repository}`);
    return repository !== SWEPT_REPO ? [] : Object.keys(pulls).filter((number) => (pulls[Number(number)] as Described).state === "OPEN").map((number) => `https://github.com/${SWEPT_REPO}/pull/${number}`);
  };
}


/** The tickets with the reviewer on, for a machine that is not drafts. */
export const REVIEWING = { reviewer: "atomic", drafts: false };

/** The teardown a fake reviewer port does not exercise: nothing is closed, retired or listed. */
export const idleTeardown: Pick<ReviewerPort, "close" | "retire" | "listedPulls"> = { close: async () => ({ state: "gone" }), retire: async () => ({ retired: true, report: null }), listedPulls: async () => [] };

/** The verdict a fake reviewer port does not exercise (A11-83): its reviewer is still working, so nothing is posted, prompted or said. */
export const idleVerdict: Pick<ReviewerPort, "settled" | "verdictFileOf" | "repostVerdict" | "reprompt"> = {
  settled: async () => "working", verdictFileOf: () => null, repostVerdict: async () => ({ posted: true }), reprompt: async () => ({ prompted: true }),
};

/** A reviewer port that records each start and reports none live, so only the pool's own once-per-head memory stops a second start. */
export function fakeReviewer() {
  const starts: ReviewerRef[] = [];
  const port: ReviewerPort = { async start(ref) { starts.push(ref); return { label: "reviewer-7" }; }, live: async () => false, ...idleTeardown, ...idleVerdict };
  return { port, starts };
}

/** NBF-1 Ready to merge with `port` as its reviewer and its pull requests read from `pulls`, after one feedback watch. */
export async function reviewedRun(port: ReviewerPort, pulls: Record<number, unknown>) {
  const ctx = await readyRun(ghFor(pulls), { tickets: REVIEWING, reviewerPort: port });
  await ctx.pool.watchFeedback();
  await roundStarted();
  return ctx;
}

/**
 * NBF-1 Ready to merge, and one watch after it has started its reviewer for h1: `pulls` is read from then on.
 * @param port the reviewer port the pool starts its reviewer through
 * @param pulls the pull requests described by number, read from then on
 */
export async function startedFor(port: ReviewerPort, pulls: Record<number, unknown>) {
  const ctx = await readyRun(ghFor(pulls), { tickets: REVIEWING, reviewerPort: port });
  await watchRound(ctx.pool);
  return ctx;
}

/**
 * Ends the feedback round a watch started: its worker is idle and writes a reviewed outcome, which settles the run Ready to merge again.
 * @param given the pool, the status map and the ticket folder of the run
 * @param given.pool the pool that is ticked
 * @param given.status the state each agent reports, keyed by its herdr name
 * @param given.dir the ticket folder the worker writes its outcome into
 */
export async function finishRound({ pool, status, dir }: { pool: ReturnType<typeof createPool>; status: Map<string, string>; dir: string }) {
  status.set(herdrName("NBF-1"), "idle");
  writeFileSync(join(dir, "outcome.json"), JSON.stringify({ kind: "reviewed" }));
  await pool.tick();
  await settled();
  status.delete(herdrName("NBF-1"));
}
