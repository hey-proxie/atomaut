/**
 * Split out of `src/ticket-mode/server.test.ts` (part 4) so each test file stays within 500 lines (max-lines burndown).
 * Hooks and setup from the original file are repeated here so this part keeps its isolation.
 */
// @ts-check

import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { claimantOf } from "./settings.ts";
import { logOf } from "./queue/run-log.ts";
import {
  dependencyUpdatesOf, FEEDBACK_MS, idleBlockersOf, REVIEW_START_MS, retroOf,
  startFeedbackSweeps, type BoardDeps,
} from "./server.ts";
import { DEPENDENCY_PULL_AUTHOR } from "../plugins/contracts/code-host.ts";
import type { Ticket, TicketSource } from "./source.ts";
import { createFakeTracker } from "../plugins/fakes/tracker.ts";
import { createFakeCodeHost } from "../plugins/fakes/code-host.ts";

import {
  FRESH_BLOCKS, KEY, WRITER, actOn, board, creating, entryOf, inProgress, opened, pluginsBoard,
  readPlugins, refusalOf, saidBy, saidWhileRunning, scheduledWith, ticket,
} from "./server.test.support.ts";
import type { PluginsView } from "./server.test.support.ts";

test("A11-163: GET /api/plugins answers every concern in order with each plugin's name, version, contract and state, from the block that names it", async () => {
  const served = pluginsBoard(FRESH_BLOCKS);
  const [status, view] = await served.api("GET", "/api/plugins", {}) as [number, PluginsView];
  assert.equal(status, 200);
  assert.deepEqual(view.concerns.map(({ concern }) => concern), ["tracker", "codeHost", "publisher", "reviewer", "exposure", "messaging"]);
  assert.deepEqual(["linear", "github", "tailscale", "local", "slack"].map((name) => { const e = entryOf(view, name); return [name, e.version, e.contract, e.state]; }),
    [["linear", "v1.2.3", "1.14", "enabled"], ["github", "v1.2.3", "4.14", "enabled"], ["tailscale", "v1.2.3", "1.2", "enabled"], ["local", "v1.2.3", "1.1", "not installed"], ["slack", "v1.2.3", "1.1", "not installed"]]);
  assert.equal(view.concerns.find(({ concern }) => concern === "publisher")?.empty?.text, "None");
  assert.deepEqual(Object.keys(view.bases).sort(), ["host.json"], "this machine declares no project, so only the host file has a base");
  assert.equal(view.note, null);
  assert.doesNotMatch(JSON.stringify(view), /lin_api_|BEGIN .*PRIVATE KEY/, "no secret is in the answer, only the commands that set one");
});

test("A11-163: the Plugins call does not wait on the rest of the page: /api/settings answers while the plugins are still loading, and fails alone", async () => {
  const served = pluginsBoard(FRESH_BLOCKS);
  let release: () => void = () => undefined;
  const gate = new Promise<void>((done) => { release = done; });
  const stuck = board(4747, {}, { hostPath: served.hostPath, plugins: { ...served.plugins, load: async () => { await gate; return { loaded: [], unbuilt: [], refusals: [] }; } } });
  const pending = stuck.api("GET", "/api/plugins", {});
  const [status] = await stuck.api("GET", "/api/settings", {}) as [number, unknown];
  assert.equal(status, 200, "the settings are read while the plugins are not");
  release();
  assert.equal((await pending)[0], 200);
  const broken = board(4747, {}, { hostPath: served.hostPath, plugins: { ...served.plugins, load: async () => { throw new Error("loader down"); } } });
  await assert.rejects(broken.api("GET", "/api/plugins", {}), /loader down/);
  assert.equal((await broken.api("GET", "/api/settings", {}))[0], 200, "a failed Plugins call leaves the settings readable");
});

