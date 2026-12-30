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
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { present } from "../../../lib/present.ts";
import type { TicketSource } from "../../../plugins/contracts/tracker.types.ts";
import type { Ticket } from "../../../plugins/contracts/tracker-records.types.ts";
import { liveRunCount } from "../../queue/live-runs.ts";
import { writerStatus } from "../../queue/queue-entries-and-outcomes.ts";
import { pauseQueue } from "../../queue/queue-transitions.ts";
import { queueWriter } from "../../queue-store/queue.ts";
import { CREATED_FILE } from "../../run-filing/writer/created-tickets.ts";
import { writerFolder } from "../../ticket-source/ticket-paths.ts";
import { eachCaseAsync } from "../fixtures/each-case.test.support.ts";
import { agentIs, setup } from "../fixtures/run-setup-fixture.test.support.ts";
import { source } from "../fixtures/run-setup-fixture/default-tracker.test.support.ts";
import { closes } from "../fixtures/run-setup-fixture/herdr-screens-and-calls.test.support.ts";
import { filesThenEnds, leaveOutcome, recordFiled, recordOf, workingRun, WRITER, WRITER_REQUEST, writerSettled, writing } from "../fixtures/tracker-and-writer-fixture.test.support.ts";
import { ticketOf, trackerOf } from "../fixtures/tracker-and-writer-fixture/board-trackers.test.support.ts";
import type { DenyRule } from "../index.types.ts";
import type { FlakyTracker, LocalSettings, ModelSettings, SessionHooks } from "./grill-and-new-ticket-runs.types.ts";

test("a grill run idle between its questions stays running and holds its slot; it is not failed for going idle, and its tickets are shown when its outcome is written", async () => {
  const fixture = writing({ request: { mode: "grill" }, tickets: WRITER, tracker: trackerOf({ "NBF-1": {} }) });
  const { pool, dir: directory, run, store } = fixture;
  await pool.tick();
  await agentIs(fixture, fixture.name, "working");
  await agentIs(fixture, fixture.name, "idle");
  await writerSettled();
  assert.deepEqual([run().phase, run().failure], ["running", undefined], "POSITIVE CONTROL: idle with no outcome is a question, not a failure");
  assert.equal(liveRunCount(store.get()), 1, "it holds its slot while the person answers");
  recordFiled(directory, ["NBF-1"]);
  leaveOutcome(directory, { kind: "created", created: ["NBF-1"] });
  await pool.tick();
  await writerSettled();
  assert.deepEqual([run().phase, run().failure, run().tickets.map(({ key }) => key)], ["finished", undefined, ["NBF-1"]]);
});

test("a Grill turn that ends in a question and no outcome file is Waiting: its pane and slot stay, and the answer resumes it, and its ticket is shown when it is filed", async () => {
  const fixture = writing({ request: { mode: "grill" }, tickets: WRITER, tracker: trackerOf({ "NBF-1": {} }) });
  const { pool, name, dir: directory, run, store, fakeHerdr } = fixture;
  await pool.tick();
  await agentIs(fixture, name, "working");
  writeFileSync(join(directory, "waiting.json"), JSON.stringify({ question: "Q1: editable or read-only?", at: 100 }));
  await agentIs(fixture, name, "done");
  await writerSettled();
  assert.deepEqual([writerStatus(run()), run().waiting?.question, run().phase, run().failure], ["waiting", "Q1: editable or read-only?", "running", undefined],
    "POSITIVE: a turn that ends in a question is Waiting, not failed");
  assert.equal(run().workspace, "w1", "its workspace stays on the record");
  assert.equal(fakeHerdr.calls.some((commandArguments) => commandArguments.includes("close")), false, "its pane is not closed");
  assert.equal(liveRunCount(store.get()), 1, "it holds its slot while the person answers");
  await agentIs(fixture, name, "idle");
  assert.equal(run().waiting?.question, "Q1: editable or read-only?", "a later idle pass keeps the same question");
  await agentIs(fixture, name, "working");
  assert.deepEqual([writerStatus(run()), run().waiting], ["writing", undefined], "the answer resumes it: the wait is cleared");
  writeFileSync(join(directory, "waiting.json"), JSON.stringify({ question: "Q2: which goal?", at: 200 }));
  await agentIs(fixture, name, "done");
  await writerSettled();
  assert.equal(run().waiting?.question, "Q2: which goal?", "a new question is shown in place of the last");
  await agentIs(fixture, name, "working");
  recordFiled(directory, ["NBF-1"]);
  leaveOutcome(directory, { kind: "created", created: ["NBF-1"] });
  await agentIs(fixture, name, "idle");
  await writerSettled();
  assert.deepEqual([run().phase, run().failure, writerStatus(run())], ["finished", undefined, "done"]);
  assert.deepEqual(run().tickets.map(({ key }) => key), ["NBF-1"], "the ticket is shown when the grill ends");
});

