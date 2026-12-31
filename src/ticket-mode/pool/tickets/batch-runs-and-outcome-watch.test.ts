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
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { present } from "../../../lib/present.ts";
import { moduleSource } from "../../../lib/source-reading/source-text-reads.ts";
import { temporaryDirectory } from "../../../lib/temporary-fixture.ts";
import { withoutKeys } from "../../../lib/values/without-keys.ts";
import type { TicketSource } from "../../../plugins/contracts/tracker.types.ts";
import type { Ticket } from "../../../plugins/contracts/tracker-records.types.ts";
import { createFakeCodeHost } from "../../../plugins/fakes/code-host.ts";
import { hasFeatures } from "../../../plugins/has-features.ts";
import { runStatus } from "../../board-view/pull-status-and-notes/status-and-holds.ts";
import { stopVerdict } from "../../hook.ts";
import { retry } from "../../queue/person-actions/queue-retry.ts";
import { enqueue } from "../../queue/queue-entries-and-outcomes.ts";
import { resumeQueue } from "../../queue/queue-transitions.ts";
import { emptyQueue } from "../../queue-store/queue.ts";
import { parseTicketSettings } from "../../settings/settings-parse.ts";
import { STALE_OUTCOME_FILE, STOP_ACTIVE_FILE } from "../../worker-files/worker-files.ts";
import { eachCaseAsync } from "../fixtures/each-case.test.support.ts";
import { stopDuringStart } from "../fixtures/herdr-stand-in-fixture.test.support.ts";
import { batchTracker } from "../fixtures/plan-and-ci-fixture/batch-with-questions.test.support.ts";
import { programStandIns } from "../fixtures/program-stand-ins.test.support.ts";
import { agentIs, endedOn, plannedBatch, settled, setup } from "../fixtures/run-setup-fixture.test.support.ts";
import { source, ticket } from "../fixtures/run-setup-fixture/default-tracker.test.support.ts";
import { TRUST } from "../fixtures/run-setup-fixture/herdr-screens-and-calls.test.support.ts";
import { BATCH, BATCH_PLANNER, ORDERED, PLANNER, put } from "../fixtures/run-setup-fixture/planner-settings.test.support.ts";
import { spendFreshPlanner } from "../fixtures/run-setup-fixture/queue-store.test.support.ts";
import { draftOfNbf1, endWith, leaveOutcome, WRITER, writerSettled, writing } from "../fixtures/tracker-and-writer-fixture.test.support.ts";
import { batchDirectory, batchFolder, herdrName, ticketDirectory } from "../pool.ts";
import type { BeforeIdle, Clock } from "./batch-runs-and-outcome-watch.types.ts";

/**
 * Writes each file of a batch's plan folder, keyed by its path under the folder.
 * @param plan the batch's plan folder
 * @param files each file's text, keyed by its path under `plan`
 */
function writePlans(plan: string, files: Record<string, string>) {
  for (const [path, text] of Object.entries(files)) put(join(plan, path), text);
}

const EM_DASH = "\u{2014}";

test("A11-152: a worker that writes its outcome and ends its turn while the watcher runs is never told to write it again", async () => {
  await eachCaseAsync(([{ kind: "needs-human", reason: "which colour?", escalation: "reserved" }, { kind: "needs-human", reason: "which shade?", escalation: "reserved" }]), async (written) => {
    const { pool, status, settings } = await endedOn({ kind: "needs-human", reason: "which colour?" });
    const directory = ticketDirectory(settings, "NBF-1");
    status.set(herdrName("NBF-1"), "working");
    writeFileSync(join(directory, "outcome.json"), JSON.stringify(written));
    await pool.tick();
    assert.ok(existsSync(join(directory, "outcome.json")), `the board does not move the worker's file (${written.reason})`);
    assert.equal(stopVerdict(directory).code, 0, `the stop hook passes on the outcome the worker wrote (${written.reason})`);
  });
});

test("A11-152: a resumed run whose worker ends its turn with no new outcome ends with no outcome, not on the one it parked on", async () => {
  const { pool, status, entry, settings } = await endedOn({ kind: "needs-human", reason: "which colour?" });
  const directory = ticketDirectory(settings, "NBF-1");
  status.set(herdrName("NBF-1"), "working");
  await pool.tick();
  utimesSync(join(directory, "outcome.json"), 0.05, 0.05);
  status.set(herdrName("NBF-1"), "idle");
  await pool.tick();
  assert.equal(entry("NBF-1").outcome?.kind, "no-outcome", "the stale file is not the worker's outcome");
});

