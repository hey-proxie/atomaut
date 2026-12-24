/**
 * The host's own programs are named in protected-paths.json, where the hook refuses a worker's write to them.
 * The transcript of a session is found by its session id, not by the project folder it is filed under.
 * A worker mid-turn can wait on a prompt while its pane quotes the trust dialog for its own folder, which a restarted pool could misread.
 * Herdr has a service, and a machine without one spawns the server directly, so the session's server is started with no systemd-run.
 * The stop hook judges an outcome file stale by its time, so a file written before the run parked is refused at a stop.
 * A test holding a blockers read must not wait with `settled()`, since that waits for this very read.
 * The runs a tick starts are listed working, so the extra passes it takes to start them do not read them as gone.
 * The tracker read is what re-reads a waiting run's blockers, so a branch's push is seen on the next read, as on the server's cadence.
 * A pane that cannot be read leaves the idle clock to decide alone: with a shell shown on it the run would be waiting.
 * The stop hook records the question a Grill turn ended with, beside the outcome file the agent did not write.
 */
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- herdr, git, Linear and the clock are all injected; nothing is spawned
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { stopVerdict } from "../hook.ts";
import { runStatus } from "../board-view/pull-status-and-notes.ts";
import { herdrName, ticketDir } from "./pool.ts";
import { finish } from "../queue/queue-transitions.ts";
import { type Outcome } from "../queue/queue-entries-and-outcomes.ts";
import type { PullState, TicketSource } from "../ticket-source/source.ts";
import { originAndClone, ghFor, parkedReview, feedbackPull } from "./pull-and-reviewer-fixture.test.support.ts";
import { source, setup, identity, approvedPr, closes, endedOn } from "./run-setup-fixture.test.support.ts";
import { endWith } from "./tracker-and-writer-fixture.test.support.ts";
import { gitIn } from "./real-git.test.support.ts";
import { defaultGit } from "../worktree-ready/worktree.ts";

test("HEY-184: two tickets of one project run in order over real repositories: the second waits while the first's branch is pushed and while its pull request is open, and starts on the default branch once the first merges", async () => {
  const { root, clone } = originAndClone("ticket-pool-two-tickets-");
  const pullOne = "https://github.com/x/nbl-ui-netbox/pull/1";
  const blockerPulls: Record<string, PullState> = {};
  const tracker: TicketSource = { ...source,
    blockers: async (keys) => new Map(keys.map((key) => [key, key === "NBF-2" ? [{ key: "NBF-1", state: blockerPulls[pullOne] === "merged" ? "completed" : "started", status: "In Progress", branch: "nbf-1", pulls: { ...blockerPulls } }] : []])),
    projectSummaries: async (keys) => new Map(keys.map((key) => [key, "github.com/a11ign/nbl-ui-netbox"])) };
  const github = ghFor({});
  github.host.seedPull("x/nbl-ui-netbox", 1, { head: "nbf-1", base: "main" });
  const { pool, entry, settings, status, store } = setup(2, ["NBF-1", "NBF-2"], { tickets: { drafts: false, worktreeRoot: join(root, "tickets") }, source: tracker, gh: github, clones: { "nbl-ui-netbox": clone }, git: defaultGit });
  await pool.tick();
  assert.deepEqual([entry("NBF-1").phase, entry("NBF-2").phase], ["running", "queued"], "the first starts; the second waits for its branch to be pushed");
  gitIn(clone, ["checkout", "-q", "-b", "nbf-1"]);
  gitIn(clone, [...identity, "commit", "-q", "--allow-empty", "-m", "NBF-1: its work"]);
  gitIn(clone, ["push", "-q", "origin", "nbf-1"]);
  await pool.refreshTracker();
  await pool.tick();
  assert.equal(entry("NBF-2").phase, "queued", "the second does not start on the pushed branch before any pull request exists");
  assert.equal(entry("NBF-2").stackBase, undefined);
  status.set(herdrName("NBF-1"), "idle");
  writeFileSync(join(ticketDir(settings, "NBF-1"), "outcome.json"), JSON.stringify({ kind: "ready-pr", prs: [{ repo: "nbl-ui-netbox", url: pullOne }] }));
  blockerPulls[pullOne] = "open";
  await pool.tick();
  await pool.refreshTracker();
  await pool.tick();
  assert.deepEqual([entry("NBF-1").phase, entry("NBF-2").phase], ["finished", "queued"], "the second waits for the first's pull request to merge");
  assert.equal(runStatus(entry("NBF-2"), store.get().entries), "blocked");
  assert.equal(entry("NBF-2").stackBase, undefined);
  await pool.retargetStacked();
  assert.deepEqual(github.host.retargets, [], "nothing is stacked, so no pull request is retargeted");
  gitIn(clone, ["checkout", "-q", "main"]);
  gitIn(clone, [...identity, "merge", "-q", "--no-ff", "-m", "merge NBF-1", "nbf-1"]);
  gitIn(clone, ["push", "-q", "origin", "main"]);
  github.host.pullAt(pullOne)!.state = "merged";
  blockerPulls[pullOne] = "merged";
  await pool.refreshTracker();
  await pool.tick();
  assert.equal(entry("NBF-2").phase, "running", "once the first has merged, the second starts");
  assert.equal(entry("NBF-2").stackBase, undefined, "stacked on nothing");
  assert.equal(readFileSync(join(ticketDir(settings, "NBF-2"), "brief.md"), "utf8").includes("--from <branch>"), false, "and its brief tells it to branch from nothing");
});