test("a Grill run whose stop hook wrote no question shows the fixed line, and a Grill needs-human outcome is its question, not a failure", async () => {
  const quiet = await workingRun({ mode: "grill" });
  await agentIs(quiet, quiet.name, "done");
  await writerSettled();
  assert.equal(quiet.run().waiting?.question, "Its agent is waiting for you in its terminal.", "no question on file: the fixed line");

  const asks = await workingRun({ id: "w2", mode: "grill" });
  leaveOutcome(asks.dir, { kind: "needs-human", reason: "Which goal does it serve?" });
  await agentIs(asks, asks.name, "idle");
  await writerSettled();
  assert.deepEqual([writerStatus(asks.run()), asks.run().waiting?.question, asks.run().phase, asks.run().failure], ["waiting", "Which goal does it serve?", "running", undefined]);
  assert.equal(existsSync(join(asks.dir, "outcome.json")), false, "the outcome is moved aside, so it is not read again");
  assert.equal(existsSync(join(asks.dir, "asked.json")), true, "and kept beside it");
  assert.equal(readFileSync(join(asks.dir, "waiting.json"), "utf8").includes("Which goal does it serve?"), true, "its question is on file for the board");
  await agentIs(asks, asks.name, "working");
  assert.equal(asks.run().waiting, undefined, "the person answered: the run is no longer waiting");
});

test("a Quick needs-human outcome still ends the run failed, saying why, and a Quick run that goes done with no outcome has stopped", async () => {
  const quick = await workingRun({ id: "w3" });
  leaveOutcome(quick.dir, { kind: "needs-human", reason: "Which goal does it serve?" });
  await agentIs(quick, quick.name, "idle");
  await writerSettled();
  assert.deepEqual([quick.run().phase, quick.run().failure], ["finished", "Which goal does it serve?"]);
  const stopped = await workingRun({ id: "w4" });
  await agentIs(stopped, stopped.name, "done");
  await writerSettled();
  assert.equal(stopped.run().failure, "it stopped without writing an outcome");
});

test("a Grill run that is Waiting fails only when its agent exits, or when nobody answers for 4 hours; a Waiting run is never timed out by its work's limit", async () => {
  const waiting = await workingRun({ id: "w5", mode: "grill" });
  await agentIs(waiting, waiting.name, "done");
  const waitedSince = (since: number) => waiting.store.set({ ...waiting.store.get(), writers: present(waiting.store.get().writers, "the writer runs of the waiting fixture").map((r) => (r.id === "w5" ? { ...r, waiting: { ...present(r.waiting, "the waiting state of the w5 run"), since } } : r)) });
  waitedSince(100 - 4 * 60 * 60_000 + 1);
  await waiting.pool.tick();
  assert.equal(waiting.run().phase, "running", "just inside the answer limit it still waits");
  waitedSince(100 - 4 * 60 * 60_000 - 1);
  await waiting.pool.tick();
  assert.deepEqual([waiting.run().phase, waiting.run().failure], ["finished", "nobody answered its question for 4 hours"]);

  const exited = await workingRun({ id: "w6", mode: "grill" });
  await agentIs(exited, exited.name, "done");
  exited.status.delete(exited.name);
  await exited.pool.tick();
  await exited.pool.tick();
  assert.deepEqual([exited.run().phase, exited.run().failure], ["finished", "its agent exited: its herdr workspace is gone"], "an agent that vanishes fails the run, saying so");

  const answered = await workingRun({ id: "w7", mode: "grill" });
  await agentIs(answered, answered.name, "done");
  setStartedAt(answered, 100 - 5 * 60 * 60_000);
  await agentIs(answered, answered.name, "working");
  assert.deepEqual([answered.run().phase, answered.run().startedAt], ["running", 100], "a run its answer resumes has its working clock from the answer, not from its start");
});

/**
 * Move a writer run's start to `startedAt`, as a test of the limit that counts from it.
 * @param fixture the writer run's setup
 * @param startedAt the time the run is moved to start at, in milliseconds
 */