test("A11-163: Disable and Enable round trip through the host file, keep the person's notes, and say the change is in force when the board restarts", async () => {
  const served = pluginsBoard(FRESH_BLOCKS);
  const view = await readPlugins(served);
  const [status, off] = await actOn(served, { action: "disable", name: "tailscale", base: view.bases["host.json"] });
  assert.equal(status, 200);
  assert.match(off.said, /^disabled tailscale: the board is served on loopback only, and its settings are kept for `enable`$/);
  assert.match(off.inForce.join(" "), /^in force after the instance, the page and the terminal restart/, "the exposure says what must restart");
  assert.equal(JSON.parse(readFileSync(served.hostPath, "utf8")).tickets.providers.exposure.enabled, false);
  assert.equal(JSON.parse(readFileSync(served.hostPath, "utf8")).tickets.providers.exposure.port, 5000, "its settings are kept");
  assert.ok(existsSync(`${served.hostPath}.bak`), "the file before the change is kept beside it");
  assert.deepEqual(served.released, ["tailscale"], "the plugin was released while it was still the enabled one");
  const after = await readPlugins(served);
  assert.equal(entryOf(after, "tailscale").state, "disabled");
  const [, on] = await actOn(served, { action: "enable", name: "tailscale", base: after.bases["host.json"] });
  assert.match(on.said, /^enabled tailscale/);
  assert.equal(JSON.parse(readFileSync(served.hostPath, "utf8")).tickets.providers.exposure.enabled, true);
});

test("A11-161: the Settings page lists slack and atomic with their folders and states, and Disable and Enable of each round trip through the host file, with the settings kept: no core change", async () => {
  const publish = { provider: "slack", run: "post {prs} into {dir}", connectors: ["^mcp__chat__send"] };
  const served = pluginsBoard({ ...FRESH_BLOCKS, publish, reviewer: { provider: "atomic" } });
  const view = await readPlugins(served);
  assert.deepEqual(["slack", "atomic"].map((name) => { const e = entryOf(view, name); return [name, e.where, e.contract, e.state]; }),
    [["slack", "plugins/slack", "1.1", "enabled"], ["atomic", "plugins/atomic-reviewer", "2.4", "enabled"]]);
  const hostBlock = (block: string) => JSON.parse(readFileSync(served.hostPath, "utf8")).tickets.providers[block];
  const off = await saidBy(served, { action: "disable", name: "slack", base: view.bases["host.json"] });
  assert.match(off, /^disabled slack: the board publishes nothing, and its settings are kept for `enable`$/);
  assert.deepEqual(hostBlock("publish"), { ...publish, enabled: false }, "disabled, with its run and connectors kept");
  const after = await readPlugins(served);
  assert.equal(entryOf(after, "slack").state, "disabled");
  assert.match(await saidBy(served, { action: "enable", name: "slack", base: after.bases["host.json"] }), /^enabled slack: it is the publisher again, with the settings it kept$/);
  assert.deepEqual(hostBlock("publish"), { ...publish, enabled: true });
  const reviewer = await readPlugins(served);
  assert.match(await saidBy(served, { action: "disable", name: "atomic", base: reviewer.bases["host.json"] }), /^disabled atomic: the board starts no reviewer, and its settings are kept for `enable`$/);
  assert.deepEqual(hostBlock("reviewer"), { provider: "atomic", enabled: false });
  assert.equal(entryOf(await readPlugins(served), "atomic").state, "disabled");
});

test("A11-163: disabling the only tracker is refused with the CLI's sentence naming it, and nothing is written", async () => {
  const served = pluginsBoard(FRESH_BLOCKS);
  const before = readFileSync(served.hostPath, "utf8");
  const view = await readPlugins(served);
  const refused = await refusalOf(served, { action: "disable", name: "linear", base: view.bases["host.json"] });
  assert.equal(refused, "linear is the only tracker, and exactly one tracker must be enabled: it cannot be disabled");
  assert.equal(readFileSync(served.hostPath, "utf8"), before);
  assert.equal(existsSync(`${served.hostPath}.bak`), false, "no backup either: nothing was written");
  assert.equal(entryOf(view, "linear").controls.refused.disable, refused, "and the page was told the same sentence beforehand");
});