test("A11-152: a talk session seen idle before it answers does not settle on the outcome its run finished on", async () => {
  const { pool, status, entry } = await draftOfNbf1();
  pool.talk("NBF-1");
  await pool.tick();
  status.set(herdrName("NBF-1"), "idle");
  await pool.tick();
  assert.notEqual(entry("NBF-1").outcome?.kind, "draft-pr", "the file it finished on is no outcome of this session");
});

test("A11-152: an outcome the board marked stale is no outcome for the stop hook, and the watcher keeps the worker's file where it is", async () => {
  const { pool, status, settings } = await endedOn({ kind: "needs-human", reason: "which colour?" });
  const directory = ticketDirectory(settings, "NBF-1");
  status.set(herdrName("NBF-1"), "working");
  await pool.tick();
  assert.ok(existsSync(join(directory, STALE_OUTCOME_FILE)), "answered: the run is marked stale");
  assert.ok(existsSync(join(directory, "outcome.json")), "the file it parked on stays");
  utimesSync(join(directory, "outcome.json"), 0.05, 0.05);
  assert.equal(stopVerdict(directory).code, 2, "the stop hook refuses the old outcome");
});

test("A11-152: the watcher and the start never rename a file: the board moves an outcome only for a Grill question", () => {
  for (const file of ["pool-watch.ts", "pool-start.ts"]) assert.doesNotMatch(moduleSource(`ticket-mode/${file}`), /\brenameSync\b/, file);
});

/**
 * A Grill run that asks `needs-human` and goes idle, with `beforeIdle` (the stop hook's marks, if any) set beside its outcome first (A11-152).
 * @param id the id of the writer, which names its folder
 * @param beforeIdle writes the stop hook's marks into the folder, given its path
 * @param now the clock the writer's run reads, or the default when omitted
 */
async function grillAsks(id: string, beforeIdle: BeforeIdle = () => {}, now?: Clock) {
  const fixture = writing({ request: { id, mode: "grill" }, tickets: WRITER, tracker: source, now: now });
  await fixture.pool.tick();
  await agentIs(fixture, fixture.name, "working");
  leaveOutcome(fixture.dir, { kind: "needs-human", reason: "Which goal does it serve?" });
  beforeIdle(fixture.dir);
  await agentIs(fixture, fixture.name, "idle");
  await writerSettled();
  return fixture;
}

test("A11-152: a stop-active mark the board cannot read holds the Grill question, as a fresh one does", async () => {
  const unreadable = await grillAsks("w5", (directory) => mkdirSync(join(directory, STOP_ACTIVE_FILE)));
  assert.deepEqual([existsSync(join(unreadable.dir, "outcome.json")), existsSync(join(unreadable.dir, "asked.json"))], [true, false], "a mark that cannot be read is not known to be old: nothing is moved");
});

test("A11-152: a stop-active mark that holds no time holds the Grill question, as a fresh one does", async () => {
  for (const [id, text] of [["w6", "not a time"], ["w7", ""]]) {
    const malformed = await grillAsks(id, (directory) => writeFileSync(join(directory, STOP_ACTIVE_FILE), text));
    assert.deepEqual([existsSync(join(malformed.dir, "outcome.json")), existsSync(join(malformed.dir, "asked.json"))], [true, false], `a mark reading ${JSON.stringify(text)} is not known to be old: nothing is moved`);
  }
});

test("A11-152: a Grill question waits while its stop hook reads the outcome, and is taken once that hook has ended or crashed", async () => {
  const held = await grillAsks("w3", (directory) => writeFileSync(join(directory, STOP_ACTIVE_FILE), "100"));
  assert.deepEqual([existsSync(join(held.dir, "outcome.json")), existsSync(join(held.dir, "asked.json"))], [true, false], "the hook is reading: nothing is moved yet");
  rmSync(join(held.dir, STOP_ACTIVE_FILE));
  await agentIs(held, held.name, "idle");
  await writerSettled();
  assert.deepEqual([existsSync(join(held.dir, "outcome.json")), existsSync(join(held.dir, "asked.json"))], [false, true], "the hook has ended: the question is moved");

  const crashed = await grillAsks("w4", (directory) => writeFileSync(join(directory, STOP_ACTIVE_FILE), "100"), () => 100_000);
  assert.equal(existsSync(join(crashed.dir, "asked.json")), true, "a mark older than STOP_ACTIVE_MS is ignored");
});