test("a parked review run whose worker wrote reviewed between two looks, never seen working, settles Ready to merge and closes its workspace", async () => {
  const { pool, entry, dir, fakeHerdr, status } = await parkedReview();
  await endWith({ pool, status }, { dir: dir, name: herdrName("NBF-1"), outcome: { kind: "reviewed" } });
  assert.deepEqual(entry("NBF-1").outcome, { kind: "reviewed", prs: [approvedPr] });
  assert.equal(runStatus(entry("NBF-1")), "awaiting-review", "reviewed, and no watch has read the pull requests yet");
  assert.equal(entry("NBF-1").workspace, undefined);
  assert.equal(closes(fakeHerdr, "w2"), 1);
  assert.ok(existsSync(join(dir, "outcome.json")), "the outcome is read where the worker wrote it, not moved aside");
});

test("a parked run stays parked on an outcome file written before it parked, and on the one it parked on", async () => {
  const { pool, entry, dir } = await parkedReview();
  writeFileSync(join(dir, "outcome.json"), JSON.stringify({ kind: "reviewed" }));
  utimesSync(join(dir, "outcome.json"), 0.05, 0.05);
  await pool.tick();
  assert.deepEqual([entry("NBF-1").outcome?.kind, entry("NBF-1").phase], ["no-outcome", "finished"], "a file older than the parking is not the run's new outcome");
  const handed = await endedOn({ kind: "needs-human", reason: "which colour?", escalation: "reserved" });
  await handed.pool.tick();
  assert.deepEqual([handed.entry("NBF-1").outcome, handed.entry("NBF-1").workspace], [{ kind: "needs-human", reason: "reserved to the person \u2014 which colour?", escalation: "reserved" }, "w1"], "the outcome it parked on");
});

/** NBF-1 started on a machine that opens ready pull requests, its agent working: nothing has ended yet (A11-118). */
async function workingReadyRun() {
  const ctx = setup(1, ["NBF-1"], { tickets: { drafts: false }, gh: ghFor({ 1: feedbackPull({}) }) });
  await ctx.pool.tick();
  ctx.status.set(herdrName("NBF-1"), "working");
  await ctx.pool.tick();
  return ctx;
}

test("A11-118: a pool that reads `pr` for `prs` records the one pull request it names: the stop hook refuses that file, and the pool is the safety net", async () => {
  const ctx = setup(1, ["NBF-1"], { tickets: { drafts: false }, gh: ghFor({ 1: feedbackPull({}) }) });
  await ctx.pool.tick();
  ctx.status.set(herdrName("NBF-1"), "idle");
  writeFileSync(join(ticketDir(ctx.settings, "NBF-1"), "outcome.json"), JSON.stringify({ kind: "ready-pr", pr: approvedPr.url, reason: "the pull request is open" }));
  await ctx.pool.tick();
  assert.deepEqual(ctx.entry("NBF-1").outcome, { kind: "ready-pr", prs: [{ repo: "x/nbl-ui-netbox", url: approvedPr.url }] });
  assert.equal(runStatus(ctx.entry("NBF-1")), "awaiting-review");
});

