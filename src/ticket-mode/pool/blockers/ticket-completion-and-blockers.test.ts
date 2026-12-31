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
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { temporaryDirectory } from "../../../lib/temporary-fixture.ts";
import type { TicketSource } from "../../../plugins/contracts/tracker.types.ts";
import { createFakeCodeHost } from "../../../plugins/fakes/code-host.ts";
import { waitNote } from "../../board-view/pull-status-and-notes/waits-text.ts";
import { createSettledPool } from "../../pool-settle/pool-settled-fixture.ts";
import { retry } from "../../queue/person-actions/queue-retry.ts";
import { enqueue, type Queue } from "../../queue/queue-entries-and-outcomes.ts";
import { approve, completableRuns, finish } from "../../queue/queue-transitions.ts";
import { emptyQueue } from "../../queue-store/queue.ts";
import { parseTicketSettings } from "../../settings/settings-parse.ts";
import { eachCaseAsync } from "../fixtures/each-case.test.support.ts";
import { programStandIns } from "../fixtures/program-stand-ins.test.support.ts";
import { blocks, setup } from "../fixtures/run-setup-fixture.test.support.ts";
import { completing, MERGED_PR } from "../fixtures/run-setup-fixture/completing-run.test.support.ts";
import { source, ticket } from "../fixtures/run-setup-fixture/default-tracker.test.support.ts";
import { parseOutcome, ticketDirectory } from "../pool.ts";

test("A11-92: a worker's outcome keeps its partial declaration when it wrote a non-empty one, and a blank one is none", () => {
  const pr = { repo: "r", url: "https://github.com/netboxlabs/nbl-ui-platform-libs/pull/801" };
  assert.deepEqual(parseOutcome(JSON.stringify({ kind: "ready-pr", prs: [pr], partial: " the settings page " })), { kind: "ready-pr", prs: [pr], partial: "the settings page" });
  assert.deepEqual(parseOutcome(JSON.stringify({ kind: "draft-pr", prs: [pr], partial: "  " })), { kind: "draft-pr", prs: [pr] }, "a blank declaration is none");
  assert.deepEqual(parseOutcome(JSON.stringify({ kind: "ready-pr", prs: [pr] })), { kind: "ready-pr", prs: [pr] }, "no declaration, as before");
  assert.deepEqual(parseOutcome(JSON.stringify({ kind: "ready-pr", prs: [pr], partial: "<what remains>" })), { kind: "ready-pr", prs: [pr] }, "the brief's placeholder is none, as pr:open reads it");
});
const OPEN_PR = "https://github.com/netboxlabs/nbl-ui-platform-libs/pull/802";

test("A11-92: a ready pull request that merged while its ticket is still started completes the ticket once, naming the merged pull request", async () => {
  const { pool, calls, entry } = completing({ kind: "ready-pr", prs: [{ repo: "r", url: MERGED_PR }] });
  await pool.refreshTracker();
  assert.equal(calls.length, 1, "completed once");
  assert.equal(calls[0][0], "NBF-1");
  assert.ok(calls[0][1].includes(MERGED_PR), "the comment names the merged pull request");
  assert.equal(entry().closedByBoard, true);
  await pool.refreshTracker();
  assert.equal(calls.length, 1, "not completed again at the next refresh");
});

test("A11-92: a run with two pull requests completes its ticket only when both have settled and one merged", async () => {
  const pair = [{ repo: "r", url: MERGED_PR }, { repo: "s", url: OPEN_PR }];
  const open = completing({ kind: "ready-pr", prs: pair }, { pulls: { [MERGED_PR]: "merged", [OPEN_PR]: "open" } });
  await open.pool.refreshTracker();
  assert.equal(open.calls.length, 0, "the second pull request is still open");
  const closedToo = completing({ kind: "ready-pr", prs: pair }, { pulls: { [MERGED_PR]: "merged", [OPEN_PR]: "closed" } });
  await closedToo.pool.refreshTracker();
  assert.equal(closedToo.calls.length, 1, "both merged");
});