test("a batch's run that hands back hands back every ticket on its one workspace, which a person answers once and closes once", async () => {
  const { tracker } = batchTracker();
  const { pool, status, entry, settings, fakeHerdr } = setup({ max: 1, keys: ["NBF-1", "NBF-2"], tickets: BATCH_PLANNER, source: tracker, planFirst: ["NBF-1", "NBF-2"], batch: true });
  await pool.tick();
  const directory = batchDirectory(settings, BATCH);
  writeFileSync(join(directory, "outcome.json"), JSON.stringify({ kind: "needs-human", reason: "which design?", escalation: "reserved" }));
  status.set(herdrName(BATCH), "idle");
  await pool.tick();
  for (const key of ["NBF-1", "NBF-2"]) assert.deepEqual([entry(key).outcome, entry(key).workspace], [{ kind: "needs-human", reason: `reserved to the person ${EM_DASH} which design?`, escalation: "reserved" }, "w1"], key);
  status.set(herdrName(BATCH), "working");
  await pool.tick();
  assert.deepEqual(["NBF-1", "NBF-2"].map((key) => entry(key).phase), ["running", "running"], "answered once, both are live again");
  assert.equal(readFileSync(join(directory, STALE_OUTCOME_FILE), "utf8"), "100\n", "the run's own outcome is marked stale, not moved");
  writeFileSync(join(directory, "outcome.json"), JSON.stringify({ kind: "needs-human", reason: "still unsure" }));
  status.set(herdrName(BATCH), "idle");
  await pool.tick();
  await pool.close("NBF-2");
  assert.deepEqual(["NBF-1", "NBF-2"].map((key) => [entry(key).workspace, entry(key).outcome?.kind]), [[undefined, "needs-human"], [undefined, "needs-human"]]);
  assert.equal(fakeHerdr.calls.filter((commandArguments) => commandArguments.includes("close")).length, 1, "the one workspace is closed once");
});

test("only a batch's run is watched: its tickets without an agent are never crashed, and every one crashes when the run's workspace is gone", async () => {
  const { tracker } = batchTracker();
  const { pool, status, entry } = setup({ max: 1, keys: ["NBF-1", "NBF-2"], tickets: BATCH_PLANNER, source: tracker, planFirst: ["NBF-1", "NBF-2"], batch: true });
  await pool.tick();
  status.set(herdrName(BATCH), "working");
  for (let i = 0; i < 3; i += 1) await pool.tick();
  await pool.reconcile();
  assert.deepEqual(["NBF-1", "NBF-2"].map((key) => entry(key).phase), ["running", "running"], "no listing names NBF-2's own agent, and it lives on");
  status.delete(herdrName(BATCH));
  await pool.tick();
  assert.deepEqual(["NBF-1", "NBF-2"].map((key) => entry(key).phase), ["running", "running"], "one listing without it is one miss, counted once for the run");
  await pool.tick();
  assert.deepEqual(["NBF-1", "NBF-2"].map((key) => entry(key).outcome), Array.from({ length: 2 }, () => ({ kind: "crashed", reason: "its herdr workspace is gone" })));
  assert.deepEqual([entry("NBF-1").tokens, entry("NBF-2").tokens], [undefined, undefined], "the run's transcript was never written, so its tokens are unknown on every ticket, not 0");
});