function setStartedAt(fixture: ReturnType<typeof writing>, startedAt: number): void {
  fixture.store.set({ ...fixture.store.get(), writers: present(fixture.store.get().writers, "the writer runs of the writing fixture").map((r) => (r.id === fixture.run().id ? { ...r, startedAt } : r)) });
}

test("a ticket is filed in each mode by a stubbed writer whose record and outcome agree: the run ends done with the key, and no ticket is queued", async () => {
  await eachCaseAsync((["quick", "grill"] as const), async (mode) => {
    const { pool, status, name, dir: directory, run, store } = writing({ request: { id: `m-${mode}`, mode }, tickets: WRITER, tracker: trackerOf({ "NBF-1": {} }) });
    await pool.tick();
    status.set(name, "working");
    await pool.tick();
    recordFiled(directory, ["NBF-1"]);
    leaveOutcome(directory, { kind: "created", created: ["NBF-1"] });
    await agentIs({ pool, status }, name, "idle");
    await writerSettled();
    assert.deepEqual([run().phase, run().failure, run().tickets.map(({ key }) => key), writerStatus(run())], ["finished", undefined, ["NBF-1"], "done"], `${mode}: the run ends done with the key`);
    assert.equal(store.get().entries.length, 0, `${mode}: no ticket is queued`);
  });
});