test("A11-92: a source without complete is left to the tracker, and the board completes nothing", async () => {
  const { pool, entry } = completing({ kind: "ready-pr", prs: [{ repo: "r", url: MERGED_PR }] }, { without: "complete" });
  await pool.refreshTracker();
  assert.equal(entry().closedByBoard, undefined, "nothing is marked as the board's");
});

test("A11-92: a team with no completed state is logged and left alone, with its run marked handled so the note is not repeated", async () => {
  const { pool, calls, reads, entry } = completing({ kind: "ready-pr", prs: [{ repo: "r", url: MERGED_PR }] }, { note: "NBF-1's team has no completed state, so it stays in In Progress" });
  await pool.refreshTracker();
  const readsAfterFirst = reads.length;
  await pool.refreshTracker();
  assert.equal(calls.length, 1, "asked once");
  assert.equal(reads.length, readsAfterFirst, "not read again once handled");
  assert.equal(entry().closedByBoard, true);
});

test("A11-92: a reviewed run whose pull request merged completes its ticket the same way", async () => {
  const { pool, calls } = completing({ kind: "reviewed", prs: [{ repo: "r", url: MERGED_PR }] });
  await pool.refreshTracker();
  assert.equal(calls.length, 1);
});

test("A11-92: a run declared partial leaves its ticket open when its pull request merges", async () => {
  const { pool, calls, entry } = completing({ kind: "ready-pr", prs: [{ repo: "r", url: MERGED_PR }], partial: "the settings page" });
  await pool.refreshTracker();
  assert.equal(calls.length, 0);
  assert.equal(entry().closedByBoard, undefined);
});

test("A11-92: a checked run and a run with an open pull request leave their tickets open", async () => {
  const checked = completing({ kind: "checked", reason: "nothing to change" });
  await checked.pool.refreshTracker();
  const open = completing({ kind: "ready-pr", prs: [{ repo: "r", url: MERGED_PR }] }, { pull: "open" });
  await open.pool.refreshTracker();
  assert.deepEqual([checked.calls.length, open.calls.length], [0, 0]);
});

test("A11-153: a draft whose pull request merged completes its ticket as a ready one does, whatever kind the outcome was", async () => {
  const draft = completing({ kind: "draft-pr", prs: [{ repo: "r", url: MERGED_PR }] });
  await draft.pool.refreshTracker();
  assert.equal(draft.calls.length, 1);
  assert.equal(draft.entry().closedByBoard, true);
});

test("A11-92: a ticket the tracker has already finished or canceled is left alone, and is not read again", async () => {
  await eachCaseAsync((["completed", "canceled", "duplicate"]), async (state) => {
    const { pool, calls, reads, entry } = completing({ kind: "ready-pr", prs: [{ repo: "r", url: MERGED_PR }] }, { state });
    await pool.refreshTracker();
    await pool.refreshTracker();
    assert.equal(calls.length, 0, `${state}: no completion`);
    assert.equal(entry().closedByBoard, undefined, state);
    assert.equal(reads.length, 1, `${state}: read once, then settled`);
  });
});

test("A11-92: a completion Linear refuses is logged and tried again at the next refresh, and not recorded as done", async () => {
  const { pool, calls, entry } = completing({ kind: "ready-pr", prs: [{ repo: "r", url: MERGED_PR }] }, { refuse: 1 });
  await pool.refreshTracker();
  assert.equal(entry().closedByBoard, undefined, "not done yet");
  await pool.refreshTracker();
  assert.equal(calls.length, 1);
  assert.equal(entry().closedByBoard, true);
});