test("A11-118: a parked run whose outcome file was unreadable, with its agent idle, ends on the corrected file with no Dismiss", async () => {
  const ctx = await workingReadyRun();
  ctx.status.set(herdrName("NBF-1"), "idle");
  const file = join(ticketDir(ctx.settings, "NBF-1"), "outcome.json");
  writeFileSync(file, JSON.stringify({ kind: "ready-pr", prs: "one", reason: "the pull request is open" }));
  await ctx.pool.tick();
  assert.deepEqual([ctx.entry("NBF-1").phase, ctx.entry("NBF-1").workspace, ctx.entry("NBF-1").outcome?.kind], ["finished", "w1", "needs-human"], "parked on the unreadable file");
  assert.equal(runStatus(ctx.entry("NBF-1")), "needs-you");
  writeFileSync(file, JSON.stringify({ kind: "ready-pr", prs: [approvedPr], reason: "the pull request is open" }));
  await ctx.pool.tick();
  assert.deepEqual([ctx.entry("NBF-1").phase, ctx.entry("NBF-1").workspace, ctx.entry("NBF-1").outcome], ["finished", undefined, { kind: "ready-pr", prs: [approvedPr] }]);
  assert.equal(runStatus(ctx.entry("NBF-1")), "awaiting-review");
});

test("A11-118: a finished run with no workspace whose outcome file was unreadable is read again when the file changes; a file that is still wrong changes nothing", async () => {
  const ctx = setup(1, ["NBF-1"], { tickets: { drafts: false }, gh: ghFor({ 1: feedbackPull({}) }) });
  const unreadable: Outcome = { kind: "needs-human", reason: "the worker's outcome file is not valid: ready-pr prs[0] needs url: a string, you wrote link", unreadable: true };
  ctx.store.set(finish(ctx.store.get(), "NBF-1", { outcome: unreadable, now: 100 }));
  const file = join(ticketDir(ctx.settings, "NBF-1"), "outcome.json");
  mkdirSync(ticketDir(ctx.settings, "NBF-1"), { recursive: true });
  writeFileSync(file, JSON.stringify({ kind: "ready-pr", prs: [{ repo: "nbl-ui-netbox", link: approvedPr.url }], reason: "x" }));
  await ctx.pool.tick();
  assert.deepEqual(ctx.entry("NBF-1").outcome, unreadable, "the file is still wrong: nothing changes");
  writeFileSync(file, JSON.stringify({ kind: "ready-pr", prs: "one", reason: "x", again: true }));
  await ctx.pool.tick();
  assert.deepEqual([ctx.entry("NBF-1").phase, ctx.entry("NBF-1").outcome], ["finished", unreadable], "still wrong, rewritten: nothing changes either");
  writeFileSync(file, JSON.stringify({ kind: "ready-pr", prs: [approvedPr], reason: "x" }));
  await ctx.pool.tick();
  assert.deepEqual([ctx.entry("NBF-1").phase, ctx.entry("NBF-1").outcome], ["finished", { kind: "ready-pr", prs: [approvedPr] }], "corrected: the run ends on its real outcome");
  assert.equal(runStatus(ctx.entry("NBF-1")), "awaiting-review");
});

test("A11-118: a worker that writes `pr` for `prs` is refused at its stop naming prs, corrects the file in its turn, and the board shows the pull request awaiting review with no human step", async () => {
  const ctx = await workingReadyRun();
  const dir = ticketDir(ctx.settings, "NBF-1");
  const file = join(dir, "outcome.json");
  writeFileSync(file, JSON.stringify({ kind: "ready-pr", pr: approvedPr.url, reason: "the pull request is open" }));
  const refused = stopVerdict(dir);
  assert.equal(refused.code, 2, "POSITIVE: the stop is refused");
  assert.match(refused.say[0], /ready-pr needs prs: \[\{repo, url\}\], you wrote pr/, "naming prs");
  writeFileSync(file, JSON.stringify({ kind: "ready-pr", prs: [approvedPr], reason: "the pull request is open" }));
  assert.equal(stopVerdict(dir).code, 0, "CONTROL: the corrected file lets the stop through");
  ctx.status.set(herdrName("NBF-1"), "idle");
  await ctx.pool.tick();
  assert.deepEqual(ctx.entry("NBF-1").outcome, { kind: "ready-pr", prs: [approvedPr] });
  assert.equal(runStatus(ctx.entry("NBF-1")), "awaiting-review", "the board shows the pull request awaiting review, with no human step");
});

test("a parked run seen working after it wrote a new outcome keeps that outcome, and ends on it once idle", async () => {
  const { pool, entry, dir, status } = await parkedReview();
  writeFileSync(join(dir, "outcome.json"), JSON.stringify({ kind: "reviewed" }));
  status.set(herdrName("NBF-1"), "working");
  await pool.tick();
  assert.equal(entry("NBF-1").phase, "running");
  assert.ok(existsSync(join(dir, "outcome.json")), "not moved aside: it is the run's new outcome");
  status.set(herdrName("NBF-1"), "idle");
  await pool.tick();
  assert.equal(runStatus(entry("NBF-1")), "awaiting-review", "it ended reviewed, and no watch has read its pull requests yet");
});
