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
import assert from "node:assert/strict";
import { existsSync, mkdirSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { runStatus } from "../../board-view/pull-status-and-notes/status-and-holds.ts";
import { stopVerdict } from "../../hook.ts";
import { type Outcome } from "../../queue/queue-entries-and-outcomes.ts";
import { finish } from "../../queue/queue-transitions.ts";
import { parkedReview } from "../fixtures/pull-and-reviewer-fixture.test.support.ts";
import { feedbackPull, ghFor } from "../fixtures/pull-and-reviewer-fixture/described-pulls.test.support.ts";
import { endedOn, setup } from "../fixtures/run-setup-fixture.test.support.ts";
import { closes } from "../fixtures/run-setup-fixture/herdr-screens-and-calls.test.support.ts";
import { approvedPr } from "../fixtures/run-setup-fixture/pull-urls.test.support.ts";
import { endWith } from "../fixtures/tracker-and-writer-fixture.test.support.ts";
import { herdrName, ticketDirectory } from "../pool.ts";

const EM_DASH = "\u{2014}";

test("a parked review run whose worker wrote reviewed between two looks, never seen working, settles Ready to merge and closes its workspace", async () => {
  const { pool, entry, dir: directory, fakeHerdr, status } = await parkedReview();
  await endWith({ pool, status }, { dir: directory, name: herdrName("NBF-1"), outcome: { kind: "reviewed" } });
  assert.deepEqual(entry("NBF-1").outcome, { kind: "reviewed", prs: [approvedPr] });
  assert.equal(runStatus(entry("NBF-1")), "awaiting-review", "reviewed, and no watch has read the pull requests yet");
  assert.equal(entry("NBF-1").workspace, undefined);
  assert.equal(closes(fakeHerdr, "w2"), 1);
  assert.ok(existsSync(join(directory, "outcome.json")), "the outcome is read where the worker wrote it, not moved aside");
});

test("a parked run stays parked on an outcome file written before it parked, and on the one it parked on", async () => {
  const { pool, entry, dir: directory } = await parkedReview();
  writeFileSync(join(directory, "outcome.json"), JSON.stringify({ kind: "reviewed" }));
  utimesSync(join(directory, "outcome.json"), 0.05, 0.05);
  await pool.tick();
  assert.deepEqual([entry("NBF-1").outcome?.kind, entry("NBF-1").phase], ["no-outcome", "finished"], "a file older than the parking is not the run's new outcome");
  const handed = await endedOn({ kind: "needs-human", reason: "which colour?", escalation: "reserved" });
  await handed.pool.tick();
  assert.deepEqual([handed.entry("NBF-1").outcome, handed.entry("NBF-1").workspace], [{ kind: "needs-human", reason: `reserved to the person ${EM_DASH} which colour?`, escalation: "reserved" }, "w1"], "the outcome it parked on");
});

/** NBF-1 started on a machine that opens ready pull requests, its agent working: nothing has ended yet (A11-118). */
async function workingReadyRun() {
  const context = setup({ max: 1, keys: ["NBF-1"], tickets: { drafts: false }, gh: ghFor({ 1: feedbackPull({}) }) });
  await context.pool.tick();
  context.status.set(herdrName("NBF-1"), "working");
  await context.pool.tick();
  return context;
}

test("A11-118: a pool that reads `pr` for `prs` records the one pull request it names: the stop hook refuses that file, and the pool is the safety net", async () => {
  const context = setup({ max: 1, keys: ["NBF-1"], tickets: { drafts: false }, gh: ghFor({ 1: feedbackPull({}) }) });
  await context.pool.tick();
  context.status.set(herdrName("NBF-1"), "idle");
  writeFileSync(join(ticketDirectory(context.settings, "NBF-1"), "outcome.json"), JSON.stringify({ kind: "ready-pr", pr: approvedPr.url, reason: "the pull request is open" }));
  await context.pool.tick();
  assert.deepEqual(context.entry("NBF-1").outcome, { kind: "ready-pr", prs: [{ repo: "x/nbl-ui-netbox", url: approvedPr.url }] });
  assert.equal(runStatus(context.entry("NBF-1")), "awaiting-review");
});

test("A11-118: a parked run whose outcome file was unreadable, with its agent idle, ends on the corrected file with no Dismiss", async () => {
  const context = await workingReadyRun();
  context.status.set(herdrName("NBF-1"), "idle");
  const file = join(ticketDirectory(context.settings, "NBF-1"), "outcome.json");
  writeFileSync(file, JSON.stringify({ kind: "ready-pr", prs: "one", reason: "the pull request is open" }));
  await context.pool.tick();
  assert.deepEqual([context.entry("NBF-1").phase, context.entry("NBF-1").workspace, context.entry("NBF-1").outcome?.kind], ["finished", "w1", "needs-human"], "parked on the unreadable file");
  assert.equal(runStatus(context.entry("NBF-1")), "needs-you");
  writeFileSync(file, JSON.stringify({ kind: "ready-pr", prs: [approvedPr], reason: "the pull request is open" }));
  await context.pool.tick();
  assert.deepEqual([context.entry("NBF-1").phase, context.entry("NBF-1").workspace, context.entry("NBF-1").outcome], ["finished", undefined, { kind: "ready-pr", prs: [approvedPr] }]);
  assert.equal(runStatus(context.entry("NBF-1")), "awaiting-review");
});

test("A11-118: a finished run with no workspace whose outcome file was unreadable is read again when the file changes; a file that is still wrong changes nothing", async () => {
  const context = setup({ max: 1, keys: ["NBF-1"], tickets: { drafts: false }, gh: ghFor({ 1: feedbackPull({}) }) });
  const unreadable: Outcome = { kind: "needs-human", reason: "the worker's outcome file is not valid: ready-pr prs[0] needs url: a string, you wrote link", unreadable: true };
  context.store.set(finish(context.store.get(), "NBF-1", { outcome: unreadable, now: 100 }));
  const file = join(ticketDirectory(context.settings, "NBF-1"), "outcome.json");
  mkdirSync(ticketDirectory(context.settings, "NBF-1"), { recursive: true });
  writeFileSync(file, JSON.stringify({ kind: "ready-pr", prs: [{ repo: "nbl-ui-netbox", link: approvedPr.url }], reason: "x" }));
  await context.pool.tick();
  assert.deepEqual(context.entry("NBF-1").outcome, unreadable, "the file is still wrong: nothing changes");
  writeFileSync(file, JSON.stringify({ kind: "ready-pr", prs: "one", reason: "x", again: true }));
  await context.pool.tick();
  assert.deepEqual([context.entry("NBF-1").phase, context.entry("NBF-1").outcome], ["finished", unreadable], "still wrong, rewritten: nothing changes either");
  writeFileSync(file, JSON.stringify({ kind: "ready-pr", prs: [approvedPr], reason: "x" }));
  await context.pool.tick();
  assert.deepEqual([context.entry("NBF-1").phase, context.entry("NBF-1").outcome], ["finished", { kind: "ready-pr", prs: [approvedPr] }], "corrected: the run ends on its real outcome");
  assert.equal(runStatus(context.entry("NBF-1")), "awaiting-review");
});

test("A11-118: a worker that writes `pr` for `prs` is refused at its stop naming prs, corrects the file in its turn, and the board shows the pull request awaiting review with no human step", async () => {
  const context = await workingReadyRun();
  const directory = ticketDirectory(context.settings, "NBF-1");
  const file = join(directory, "outcome.json");
  writeFileSync(file, JSON.stringify({ kind: "ready-pr", pr: approvedPr.url, reason: "the pull request is open" }));
  const refused = stopVerdict(directory);
  assert.equal(refused.code, 2, "POSITIVE: the stop is refused");
  assert.match(refused.say[0], /ready-pr needs prs: \[\{repo, url\}\], you wrote pr/, "naming prs");
  writeFileSync(file, JSON.stringify({ kind: "ready-pr", prs: [approvedPr], reason: "the pull request is open" }));
  assert.equal(stopVerdict(directory).code, 0, "CONTROL: the corrected file lets the stop through");
  context.status.set(herdrName("NBF-1"), "idle");
  await context.pool.tick();
  assert.deepEqual(context.entry("NBF-1").outcome, { kind: "ready-pr", prs: [approvedPr] });
  assert.equal(runStatus(context.entry("NBF-1")), "awaiting-review", "the board shows the pull request awaiting review, with no human step");
});

test("a parked run seen working after it wrote a new outcome keeps that outcome, and ends on it once idle", async () => {
  const { pool, entry, dir: directory, status } = await parkedReview();
  writeFileSync(join(directory, "outcome.json"), JSON.stringify({ kind: "reviewed" }));
  status.set(herdrName("NBF-1"), "working");
  await pool.tick();
  assert.equal(entry("NBF-1").phase, "running");
  assert.ok(existsSync(join(directory, "outcome.json")), "not moved aside: it is the run's new outcome");
  status.set(herdrName("NBF-1"), "idle");
  await pool.tick();
  assert.equal(runStatus(entry("NBF-1")), "awaiting-review", "it ended reviewed, and no watch has read its pull requests yet");
});