test("A11-92: a pull request outcome sets its run's partial declaration, a crash keeps it, and a retry starts a fresh worker without it", () => {
  const pr = { repo: "r", url: MERGED_PR };
  let queue: Queue = finish(enqueue(emptyQueue(2), [ticket("NBF-1")], { choice: { model: "sonnet", effort: "high" }, now: 0 }), "NBF-1", { outcome: { kind: "ready-pr", prs: [pr], partial: "the settings page" }, now: 5 });
  assert.equal(queue.entries[0].partial, "the settings page");
  queue = finish(queue, "NBF-1", { outcome: { kind: "crashed", reason: "r" }, now: 6 });
  assert.equal(queue.entries[0].partial, "the settings page", "a crash says nothing of it, so the run keeps it");
  queue = retry(queue, "NBF-1", { now: 7 });
  assert.equal(queue.entries[0].partial, undefined, "a retry is a fresh worker");
  queue = finish(queue, "NBF-1", { outcome: { kind: "ready-pr", prs: [pr] }, now: 8 });
  assert.equal(queue.entries[0].partial, undefined, "an outcome with no declaration says the pull request completes the ticket");
});

test("A11-92: a review round keeps its run's partial declaration, so its own merge does not complete the ticket", () => {
  const pr = { repo: "r", url: MERGED_PR };
  let queue: Queue = finish(enqueue(emptyQueue(2), [ticket("NBF-1")], { choice: { model: "sonnet", effort: "high" }, now: 0 }), "NBF-1", { outcome: { kind: "draft-pr", prs: [pr], partial: "the settings page" }, now: 5 });
  queue = approve(queue, "NBF-1", 6);
  assert.equal(queue.entries[0].partial, "the settings page", "the review round carries it");
  queue = finish(queue, "NBF-1", { outcome: { kind: "reviewed", prs: [pr] }, now: 7 });
  assert.equal(queue.entries[0].partial, "the settings page", "a reviewed outcome does not say it, so the run keeps it");
  assert.deepEqual(completableRuns({ ...queue, entries: queue.entries.map((entry) => ({ ...entry, pullStates: { [MERGED_PR]: "merged" as const }, trackerState: "started" })) }), []);
});

test("A11-92: the brief names the words the tracker reads a pull request by, and the defaults when the tracker names none", async () => {
  const named = { closing: "Resolves", nonClosing: "Relates" };
  const { pool, settings } = setup({ max: 1, keys: ["NBF-1"], tickets: {}, source: { ...source, keywords: named } });
  await pool.tick();
  const brief = readFileSync(join(ticketDirectory(settings, "NBF-1"), "brief.md"), "utf8");
  assert.ok(brief.includes("names the ticket `Resolves NBF-1` when this pull request completes it"));
  assert.equal(brief.replaceAll("Closes: none", "").includes("Closes"), false);
  const plain = setup({ max: 1, keys: ["NBF-2"] });
  await plain.pool.tick();
  const plainBrief = readFileSync(join(ticketDirectory(plain.settings, "NBF-2"), "brief.md"), "utf8");
  assert.ok(plainBrief.includes("names the ticket `Closes NBF-2` when this pull request completes it"));
});

test("a run waits on its blocker: its blockers are read before anything starts, a later unblocked run starts first, and it starts once the blocker is done", async () => {
  let library = blocks("LIB-1", "started", { status: "In Review" });
  const asked: string[][] = [];
  const tracker: TicketSource = { ...source, blockers: async (keys) => { asked.push([...keys]); return new Map([["NBF-1", [library]]]); } };
  const { pool, entry } = setup({ max: 2, keys: ["NBF-1", "NBF-2"], tickets: {}, source: tracker });
  await pool.tick();
  assert.deepEqual(asked, [["NBF-1", "NBF-2"]], "read once, for both, before either started");
  assert.deepEqual([entry("NBF-1").phase, entry("NBF-2").phase], ["queued", "running"]);
  assert.deepEqual(entry("NBF-2").blockers, [], "a ticket the tracker names no blocker for has none");
  await pool.tick();
  assert.equal(entry("NBF-1").phase, "queued", "still blocked, and not read again on a tick");
  library = blocks("LIB-1", "completed", { status: "Done", pulls: { "https://github.com/x/libs/pull/9": "merged" } });
  await pool.refreshTracker();
  await pool.tick();
  assert.equal(entry("NBF-1").phase, "running");
});