test("stopping any ticket of a batch stops its whole run, and a retried ticket is planned again on its own", async () => {
  const { tracker } = batchTracker();
  const { pool, fakeHerdr, entry, settings, store } = setup({ max: 1, keys: ["NBF-1", "NBF-2", "NBF-3"], tickets: BATCH_PLANNER, source: tracker, planFirst: ["NBF-1", "NBF-2", "NBF-3"], batch: true });
  await pool.tick();
  pool.stop("NBF-2");
  assert.deepEqual(["NBF-1", "NBF-2", "NBF-3"].map((key) => entry(key).outcome?.kind), ["stopped", "stopped", "stopped"]);
  assert.equal(fakeHerdr.calls.filter((commandArguments) => commandArguments.includes("close")).length, 1, "their one workspace is closed once");
  store.set(retry(store.get(), "NBF-2", { now: 200 }));
  await pool.tick();
  assert.deepEqual([entry("NBF-2").phase, entry("NBF-2").batch, entry("NBF-2").workspace], ["running", undefined, "w2"]);
  assert.ok(present(fakeHerdr.calls.findLast((commandArguments) => commandArguments.includes("start")), "the last herdr call that starts a run").includes(herdrName("NBF-2")), "its own run, named after it");
  const nbf2BriefPath = join(ticketDirectory(settings, "NBF-2"), "brief.md");
  assert.match(readFileSync(nbf2BriefPath, "utf8"), /^# Plan NBF-2: NBF-2\n/);
});

test("a machine whose planner names only {key} plans each ticket of a batch alone, and a batch left with one ticket to plan plans it alone", async () => {
  const { pool, fakeHerdr, entry } = setup({ max: 3, keys: ["NBF-1", "NBF-2"], tickets: PLANNER, source: batchTracker().tracker, planFirst: ["NBF-1", "NBF-2"], batch: true });
  await pool.tick();
  const alone = ["NBF-1", "NBF-2"].map(entry);
  assert.deepEqual(new Set(alone.map(({ workspace }) => workspace)), new Set(["w1", "w2"]), "each in a workspace of its own; the two start side by side, so either may be first");
  assert.deepEqual(alone.map(({ batch }) => batch), [undefined, undefined]);
  assert.ok(fakeHerdr.calls.some((commandArguments) => commandArguments.includes("start") && commandArguments.includes(herdrName("NBF-2"))));
  const reached: TicketSource = { ...batchTracker().tracker, read: async (key) => (key === "NBF-1" ? { ...ticket(key), uploads: ["NBF-1-0001-plan-x.md"] } : null) };
  const second = setup({ max: 3, keys: ["NBF-1", "NBF-2"], tickets: BATCH_PLANNER, source: reached, planFirst: ["NBF-1", "NBF-2"], batch: true });
  await second.pool.tick();
  assert.deepEqual([second.entry("NBF-1").plan, second.entry("NBF-1").batch], [undefined, undefined], "NBF-1's plan reached it, so it is worked from that");
  assert.deepEqual([second.entry("NBF-2").batch, second.entry("NBF-2").phase], [undefined, "running"]);
  assert.ok(second.fakeHerdr.calls.some((commandArguments) => commandArguments.includes("start") && commandArguments.includes(herdrName("NBF-2"))), "NBF-2 is planned alone, in its own run");
});

test("a batch's run is answered at its own folder's trust dialog, and a QUESTION.md that is a link is not read", async () => {
  const { tracker } = batchTracker();
  const { pool, status, entry, settings, fakeHerdr, screen, store } = setup({ max: 1, keys: ["NBF-1", "NBF-2"], tickets: BATCH_PLANNER, source: tracker, planFirst: ["NBF-1", "NBF-2"], batch: true });
  await pool.tick();
  spendFreshPlanner(store);
  status.set(herdrName(BATCH), "blocked");
  screen.text = TRUST(batchFolder(settings, BATCH));
  await pool.tick();
  assert.deepEqual(fakeHerdr.calls.find((commandArguments) => commandArguments.includes("send-keys")), ["--session", "tickets", "agent", "send-keys", "w1:p1", "down", "enter"]);
  const plan = join(batchDirectory(settings, BATCH), "plan");
  const secret = join(settings.stateDir, "secret.txt");
  put(secret, "lin_api_secret");
  mkdirSync(join(plan, "NBF-1"), { recursive: true });
  symlinkSync(secret, join(plan, "NBF-1", "QUESTION.md"));
  put(join(plan, "NBF-2", "NBF-2-0001-plan-b.md"), "# B\n");
  await endWith({ pool, status }, { dir: batchDirectory(settings, BATCH), name: herdrName(BATCH), outcome: { kind: "planned" } });
  await settled();
  const outcome = entry("NBF-1").outcome;
  const reason = outcome?.kind === "needs-human" ? outcome.reason : "";
  assert.match(reason, /QUESTION\.md, which is not a plain file/);
  assert.equal(reason.includes("lin_api_secret"), false);
  assert.equal(entry("NBF-2").planned, true, "one ticket's question does not stop the others");
});

test("a batch's ticket queued again while a pass reads blockers waits for the next pass's read, so it never starts before the order it was just given", async () => {
  const { tracker, relations } = batchTracker();
  assert.ok(hasFeatures(tracker, "addBlockers", "blockers"));
  const { promise: orderRecorded, resolve: recorded }: PromiseWithResolvers<void> = Promise.withResolvers();
  const racing: TicketSource = {
    ...tracker,
    addBlockers: async (key, keys) => { await tracker.addBlockers(key, keys); recorded(); },
    blockers: async (keys) => {
      if (keys.includes("NBF-3")) {
        await orderRecorded;
        for (let i = 0; i < 5; i += 1) await new Promise((resolve) => setImmediate(resolve));
      }
      return tracker.blockers(keys);
    },
  };
  const { pool, status, entry, settings, store } = setup({ max: 3, keys: ["NBF-1", "NBF-2"], tickets: BATCH_PLANNER, source: racing, planFirst: ["NBF-1", "NBF-2"], batch: true, now: Date.now });
  await pool.tick();
  writePlans(join(batchDirectory(settings, BATCH), "plan"), {
    "NBF-1/NBF-1-0001-plan-a.md": "# A\n",
    "NBF-2/NBF-2-0001-plan-b.md": "# B\n",
    "order.json": JSON.stringify({ "NBF-1": { repo: "nbl-ui-platform-libs", after: [] }, "NBF-2": { repo: "nbl-ui-netbox", after: ["NBF-1"] } }),
  });
  writeFileSync(join(batchDirectory(settings, BATCH), "outcome.json"), JSON.stringify({ kind: "planned" }));
  status.set(herdrName(BATCH), "idle");
  store.set(enqueue(store.get(), [ticket("NBF-3")], { choice: { model: "sonnet", effort: "high" }, now: 50 }));
  for (const key of ["NBF-1", "NBF-3"]) status.set(herdrName(key), "working");
  await pool.tick();
  assert.deepEqual([...relations], [["NBF-2", ["NBF-1"]]]);
  assert.deepEqual(["NBF-1", "NBF-2", "NBF-3"].map((key) => entry(key).phase), ["running", "queued", "running"]);
  assert.equal(runStatus(entry("NBF-2"), store.get().entries), "blocked");
});

test("A11-77: an order that says a ticket waits on its blocker to merge keeps that mark on the ticket, and only on the ticket that said it", async () => {
  const { tracker, relations } = batchTracker();
  const keys = ["NBF-1", "NBF-2", "NBF-3"];
  const { pool, status, entry, settings } = setup({ max: 1, keys, tickets: BATCH_PLANNER, source: tracker, planFirst: keys, batch: true });
  await pool.tick();
  const plan = join(batchDirectory(settings, BATCH), "plan");
  for (const key of keys) put(join(plan, key, `${key}-0001-plan.md`), `# ${key}\n`);
  put(join(plan, "order.json"), JSON.stringify({ "NBF-1": { repo: "nbl-ui-platform-libs", after: [] },
    "NBF-2": { repo: "nbl-ui-netbox", after: ["NBF-1"], wait: "merged" }, "NBF-3": { repo: "nbl-ui-netbox", after: ["NBF-1"], wait: "stacked" } }));
  await endWith({ pool, status }, { dir: batchDirectory(settings, BATCH), name: herdrName(BATCH), outcome: { kind: "planned" } });
  await settled();
  assert.deepEqual([...relations].toSorted((left, right) => (String(left) < String(right) ? -1 : Number(String(left) > String(right)))), [["NBF-2", ["NBF-1"]], ["NBF-3", ["NBF-1"]]], "the order is recorded as blockers either way");
  assert.deepEqual(keys.map((key) => [entry(key).plannedRepo, entry(key).waitMerged]),
    [["nbl-ui-platform-libs", undefined], ["nbl-ui-netbox", ["NBF-1"]], ["nbl-ui-netbox", undefined]], "wait merged is kept, and stacked is the default");
});

test("a batch whose start fails crashes every ticket of it, and a stop while it starts stops them all and closes the workspace its start raced", async () => {
  const failing = { ...batchTracker().tracker, download: async (t: Ticket) => { if (t.key === "NBF-2") throw new Error("Linear answered 500\nmore"); return []; } };
  const broken = setup({ max: 1, keys: ["NBF-1", "NBF-2"], tickets: BATCH_PLANNER, source: failing, planFirst: ["NBF-1", "NBF-2"], batch: true });
  await broken.pool.tick();
  assert.deepEqual(["NBF-1", "NBF-2"].map((key) => broken.entry(key).outcome), Array.from({ length: 2 }, () => ({ kind: "crashed", reason: "Linear answered 500" })));
  const root = temporaryDirectory("ticket-batch-race-");
  const settings = parseTicketSettings({ clones: { "nbl-ui-netbox": "/repos/nbl-ui-netbox" }, stateDir: root, tickets: BATCH_PLANNER });
  const queuedRuns = enqueue(emptyQueue(1), [ticket("NBF-1"), ticket("NBF-2")], { choice: { model: "sonnet", effort: "high" }, now: 0, planFirst: { keys: new Set(["NBF-1", "NBF-2"]), choice: { model: "opus", effort: "max" }, batch: true } });
  const racing = stopDuringStart(resumeQueue(queuedRuns), "NBF-2", {
    settings, source: batchTracker().tracker, codeHost: createFakeCodeHost(), ...programStandIns(), hook: { node: "n", bin: "b" }, wait: async () => {}, load: () => ({ load: 0, cores: 1 }),
    pluginRecord: join(root, "none.json"),
  });
  await racing.pool.tick();
  assert.deepEqual(racing.store.get().entries.map((storeEntry) => storeEntry.outcome), [{ kind: "stopped" }, { kind: "stopped" }]);
  assert.ok(racing.fakeHerdr.calls.some((commandArguments) => commandArguments.includes("close") && commandArguments.includes("w1")), "the raced workspace is closed");
});

test("a relation the tracker refuses is logged and the plans stand, and a tracker that cannot record an order is not asked", async () => {
  const refusing = { ...batchTracker().tracker, addBlockers: async () => { throw new Error("Linear answered 400"); } };
  const refused = await plannedBatch(refusing, ORDERED);
  assert.ok(refused.written.includes("ticket:serve: NBF-1 could not be recorded as blocking NBF-2: Linear answered 400\n"), refused.written.join(""));
  assert.deepEqual(["NBF-1", "NBF-2"].map((key) => [refused.entry(key).planned, refused.entry(key).plannedRepo]), [[true, "nbl-ui-platform-libs"], [true, "nbl-ui-netbox"]]);
  const plain = withoutKeys(batchTracker().tracker, "addBlockers");
  const unordered = await plannedBatch(plain, ORDERED);
  assert.deepEqual(["NBF-1", "NBF-2"].map((key) => unordered.entry(key).planned), [true, true]);
});

test("a ticket's folder that is a link is not read, and a folder the board cannot read hands every ticket of the batch back", async () => {
  const { tracker, attached } = batchTracker();
  const linked = await plannedBatch(tracker, (plan, { store }) => {
    spendFreshPlanner(store);
    const elsewhere = join(plan, "..", "..", "elsewhere");
    put(join(elsewhere, "NBF-1-0001-plan-secret.md"), "lin_api_secret");
    mkdirSync(plan, { recursive: true });
    symlinkSync(elsewhere, join(plan, "NBF-1"));
    put(join(plan, "NBF-2", "NBF-2-0001-plan-b.md"), "# B\n");
  });
  const outcome = linked.entry("NBF-1").outcome;
  assert.match(outcome?.kind === "needs-human" ? outcome.reason : "", /NBF-1, which is not a plain folder/);
  assert.deepEqual(attached, ["NBF-2"], "nothing behind the link is uploaded");
  const locked = await plannedBatch(batchTracker().tracker, (plan, { store }) => {
    spendFreshPlanner(store);
    put(join(plan, "NBF-1", "NBF-1-0001-plan-a.md"), "# A\n");
    chmodSync(join(plan, "NBF-1"), 0o000);
  });
  chmodSync(join(batchDirectory(locked.settings, BATCH), "plan", "NBF-1"), 0o755);
  for (const key of ["NBF-1", "NBF-2"]) {
    const ended = locked.entry(key).outcome;
    assert.match(ended?.kind === "needs-human" ? ended.reason : "", /^the plans could not be attached \(EACCES/, key);
  }
});