test("a grill run's first prompt asks its first question, and its brief names the board's mode, which is not the instruction's", async () => {
  const { pool, dir: directory, fakeHerdr, name } = writing({ request: { mode: "grill" }, tickets: { writer: { run: "Run the a11ign:create-ticket skill for this request: {request}, in {dir}. Mode: {mode}." } } });
  await pool.tick();
  const start = present(fakeHerdr.calls.find((commandArguments) => commandArguments.includes("start") && commandArguments.includes(name)), "the herdr call starting the named grill run");
  assert.ok(start.some((argument) => argument.endsWith("Your first message to me is your first question.")), "the first prompt says the first message is a question");
  const brief = readFileSync(join(directory, "brief.md"), "utf8");
  assert.match(brief, /## The mode\n\nThe board chose this run's mode, and it decides how the run works, whatever the instruction under "What to do" says: `grill`\./);
  assert.match(brief, /Mode: grill\./, "the instruction's {mode} is filled with the board's mode");
  assert.doesNotMatch(brief, /Nobody will answer/);
});

test("A11-159: a new-ticket run is granted the tools of the tracker the host names, and its record hook is matched on that tracker's create tool, not on Linear's", async () => {
  const { pool, dir: directory, run, settings } = writing({ request: {}, tickets: { ...WRITER, providers: { tracker: { provider: "fake-tracker" } } } });
  await pool.tick();
  assert.equal(run().phase, "running");
  const writerRunPath = join(directory, "writer-run");
  assert.deepEqual(JSON.parse(readFileSync(writerRunPath, "utf8")), { mode: "quick", tools: ["mcp__fake__create_ticket", "mcp__fake__prepare_upload", "mcp__fake__attach_upload"] });
  const brief = readFileSync(join(directory, "brief.md"), "utf8");
  assert.match(brief, /create the ticket with `mcp__fake__create_ticket`, with no `id`\. Attach files with `mcp__fake__prepare_upload` and `mcp__fake__attach_upload`/);
  const localSettingsPath = join(writerFolder(settings, "w1"), ".claude", "settings.local.json");
  const sessionSettings = JSON.parse(readFileSync(localSettingsPath, "utf8")) as SessionHooks;
  assert.deepEqual(sessionSettings.hooks.PostToolUse.map(({ matcher }) => matcher), ["mcp__fake__create_ticket"]);
});

test("a new-ticket run that never ends is failed after 30 minutes of running, and a grill run is not timed out before 4 hours", async () => {
  const { pool, status, name, store, run } = writing({ request: { id: "w3" } });
  await pool.tick();
  status.set(name, "working");
  await pool.tick();
  store.set({ ...store.get(), writers: present(store.get().writers, "the writer runs of the new-ticket store").map((r) => (r.id === "w3" ? { ...r, startedAt: 100 - 30 * 60_000 - 1 } : r)) });
  await pool.tick();
  assert.deepEqual([run().phase, run().failure], ["finished", "it did not finish within 30 minutes"]);
  assert.equal(writerStatus(run()), "failed");

  const grill = writing({ request: { id: "w4", mode: "grill" } });
  await grill.pool.tick();
  grill.status.set(grill.name, "working");
  grill.store.set({ ...grill.store.get(), writers: present(grill.store.get().writers, "the writer runs of the grill store").map((r) => (r.id === "w4" ? { ...r, startedAt: 100 - 30 * 60_000 - 1 } : r)) });
  await grill.pool.tick();
  assert.equal(grill.run().phase, "running", "a grill run has longer than the quick limit");
  grill.store.set({ ...grill.store.get(), writers: present(grill.store.get().writers, "the writer runs of the grill store").map((r) => (r.id === "w4" ? { ...r, startedAt: 100 - 4 * 60 * 60_000 - 1 } : r)) });
  await grill.pool.tick();
  assert.deepEqual([grill.run().phase, grill.run().failure], ["finished", "it did not finish within 240 minutes"]);
});

test("a new-ticket run starts on a free slot, with the writer's model, its brief naming the request, and the mark that lets it file its ticket and read the tracker", async () => {
  const { pool, settings, dir: directory, name, fakeHerdr, run } = writing();
  await pool.tick();
  assert.equal(run().phase, "running", "it starts");
  assert.deepEqual([run().workspace, run().pane], ["w1", "w1:p1"]);
  const brief = readFileSync(join(directory, "brief.md"), "utf8");
  assert.match(brief, /for this request: Show the requests a person made, in \//, "the instruction, with the request and the folder filled in");
  assert.match(brief, /> Show the requests a person made/, "the request, quoted");
  assert.match(brief, /- Repository: `nbl-ui-netbox`/, "the choices the form made are requirements");
  const writerRunPath = join(directory, "writer-run");
  assert.deepEqual(JSON.parse(readFileSync(writerRunPath, "utf8")), { mode: "quick", tools: ["mcp__linear__save_issue", "mcp__linear__prepare_attachment_upload", "mcp__linear__create_attachment_from_upload"] },
    "the mark names the run's mode, and the three tools the board grants it, which lets a grill run end its turn");
  const deny = JSON.parse(readFileSync(join(directory, "deny.json"), "utf8")) as DenyRule[];
  assert.ok(deny.some(({ pattern }) => pattern.includes("ticket:worktree")), "a writer changes no repository: the planning refusals apply to it");
  assert.ok(readFileSync(join(directory, "search-roots.json"), "utf8").includes(JSON.stringify(settings.worktreeRoot)), "a writer is given the folders it may not search (HEY-482)");
  const start = present(fakeHerdr.calls.find((commandArguments) => commandArguments.includes("start") && commandArguments.includes(name)), "the herdr call starting the named grill run");
  assert.ok(start.includes("opus") && start.includes("high"), "the writer's default model and effort");
  assert.equal(settings.writer?.model, "opus");
  assert.ok(existsSync(join(settings.stateDir, "tickets", "writer", "w1")));
  const localSettingsPath = join(writerFolder(settings, "w1"), ".claude", "settings.local.json");
  const sessionSettings = JSON.parse(readFileSync(localSettingsPath, "utf8")) as LocalSettings;
  assert.ok("PostToolUse" in sessionSettings.hooks, "its settings record each ticket it files, as the creation returns");
});

test("A11-199: a manual request is placed as given, end to end with the writer stubbed: its choices reach the brief as requirements, and the ticket the stub files is read back with its title, priority and project", async () => {
  const filedTicket = { title: "Show the requests", priority: 4, project: "Board", url: "https://linear.app/x/NBF-1" };
  const fixture = writing({ request: { id: "m1", placement: "manual", form: { project: "Board", repo: "nbl-ui-netbox", priority: "low" } }, tickets: WRITER, tracker: trackerOf({ "NBF-1": filedTicket }) });
  const { dir: directory, run } = fixture;
  assert.deepEqual([run().placement, run().form], ["manual", { project: "Board", repo: "nbl-ui-netbox", priority: "low" }]);
  await filesThenEnds(fixture, { record: recordOf(["NBF-1"]), outcome: { kind: "created", created: ["NBF-1"] }, end: "idle" });
  const brief = readFileSync(join(directory, "brief.md"), "utf8");
  for (const pattern of [
    /Manual placement:\n- Project: Board /,
    /- Repository: `nbl-ui-netbox` /,
    /- Priority: low, number 4 /,
    /Each of the five not listed here is yours to choose from the request\./,
  ]) assert.match(brief, pattern);
  assert.doesNotMatch(brief, /Auto placement:|- Goal:|- Parent:/, "only what the person chose is a requirement");
  assert.deepEqual(run().tickets, [{ key: "NBF-1", url: "https://linear.app/x/NBF-1", inPick: true, title: "Show the requests", priority: 4, project: "Board" }],
    "the Done row's title, priority and project are what the tracker holds");
  assert.deepEqual([run().phase, run().failure], ["finished", undefined]);
});

test("A11-199: an auto request's brief leaves every choice to the writer, and a ticket the tracker could not read back is shown by its key alone", async () => {
  const fixture = writing({ request: { id: "a1", placement: "auto", form: {} }, tickets: WRITER, tracker: trackerOf({}) });
  const { dir: directory, run } = fixture;
  assert.deepEqual([run().placement, run().form], ["auto", {}]);
  await filesThenEnds(fixture, { record: recordOf(["NBF-1"]), outcome: { kind: "created", created: ["NBF-1"] }, end: "idle" });
  assert.match(readFileSync(join(directory, "brief.md"), "utf8"), /Auto placement: choose the project, repository, goal, priority and parent from the request/);
  assert.deepEqual(run().tickets, [{ key: "NBF-1", url: null, inPick: false }], "it has no title, priority or project to show");
  assert.equal(run().failure, "NBF-1 is not in the tracker");
});

/** A tracker whose read of `NBF-1` throws "fetch failed" for the first `fails` reads, then answers with the ticket; `reads` counts them. */
function flakyTracker(fails: number): FlakyTracker {
  let reads = 0;
  const tracker: TicketSource = { ...source, read: async (key) => {
    reads += 1;
    if (reads <= fails) throw new Error("fetch failed");
    return { ...ticketOf(key), url: `https://linear.app/x/${key}` } as Ticket;
  } };
  return { tracker, reads: () => reads };
}

test("A11-361: a ticket the writer filed whose read-back keeps failing is no failure: its card reads Done, naming the key the writer reported", async () => {
  const { tracker, reads } = flakyTracker(Infinity);
  const fixture = writing({ request: { id: "r1", placement: "auto", form: {} }, tickets: WRITER, tracker: tracker });
  await filesThenEnds(fixture, { record: recordOf(["NBF-1"]), outcome: { kind: "created", created: ["NBF-1"] }, end: "idle" });
  const { run } = fixture;
  assert.equal(reads(), 4, "the read-back is tried again with backoff before it gives up: one try and one after each of three waits");
  assert.deepEqual([run().phase, run().failure, writerStatus(run())], ["finished", undefined, "done"]);
  assert.deepEqual(run().tickets, [{ key: "NBF-1", url: null, inPick: false }], "the card names the key the writer reported");
});

test("A11-361: a read-back that fails once and then answers shows the ticket as a link", async () => {
  const { tracker, reads } = flakyTracker(1);
  const fixture = writing({ request: { id: "r2", placement: "auto", form: {} }, tickets: WRITER, tracker: tracker });
  await filesThenEnds(fixture, { record: recordOf(["NBF-1"]), outcome: { kind: "created", created: ["NBF-1"] }, end: "idle" });
  assert.equal(reads(), 2);
  assert.deepEqual([fixture.run().failure, writerStatus(fixture.run())], [undefined, "done"]);
  assert.equal(fixture.run().tickets[0].url, "https://linear.app/x/NBF-1");
});

test("A11-267: a request the board filed carries its team into the brief, and the run that files its ticket ends done: the board shows the card Done with the ticket", async () => {
  const fixture = writing({ request: { id: "d1", placement: "auto", form: {}, team: "OPS" }, tickets: WRITER, tracker: trackerOf({ "OPS-7": { url: "https://linear.app/x/OPS-7" } }) });
  const { dir: directory, run } = fixture;
  assert.equal(run().team, "OPS");
  await filesThenEnds(fixture, { record: recordOf(["OPS-7"]), outcome: { kind: "created", created: ["OPS-7"] }, end: "idle" });
  assert.match(readFileSync(join(directory, "brief.md"), "utf8"), /1\. \*\*The request's own team:\*\* `OPS`, the team the board set on this request\. File the ticket in it\./);
  assert.deepEqual([run().phase, run().failure, writerStatus(run())], ["finished", undefined, "done"]);
  assert.deepEqual(run().tickets.map(({ key, url }) => [key, url]), [["OPS-7", "https://linear.app/x/OPS-7"]]);
});

test("A11-267: a request with no team of its own leaves the first step to the form's parent", async () => {
  const { pool, dir: directory } = writing({ request: { id: "d2", placement: "auto", form: {} } });
  await pool.tick();
  assert.match(readFileSync(join(directory, "brief.md"), "utf8"), /1\. \*\*The request's own team:\*\* the request sets no team of its own/);
});

test("a new-ticket run starts on the model and effort it was queued with, whatever the host file says, and one queued before they were stamped starts on the host file's", async () => {
  const host = { writer: { ...WRITER.writer, model: "haiku", effort: "low" } };
  const stamped = writing({ request: { model: "sonnet", effort: "max" }, tickets: host });
  await stamped.pool.tick();
  const start = present(stamped.fakeHerdr.calls.find((commandArguments) => commandArguments.includes("start") && commandArguments.includes(stamped.name)), "the herdr call starting the stamped run");
  assert.ok(start.includes("sonnet") && start.includes("max") && !start.includes("haiku"), "the stamp is in the agent's flags, and the host file's is not");
  const localSettingsPath = join(writerFolder(stamped.settings, "w1"), ".claude", "settings.local.json");
  const settingsFile = JSON.parse(readFileSync(localSettingsPath, "utf8")) as ModelSettings;
  assert.equal(settingsFile.model, "sonnet", "and in the run's settings file");
  const unstamped = writing({ request: {}, tickets: host });
  await unstamped.pool.tick();
  const hostStart = present(unstamped.fakeHerdr.calls.find((commandArguments) => commandArguments.includes("start") && commandArguments.includes(unstamped.name)), "the herdr call starting the unstamped run");
  assert.ok(hostStart.includes("haiku") && hostStart.includes("low"), "a run with no stamp starts on the host file's");
});

test("a new-ticket run starts though the queue is paused, as a person asked for it, and holds a slot while it runs", async () => {
  const context = writing();
  context.store.set(pauseQueue(context.store.get()));
  await context.pool.tick();
  assert.equal(context.run().phase, "running", "Pause does not hold a new-ticket run");
});

test("stopping a new-ticket run closes its workspace, and keeps the tickets it had filed; a run that has ended is left alone", async () => {
  const fixture = await workingRun({ id: "w4" });
  const { run, fakeHerdr, store } = fixture;
  recordFiled(fixture.dir, ["NBF-1"]);
  fixture.pool.stopWriterRun("w4");
  assert.equal(closes(fakeHerdr, "w1"), 1, "the workspace is closed");
  assert.equal(run().phase, "finished");
  assert.equal(run().failure, "stopped on the board");
  assert.deepEqual(run().tickets.map(({ key }) => key), ["NBF-1"], "the ticket it filed before the stop stays, and is shown");
  assert.equal(store.get().writers?.length, 1);
  fixture.pool.stopWriterRun("w4");
  assert.equal(closes(fakeHerdr, "w1"), 1, "a second stop closes nothing");
});

test("a stopped run whose record cannot be read says so, and shows no ticket it cannot read (A11-135)", async () => {
  const fixture = await workingRun({ id: "w9" });
  writeFileSync(join(fixture.dir, CREATED_FILE), "not a record\n");
  fixture.pool.stopWriterRun("w9");
  assert.deepEqual([fixture.run().tickets, fixture.run().failure], [[], `stopped on the board; ${CREATED_FILE} cannot be read, so the tickets it filed cannot be shown`]);
});

test("after a restart, a new-ticket run herdr still lists is adopted, and one it does not list fails", async () => {
  const { pool, status, name, run, restart } = writing({ request: { id: "w5" } });
  await pool.tick();
  status.set(name, "working");
  await restart().reconcile();
  assert.equal(run().phase, "running", "a run herdr lists is adopted, its agent sent no key");
  status.delete(name);
  await restart().reconcile();
  assert.deepEqual([run().phase, run().failure], ["finished", "the pool restarted while it was running"]);
});

test("at most one new-ticket run starts at a time on a machine with one slot, and a second waits for the first", async () => {
  const context = setup({ max: 1, keys: [], tickets: WRITER });
  const queuedFirst = queueWriter(context.store.get(), WRITER_REQUEST, 0);
  context.store.set(queueWriter(queuedFirst, { ...WRITER_REQUEST, id: "w6" }, 0));
  await context.pool.tick();
  assert.deepEqual(context.store.get().writers?.map((r) => r.phase), ["running", "queued"]);
});

test("a machine that names no writer starts no new-ticket run, and a run that cannot start says why", async () => {
  const context = writing({ request: { id: "w7" }, tickets: {} });
  await context.pool.tick();
  assert.deepEqual([context.run().phase, context.run().failure], ["finished", "this machine names no tickets.writer"]);
});