test("A11-154: a run whose blocker's pull request merged starts though the blocker's ticket is still In Progress, and one whose blocker was canceled or is a duplicate starts too (A11-497)", async () => {
  const merged = { "https://github.com/a11ign/agent-org/pull/1800": "merged" as const };
  await eachCaseAsync(([["started", merged], ["canceled", {}], ["duplicate", {}]] as const), async ([state, pulls]) => {
    const tracker: TicketSource = { ...source, blockers: async () => new Map([["NBF-1", [blocks("NBF-0", state, { status: "In Progress", pulls: pulls })]]]) };
    const host = createFakeCodeHost();
    host.seedPull("a11ign/agent-org", 1800, { state: "merged" });
    const { pool, entry, store } = setup({ max: 1, keys: ["NBF-1"], tickets: {}, source: tracker, codeHost: host });
    await pool.tick();
    await pool.refreshTracker();
    await pool.tick();
    assert.equal(entry("NBF-1").phase, "running", `a ${state} blocker holds nothing`);
    assert.equal(waitNote(entry("NBF-1"), store.get().entries), null);
  });
});

test("nothing starts while the tracker cannot say what blocks a run, and a source that cannot say holds nothing back", async () => {
  const down: TicketSource = { ...source, blockers: async () => { throw new Error("Linear answered 503"); } };
  const refused = setup({ max: 2, keys: ["NBF-1"], tickets: {}, source: down });
  await refused.pool.tick();
  assert.equal(refused.entry("NBF-1").phase, "queued");
  assert.equal(refused.entry("NBF-1").blockers, undefined, "asked again on the next tick");
  const unsupported = setup({ max: 2, keys: ["NBF-1"] });
  await unsupported.pool.tick();
  assert.equal(unsupported.entry("NBF-1").phase, "running");
});

test("a run that waited names its blockers and their pull requests in its brief", async () => {
  const pr = "https://github.com/netboxlabs/nbl-ui-platform-libs/pull/800";
  const tracker: TicketSource = { ...source, blockers: async () => new Map([["NBF-1", [blocks("NBF-1944", "completed", { status: "Done", pulls: { [pr]: "merged" } })]]]) };
  const { pool, settings } = setup({ max: 1, keys: ["NBF-1"], tickets: {}, source: tracker });
  await pool.tick();
  const brief = readFileSync(join(ticketDirectory(settings, "NBF-1"), "brief.md"), "utf8");
  assert.match(brief, /## Tickets that blocked this one\n\nThis ticket waited until each of these was done:\n\n- NBF-1944, Done: https:\/\/github\.com\/netboxlabs\/nbl-ui-platform-libs\/pull\/800 \(merged\)/);
  assert.match(brief, /check that the release is out before you rely on it/);
});

test("a source that cannot read states never marks a run completed", async () => {
  const root = temporaryDirectory("ticket-pool-nostates-");
  const settings = parseTicketSettings({ clones: { "nbl-ui-netbox": "/repos/nbl-ui-netbox" }, stateDir: join(root, "state") });
  let queue: Queue = finish(enqueue(emptyQueue(2), [ticket("NBF-1")], { choice: { model: "sonnet", effort: "high" }, now: 0 }), "NBF-1", { outcome: { kind: "draft-pr", prs: [] }, now: 5 });
  const store = { get: () => queue, set: (next: Queue) => { queue = next; } };
  const pool = createSettledPool(store, { settings, source, codeHost: createFakeCodeHost(), ...programStandIns(), hook: { node: "/node", bin: "/b" }, herdr: () => "{}", now: () => 9, load: () => ({ load: 0, cores: 1 }), transcriptsRoot: root, wait: async () => {} });
  await pool.refreshTracker();
  assert.equal(queue.entries[0].trackerState, undefined);
});