test("A11-163: Install of a plugin that takes a block another holds is the switch, asks to be confirmed, keeps the settings both declare and releases the plugin it leaves", async () => {
  const { served, view, base } = await opened();
  assert.match(await refusalOf(served, { action: "install", name: "local", base }), /^install local needs the person's confirmation first/);
  assert.equal(JSON.parse(readFileSync(served.hostPath, "utf8")).tickets.providers.exposure.provider, "tailscale", "nothing changed");
  assert.match(entryOf(view, "local").controls.confirm.install ?? "", /^Install local\? It replaces tailscale as the exposure: no setting is lost\.$/);
  assert.match(await saidBy(served, { action: "install", name: "local", base, confirmed: true }), /^switched the exposure from tailscale to local, keeping port/);
  const block = JSON.parse(readFileSync(served.hostPath, "utf8")).tickets.providers.exposure;
  assert.deepEqual([block.provider, block.enabled, block.port], ["local", true, 5000]);
  assert.deepEqual(served.released, ["tailscale"]);
});

test("A11-163: Uninstall is confirmed first, then removes the block so the concern takes its default", async () => {
  const { served, view, base } = await opened();
  assert.match(await refusalOf(served, { action: "uninstall", name: "tailscale", base }), /needs the person's confirmation first/);
  assert.match(entryOf(view, "tailscale").controls.confirm.uninstall ?? "", /^Uninstall tailscale\? Its block is removed, with its settings/);
  assert.match(await saidBy(served, { action: "uninstall", name: "tailscale", base, confirmed: true }), /^uninstalled tailscale: the exposure falls back to its default, local/);
  assert.equal("exposure" in JSON.parse(readFileSync(served.hostPath, "utf8")).tickets.providers, false);
  assert.equal(entryOf(await readPlugins(served), "tailscale").state, "not installed");
});

test("A11-163: an action sent for a file that changed since the page read it is refused, and nothing is written or released", async () => {
  const { served, base } = await opened();
  writeFileSync(served.hostPath, served.text({ ...FRESH_BLOCKS, exposure: { provider: "tailscale", port: 5001 } }));
  const changed = readFileSync(served.hostPath, "utf8");
  assert.equal(await refusalOf(served, { action: "disable", name: "tailscale", base }), "the file changed since you looked: read it again");
  assert.equal(readFileSync(served.hostPath, "utf8"), changed);
  assert.deepEqual(served.released, [], "the plugin was not released for a change that was refused");
});

test("A11-163: an action is refused by name when its words are wrong: an unknown action, a plugin that does not exist, a missing base", async () => {
  const { served, base } = await opened();
  const answer = (body: Record<string, unknown>) => actOn<{ error: string }>(served, body);
  assert.match((await answer({ action: "delete", name: "linear", base }))[1].error, /^action must be one of install, enable, disable, uninstall/);
  assert.match((await answer({ action: "enable", name: "nope", base }))[1].error, /^no plugin is named nope/);
  assert.match((await answer({ action: "enable", name: "tailscale" }))[1].error, /^base must be the hash of the file as you read it/);
  assert.match((await answer({ action: "install", name: "fake-exposure", base }))[1].error, /fake-exposure is an in-memory exposure for core's tests/);
});

test("A11-163: a host file the reader refuses is said in the plugins' answer, which then shows the defaults and carries no settings of the messaging key", async () => {
  const served = pluginsBoard(FRESH_BLOCKS);
  writeFileSync(served.hostPath, JSON.stringify({ clones: {}, tickets: { providers: { tracker: { provider: "jira" } } } }));
  const refusing = await readPlugins(served);
  assert.match(refusing.note ?? "", /^the host file is refused, so the plugins are shown as their defaults: /);
  const pasted = board(4747, {}, { hostPath: served.hostPath, plugins: { ...served.plugins, messaging: { state: async () => ({ provider: "telegram", enabled: true, settings: { pasted: "123:SECRET-TOKEN" } }), checks: async () => [] } } });
  const [, answer] = await pasted.api("GET", "/api/plugins", {}) as [number, PluginsView];
  assert.doesNotMatch(JSON.stringify(answer), /SECRET-TOKEN/, "a key pasted into the messaging key is never sent to the page");
});

test("A11-167: the queue is sent to the page without the copies of the ticket's text the board keeps to tell a change by, and with the change it shows", async () => {
  const served = board();
  await served.api("GET", "/api/tickets", {});
  await served.api("POST", "/api/queue", { keys: ["NBF-1"], model: "sonnet", effort: "high" });
  const read = { updatedAt: "2026-10-21T09:00:00.000Z", hash: "0".repeat(64), description: "The ticket as it was.", readAt: 1 };
  const change = { at: 5, from: "The ticket as it was.", to: "The ticket now." };
  served.store.set({ ...served.store.get(), entries: served.store.get().entries.map((e) => ({ ...e, briefedAgainst: read, plannerRead: read, plannedAgainst: { ...read, files: [], named: [] }, ticketChange: change })) });
  const [, queue] = await served.api("GET", "/api/queue", {}) as [number, { entries: Record<string, unknown>[] }];
  assert.deepEqual([queue.entries[0].briefedAgainst, queue.entries[0].plannedAgainst], [undefined, undefined]);
  assert.equal(queue.entries[0].plannerRead, undefined, "nor the planner's read (HEY-253)");
  const [, page] = await served.api("GET", "/api/queue/NBF-1", {}) as [number, { entry: Record<string, unknown> }];
  assert.equal(page.entry.plannerRead, undefined, "and the run's own page is not sent it either");
  assert.deepEqual(queue.entries[0].ticketChange, change, "the page draws What changed from the change");
  assert.ok(served.store.get().entries[0].briefedAgainst !== undefined, "the board's own copy is kept");
  const more = [change, { ...change, at: 6, to: "The ticket later." }];
  served.store.set({ ...served.store.get(), entries: served.store.get().entries.map((e) => ({ ...e, ticketChanges: more, talkFrom: { ...e, briefedAgainst: read } })) });
  const [, again] = await served.api("GET", "/api/queue", {}) as [number, { entries: { ticketChanges: unknown[]; talkFrom: Record<string, unknown> }[] }];
  assert.deepEqual(again.entries[0].ticketChanges, [more[1]], "only the latest change is drawn");
  assert.equal(again.entries[0].talkFrom.briefedAgainst, undefined, "and a talk session's copy of the run it replaced is sent as that run is");
});

test("A11-261: /api/queue sends each run's CI as figures and where the ticket stands against its budget, and not the workflow runs the board keeps them from", async () => {
  const served = board(4747, { ciBudgetMinutes: 100 });
  await served.api("GET", "/api/tickets", {});
  await served.api("POST", "/api/queue", { keys: ["NBF-1"], model: "sonnet", effort: "high" });
  const job = (labels: string[], minutes: number) => ({ labels, startedAt: "2026-10-25T10:00:00Z", completedAt: new Date(Date.parse("2026-10-25T10:00:00Z") + minutes * 60_000).toISOString() });
  const run = (id: number, jobs: ReturnType<typeof job>[]) => ({ id, headSha: `head-${id}`, createdAt: "2026-10-25T10:00:00Z", status: "completed" as const, jobs });
  const ciSpend = { "NBF-1": { readAt: 1, runs: { 1: run(1, [job(["macos-14"], 6)]), 2: run(2, [job(["ubuntu-latest"], 5), job(["windows-latest"], 10)]) } } };
  served.store.set({ ...served.store.get(), ciSpend, entries: served.store.get().entries.map((entry) => ({ ...entry, ciSince: 0 })) });
  const [, queue] = await served.api("GET", "/api/queue", {}) as [number, { ciSpend?: unknown; entries: { ci?: unknown }[] }];
  assert.deepEqual(queue.entries[0]!.ci, { run: { pushes: 2, jobs: 3, weighted: 85 }, ticket: { pushes: 2, jobs: 3, weighted: 85 }, budget: 100, state: "ok" }, "60 for six macOS minutes, 20 for ten Windows ones, and 5 for the Linux ones");
  assert.equal(queue.ciSpend, undefined, "the workflow runs stay on the board");
  assert.ok(served.store.get().ciSpend !== undefined, "and the board keeps them");
  served.store.set({ ...served.store.get(), ciSpend: { "NBF-1": { ...ciSpend["NBF-1"], runs: { ...ciSpend["NBF-1"].runs, 3: run(3, [job(["macos-14"], 12)]) } } } });
  const [, over] = await served.api("GET", "/api/queue", {}) as [number, { entries: { ci?: { state: string } }[] }];
  assert.equal(over.entries[0]!.ci?.state, "held", "205 weighted minutes of a budget of 100");
  served.store.set({ ...served.store.get(), ciBudget: 1000 });
  const [, live] = await served.api("GET", "/api/queue", {}) as [number, { ciBudget?: number; entries: { ci?: { budget: number; state: string } }[] }];
  assert.deepEqual([live.entries[0]!.ci?.budget, live.entries[0]!.ci?.state, live.ciBudget], [1000, "ok", undefined], "HEY-122: the budget the sweep applied, not the one the board started with");
});

test("A11-255: the dependency sweep is scheduled on the feedback cadence beside the others, and a failure of it is said when it settles, without stopping the rest", async () => {
  assert.equal(scheduledWith({}).length, 5, "without the board's sweep there are five, as before");
  const calls: string[] = [];
  const scheduled = scheduledWith({ dependencyUpdates: () => { calls.push("dependencyUpdates"); return Promise.reject(new Error("the code host is down")); } });
  assert.deepEqual(scheduled.map(({ ms }) => ms), Array(6).fill(FEEDBACK_MS));
  const said = await saidWhileRunning(scheduled[5]!.run);
  assert.deepEqual(calls, ["dependencyUpdates"]);
  assert.deepEqual(said, ["ticket:serve: the dependency updates could not be turned into tickets: the code host is down\n"]);
});

test("A11-255: the board's dependency sweep asks the writer for a major, records it beside the queue, and queues the ticket the run made with the saved choice", async () => {
  const host = createFakeCodeHost();
  host.seedPull("o/r", 9, { body: "https://github.com/x/y/releases/tag/v2.0.0", dependency: { title: "deps: bump @x/y from 1.4.0 to 2.0.0", headRefName: "dependabot/npm_and_yarn/x/y-2.0.0", author: DEPENDENCY_PULL_AUTHOR } });
  const deps = { codeHost: host, repositories: () => ["o/r"] };
  const served = board(4747, WRITER, deps, creating());
  served.store.set({ ...served.store.get(), paused: false });
  const tracker = creating();
  const epicInA11: TicketSource = { ...tracker, read: async (key) => (key === "A11-251" ? { ...ticket(key), team: "A11" } as Ticket : tracker.read(key)) };
  const sweep = dependencyUpdatesOf(served, { settings: { ...served.settings, dependencyEpic: "A11-251" }, source: epicInA11, key: KEY, queuePath: join(served.dir, "queue.json"), choicePath: join(served.dir, "choice.json"), now: () => 7, ...deps });
  await sweep();
  await sweep();
  const [, writing] = await served.api("GET", "/api/writer", {}) as [number, any];
  assert.equal(writing.runs.length, 1, "one request, however often it is swept");
  assert.equal(writing.runs[0].team, "A11", "the request carries the epic's team (A11-267)");
  assert.equal(JSON.parse(readFileSync(join(served.dir, "dependency-tickets.json"), "utf8")).tickets["o/r:@x/y@2"].state, "requested");
  served.store.set({ ...served.store.get(), writers: served.store.get().writers!.map((run) => ({ ...run, phase: "finished" as const, finishedAt: 4, tickets: [{ key: "NBF-101", url: null, inPick: true }] })) });
  await served.api("POST", "/api/choice", { model: "sonnet", effort: "low" });
  await sweep();
  const [, queue] = await served.api("GET", "/api/queue", {}) as [number, any];
  assert.deepEqual(queue.entries.map((entry: any) => [entry.ticket.key, entry.model, entry.effort]), [["NBF-101", "sonnet", "low"]], "queued like one a person adds, on the saved choice");
});

test("A11-347: the idle-blocker sweep is scheduled on the feedback cadence beside the others, and a failure of it is said when it settles, without stopping the rest", async () => {
  assert.equal(scheduledWith({}).length, 5, "without the board's sweep there are five, as before");
  const calls: string[] = [];
  const scheduled = scheduledWith({ idleBlockers: () => { calls.push("idleBlockers"); return Promise.reject(new Error("the tracker is down")); } });
  assert.deepEqual(scheduled.map(({ ms }) => ms), Array(6).fill(FEEDBACK_MS), "on the feedback cadence, a sweep of its own");
  const said = await saidWhileRunning(scheduled[5]!.run);
  assert.deepEqual(calls, ["idleBlockers"]);
  assert.deepEqual(said, ["ticket:serve: the tickets that hold queued runs back with no run could not be completed or queued: the tracker is down\n"]);
});

test("A11-432: the daily retro is scheduled on the feedback cadence beside the others, and a failure of it is said when it settles, without stopping the rest", async () => {
  const scheduled = scheduledWith({ idleBlockers: () => {}, retro: () => Promise.reject(new Error("the outcome log is not JSON")) });
  assert.deepEqual(scheduled.map(({ ms }) => ms), Array(7).fill(FEEDBACK_MS), "on the feedback cadence, a sweep of its own");
  const said = await saidWhileRunning(scheduled[6]!.run);
  assert.deepEqual(said, ["ticket:serve: the daily retro could not write the lessons: the outcome log is not JSON\n"]);
});

test("A11-555: the operator run is scheduled on the feedback cadence after the retro, and a failure of it is said when it settles, without stopping the rest", async () => {
  const scheduled = scheduledWith({ idleBlockers: () => {}, retro: () => {}, operator: () => Promise.reject(new Error("operator-runs.json is not the operator's ledger")) });
  assert.deepEqual(scheduled.map(({ ms }) => ms), Array(8).fill(FEEDBACK_MS), "a sweep of its own on the feedback cadence");
  const said = await saidWhileRunning(scheduled[7]!.run);
  assert.deepEqual(said, ["ticket:serve: the operator run could not read the board or its ledger: operator-runs.json is not the operator's ledger\n"]);
});

test("A11-432: the board's retro sweep does nothing while tickets.lessons is off: no model is asked and no lessons are written", async () => {
  const served = board(4747, { lessons: false });
  await retroOf(served, { settings: served.settings, now: () => 7 } as BoardDeps)();
  assert.equal(existsSync(join(served.settings.stateDir, "tickets", "lessons")), false);
  assert.equal(existsSync(join(served.settings.stateDir, "tickets", "lessons-retro.json")), false);
});

test("A11-347: the board's idle-blocker sweep queues a ticket this instance claimed, on the saved choice, and wakes the pool; the same ticket claimed by nobody is left", async () => {
  const tracker = createFakeTracker([inProgress("NBF-9"), ticket("NBF-2")]);
  const served = board(4747, {}, {}, tracker);
  tracker.setClaimant("NBF-9", claimantOf(served.settings));
  served.queueTickets([ticket("NBF-2")], { model: "sonnet", effort: "high" }, { plan: false });
  served.store.set({ ...served.store.get(), entries: served.store.get().entries.map((e) => ({ ...e, blockers: [{ key: "NBF-9", state: "started", status: "In Progress", pulls: {} }] })) });
  await served.api("POST", "/api/choice", { model: "sonnet", effort: "low" });
  const sweep = idleBlockersOf(served, { settings: served.settings, source: tracker, key: KEY, queuePath: join(served.dir, "queue.json"), choicePath: join(served.dir, "choice.json"), codeHost: createFakeCodeHost(), now: () => 7 } as BoardDeps);
  served.ticks.length = 0;
  tracker.setClaimant("NBF-9", undefined);
  await sweep();
  assert.equal(served.store.get().entries.some((e) => e.ticket.key === "NBF-9"), false, "nobody claimed it: a person is on it");
  tracker.setClaimant("NBF-9", claimantOf(served.settings));
  await sweep();
  await sweep();
  const queued = served.store.get().entries.filter((e) => e.ticket.key === "NBF-9");
  assert.deepEqual(queued.map((e) => [e.phase, e.model, e.effort]), [["queued", "sonnet", "low"]], "queued once, on the saved choice");
  assert.ok(served.ticks.includes("tick"), "and the pool is woken");
});

test("A11-306: the first review of a green head is its own sweep, on a minute, beside the others on the feedback cadence", () => {
  const calls: string[] = [];
  const pool = { watchFeedback: () => {}, releaseReviewers: () => {}, retargetStacked: () => {}, rebaseStacked: async () => {}, reviewNewHeads: () => { calls.push("reviewNewHeads"); }, startGreenReviewers: () => { calls.push("startGreenReviewers"); } };
  const scheduled: { run: () => void; ms: number }[] = [];
  startFeedbackSweeps(pool, (run, ms) => { scheduled.push({ run, ms }); });
  assert.deepEqual(scheduled.map(({ ms }) => ms), [FEEDBACK_MS, FEEDBACK_MS, FEEDBACK_MS, FEEDBACK_MS, FEEDBACK_MS, REVIEW_START_MS], "the full look at reviewers stays on the feedback cadence; the green heads' is the sixth");
  assert.ok(REVIEW_START_MS <= 60_000, "a green head is looked at at least once a minute, so a reviewer starts well within 2 minutes of the checks going green");
  scheduled[5].run();
  assert.deepEqual(calls, ["startGreenReviewers"], "and the sixth is the pool's startGreenReviewers, not reviewNewHeads");
});

test("A11-559: queueTickets marks a run queued with an origin as queued by the board for that reason, and one queued without as a person's", () => {
  const ticketBoard = board();
  ticketBoard.queueTickets([ticket("NBF-1")], { model: "sonnet", effort: "high" }, { plan: true, origin: { by: "board", reason: "idle-fill" } });
  ticketBoard.queueTickets([ticket("NBF-2")], { model: "sonnet", effort: "high" }, { plan: true });
  const queued = (key: string) => logOf(ticketBoard.store.get(), key).find((event) => event.kind === "queued");
  assert.deepEqual(queued("NBF-1"), { at: 7, kind: "queued", model: "sonnet", effort: "high", planFirst: false, by: "board", reason: "idle-fill" });
  assert.deepEqual(queued("NBF-2"), { at: 7, kind: "queued", model: "sonnet", effort: "high", planFirst: false });
});

test("A11-559: queueTickets with an origin leaves the origin off a ticket that was already on the board", () => {
  const ticketBoard = board();
  ticketBoard.queueTickets([ticket("NBF-1")], { model: "opus", effort: "medium" }, { plan: false });
  ticketBoard.queueTickets([ticket("NBF-1")], { model: "opus", effort: "medium" }, { plan: false, origin: { by: "board", reason: "idle-fill" } });
  assert.deepEqual(logOf(ticketBoard.store.get(), "NBF-1").filter((event) => event.kind === "queued").map((event) => (event as { by?: string }).by), [undefined]);
});

test("A11-559: the idle fill is scheduled on the feedback cadence beside the others, and a failure of it is said when it settles", async () => {
  const scheduled = scheduledWith({ idleFill: () => Promise.reject(new Error("the ledger is not JSON")) });
  assert.deepEqual(scheduled.map(({ ms }) => ms), Array(6).fill(FEEDBACK_MS));
  const said = await saidWhileRunning(scheduled[5]!.run);
  assert.deepEqual(said, ["ticket:serve: the idle slots could not be filled from the ready backlog: the ledger is not JSON\n"]);
});

test("A11-559: /api/queue sends the idle fill's count of the day beside its cap, and says it is off when the setting is", async () => {
  const on = board();
  const [, queue] = await on.api("GET", "/api/queue", {}) as [number, any];
  assert.deepEqual(queue.idleFill, { on: true, count: 0, cap: 10 });
  writeFileSync(join(on.dir, "idle-fill.json"), JSON.stringify({ day: new Date().toISOString().slice(0, 10), keys: ["A11-1"] }));
  const off = board(4747, { idleFill: { enabled: false, perDay: 3 } });
  const [, offQueue] = await off.api("GET", "/api/queue", {}) as [number, any];
  assert.deepEqual(offQueue.idleFill, { on: false, count: 0, cap: 3 });
});
