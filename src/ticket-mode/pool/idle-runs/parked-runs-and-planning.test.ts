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
import { existsSync, mkdirSync, readFileSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { present } from "../../../lib/present.ts";
import { temporaryDirectory } from "../../../lib/temporary-fixture.ts";
import type { TicketSource } from "../../../plugins/contracts/tracker.types.ts";
import { stopVerdict } from "../../hook.ts";
import { until } from "../../pool-settle/pool-settled-fixture.ts";
import { retry } from "../../queue/person-actions/queue-retry.ts";
import { STALE_OUTCOME_FILE } from "../../worker-files/worker-files.ts";
import { eachCaseAsync } from "../fixtures/each-case.test.support.ts";
import { spendSendBack } from "../fixtures/plan-and-ci-fixture.test.support.ts";
import { captureStderr, endedOn, settled, setup, startedRun } from "../fixtures/run-setup-fixture.test.support.ts";
import { source, ticket } from "../fixtures/run-setup-fixture/default-tracker.test.support.ts";
import { closes } from "../fixtures/run-setup-fixture/herdr-screens-and-calls.test.support.ts";
import { PLANNER } from "../fixtures/run-setup-fixture/planner-settings.test.support.ts";
import { spendFreshPlanner } from "../fixtures/run-setup-fixture/queue-store.test.support.ts";
import { endWith } from "../fixtures/tracker-and-writer-fixture.test.support.ts";
import { planTracker } from "../fixtures/tracker-and-writer-fixture/planning-run.test.support.ts";
import type { DenyRule, Release } from "../index.types.ts";
import { herdrName, parseOutcome, ticketDirectory, ticketFolder } from "../pool.ts";
import type { HasBegun, HeldAttachment } from "./parked-runs-and-planning.types.ts";

test("a run that hands its ticket back is parked: its workspace and pane stay, and it holds no slot", async () => {
  await eachCaseAsync(([{ kind: "needs-human", reason: "which colour?" }, { kind: "wrong-repo", where: "netbox" }, null]), async (outcome) => {
    const { entry, fakeHerdr } = await endedOn(outcome, { max: 1, keys: ["NBF-1", "NBF-2"] });
    assert.deepEqual([entry("NBF-1").phase, entry("NBF-1").workspace, entry("NBF-1").pane], ["finished", "w1", "w1:p1"], JSON.stringify(outcome));
    assert.equal(closes(fakeHerdr, "w1"), 0, "the person can still answer it");
    assert.equal(entry("NBF-2").phase, "running", "NBF-2 took the one slot as NBF-1 parked");
  });
});

test("a parked run whose agent works again is resumed: its outcome is marked stale and left in place, its stop count cleared, and it ends again on a new one", async () => {
  const { pool, status, entry, settings, fakeHerdr } = await endedOn({ kind: "needs-human", reason: "which colour?" });
  const directory = ticketDirectory(settings, "NBF-1");
  writeFileSync(join(directory, "stop-refusals"), "2");
  await pool.tick();
  assert.equal(entry("NBF-1").phase, "finished", "an idle parked agent stays parked");
  status.set(herdrName("NBF-1"), "working");
  await pool.tick();
  assert.deepEqual([entry("NBF-1").phase, entry("NBF-1").outcome], ["running", undefined]);
  assert.match(readFileSync(join(directory, "outcome.json"), "utf8"), /which colour/, "the worker's file is not moved");
  assert.equal(readFileSync(join(directory, STALE_OUTCOME_FILE), "utf8"), "100\n", "marked stale at the time the run parked (the clock is 100)");
  assert.ok(!existsSync(join(directory, "stop-refusals")), "a fresh count, so the hook refuses a stop without an outcome again");
  utimesSync(join(directory, "outcome.json"), 0.05, 0.05);
  assert.equal(stopVerdict(directory).code, 2, "the stop hook asks for a new outcome");
  writeFileSync(join(directory, "outcome.json"), JSON.stringify({ kind: "draft-pr", prs: [{ repo: "nbl-ui-netbox", url: "https://github.com/x/pull/2" }] }));
  status.set(herdrName("NBF-1"), "idle");
  await pool.tick();
  assert.equal(entry("NBF-1").outcome?.kind, "draft-pr");
  assert.equal(closes(fakeHerdr, "w1"), 1, "a draft pull request closes the workspace");
});

test("Close closes a parked run's workspace and keeps its outcome; a refused close leaves it parked and says why", async () => {
  const { pool, entry, fakeHerdr } = await endedOn({ kind: "needs-human", reason: "which colour?" });
  fakeHerdr.refused.add("close");
  await assert.rejects(async () => pool.close("NBF-1"), /herdr could not close NBF-1's workspace \(workspace_not_found\)/);
  assert.equal(entry("NBF-1").workspace, "w1");
  fakeHerdr.refused.clear();
  await pool.close("NBF-1");
  assert.deepEqual(fakeHerdr.calls.at(-1), ["--session", "tickets", "workspace", "close", "w1"]);
  assert.deepEqual([entry("NBF-1").workspace, entry("NBF-1").pane, entry("NBF-1").outcome?.kind], [undefined, undefined, "needs-human"]);
});

test("Close does nothing to a run that is not parked", async () => {
  const { pool, entry, fakeHerdr } = setup({ max: 1, keys: ["NBF-1"] });
  await pool.tick();
  await pool.close("NBF-1");
  assert.equal(closes(fakeHerdr, "w1"), 0);
  assert.equal(entry("NBF-1").phase, "running");
});

test("a parked run whose workspace is gone from two listings in a row is unparked and keeps its outcome", async () => {
  const { pool, status, entry } = await endedOn({ kind: "needs-human", reason: "r" });
  status.delete(herdrName("NBF-1"));
  await pool.tick();
  assert.equal(entry("NBF-1").workspace, "w1", "one missing listing is not enough");
  await pool.tick();
  assert.deepEqual([entry("NBF-1").workspace, entry("NBF-1").outcome?.kind], [undefined, "needs-human"]);
});

test("after a restart, a parked run herdr no longer lists is unparked", async () => {
  const { pool, status, entry } = await endedOn({ kind: "needs-human", reason: "r" });
  status.delete(herdrName("NBF-1"));
  await pool.reconcile();
  assert.deepEqual([entry("NBF-1").workspace, entry("NBF-1").outcome?.kind], [undefined, "needs-human"]);
});

test("a ticket queued to be planned first starts a planning run: it plans and changes no code, on the planning model, with the planning refusals added", async () => {
  const { tracker } = planTracker();
  const { fakeHerdr, settings, dir: directory } = await startedRun({ tickets: PLANNER, source: tracker, planFirst: ["NBF-1"] });
  const brief = readFileSync(join(directory, "brief.md"), "utf8");
  assert.match(brief, /^# Plan NBF-1: NBF-1\n/);
  assert.ok(brief.includes(`Run the planner with: unattended: plan NBF-1 into ${join(directory, "plan")}`), "the machine's instruction, with the ticket and its plan folder filled in");
  assert.match(brief, /\{ "kind": "planned" \}/);
  const tail = present(fakeHerdr.calls.find((commandArguments) => commandArguments.includes("start")), "the first herdr call that starts a run");
  assert.deepEqual([tail[tail.indexOf("--model") + 1], tail[tail.indexOf("--effort") + 1]], ["opus", "max"], "the planning model and effort, not the run's");
  const localSettingsPath = join(ticketFolder(settings, "NBF-1"), ".claude", "settings.local.json");
  assert.equal(JSON.parse(readFileSync(localSettingsPath, "utf8")).model, "opus");
  const deny = JSON.parse(readFileSync(join(directory, "deny.json"), "utf8")) as DenyRule[];
  for (const command of ["git commit -m plan", "gh pr create --draft", "node bin.ts ticket:worktree nbl-ui-netbox"]) {
    assert.ok(deny.some(({ pattern }) => new RegExp(pattern).test(command)), `a planning run is refused ${command}`);
  }
  assert.equal(deny.some(({ pattern }) => new RegExp(pattern).test("gh pr view 12")), false, "it may still read a pull request");
  assert.ok(readFileSync(join(directory, "search-roots.json"), "utf8").includes(JSON.stringify(settings.worktreeRoot)), "a planner is given the folders it may not search (HEY-482)");
});

test("a planning run that writes planned has its plan attached, and its ticket is queued again to be worked on its own model, told the plan was not a person's", async () => {
  const { tracker, attached } = planTracker();
  const { pool, fakeHerdr, status, entry, settings } = setup({ max: 1, keys: ["NBF-1"], tickets: PLANNER, source: tracker, planFirst: ["NBF-1"] });
  await pool.tick();
  const directory = ticketDirectory(settings, "NBF-1");
  writeFileSync(join(directory, "plan", "NBF-1-0001-plan-fit.md"), "# Fit\n");
  writeFileSync(join(directory, "outcome.json"), JSON.stringify({ kind: "planned" }));
  status.set(herdrName("NBF-1"), "idle");
  await pool.tick();
  await settled();
  assert.deepEqual(attached, [{ key: "NBF-1", files: [join(directory, "plan", "NBF-1-0001-plan-fit.md")], state: "Planned" }]);
  assert.ok(fakeHerdr.calls.some((commandArguments) => commandArguments.includes("close") && commandArguments.includes("w1")), "the planning run's workspace is closed");
  assert.deepEqual([entry("NBF-1").phase, entry("NBF-1").workspace, entry("NBF-1").plan, entry("NBF-1").planned, entry("NBF-1").outcome], ["running", "w2", undefined, true, undefined]);
  const brief = readFileSync(join(directory, "brief.md"), "utf8");
  assert.match(brief, /^# NBF-1: NBF-1\n/);
  assert.match(brief, /written by an unattended planning run, not agreed with a person/);
  const start = present(fakeHerdr.calls.findLast((commandArguments) => commandArguments.includes("start")), "the last herdr call that starts a run");
  assert.equal(start[start.indexOf("--model") + 1], "sonnet");
});

test("a plan is attached once, though more ticks see its outcome while it is attached", async () => {
  let release: Release | undefined;
  const calls: string[] = [];
  const tracker: TicketSource = { ...source, attachPlan: (key) => { calls.push(key); return new Promise<string | null>((resolve) => { release = () => resolve(null); }); } };
  const made = setup({ max: 1, keys: ["NBF-1"], tickets: PLANNER, source: tracker, planFirst: ["NBF-1"] });
  await plannedRun(made, () => calls.length > 0);
  await made.pool.tick();
  release?.();
  await settled();
  assert.deepEqual(calls, ["NBF-1"]);
  assert.equal(made.entry("NBF-1").phase, "running", "queued again when the plan was attached, and started at once: the attach asked for a pass");
});

test("a plan the tracker will not take, a planning run that wrote no plan, and a planned outcome from a run that was not planning each end for a person", async () => {
  const cases = [
    { name: "refused", tracker: planTracker("Linear answered 400").tracker, files: true, planFirst: ["NBF-1"], reason: /the plan could not be attached \(Linear answered 400\): its files are in .*plan/ },
    { name: "no plan", tracker: planTracker().tracker, files: false, planFirst: ["NBF-1"], reason: /the planning run wrote no plan in .*plan/ },
    { name: "not planning", tracker: planTracker().tracker, files: false, planFirst: [], reason: /wrote a planned outcome, but its run was not a planning run/ },
  ];
  await eachCaseAsync((cases), async (scenario) => {
    const { pool, status, entry, settings, store } = setup({ max: 1, keys: ["NBF-1"], tickets: PLANNER, source: scenario.tracker, planFirst: scenario.planFirst });
    await pool.tick();
    spendFreshPlanner(store);
    const directory = ticketDirectory(settings, "NBF-1");
    spendSendBack(directory);
    if (scenario.files) writeFileSync(join(directory, "plan", "NBF-1-0001-plan-fit.md"), "# Fit\n");
    await endWith({ pool, status }, { dir: directory, name: herdrName("NBF-1"), outcome: { kind: "planned" } });
    await settled();
    const outcome = entry("NBF-1").outcome;
    assert.equal(outcome?.kind, "needs-human", scenario.name);
    assert.match(outcome?.kind === "needs-human" ? outcome.reason : "", scenario.reason, scenario.name);
    if (scenario.files) assert.ok(existsSync(join(directory, "plan", "NBF-1-0001-plan-fit.md")), "the refused plan's files are kept");
  });
});

test("a stop while a plan is attached is the person's last word: the ticket is not queued again", async () => {
  let release: Release | undefined;
  const tracker: TicketSource = { ...source, attachPlan: () => new Promise<string | null>((resolve) => { release = () => resolve(null); }) };
  const made = setup({ max: 1, keys: ["NBF-1"], tickets: PLANNER, source: tracker, planFirst: ["NBF-1"] });
  await plannedRun(made, () => release !== undefined);
  made.pool.stop("NBF-1");
  release?.();
  await settled();
  assert.equal(made.entry("NBF-1").outcome?.kind, "stopped");
});

test("HEY-631: a stop while the plan's stamp is written leaves the ticket without that run's plan", async () => {
  const { tracker, calls } = heldTracker();
  const made = setup({ max: 1, keys: ["NBF-1"], tickets: PLANNER, source: tracker, planFirst: ["NBF-1"] });
  await plannedRun(made);
  made.pool.stop("NBF-1");
  await settled();
  assert.deepEqual(calls, []);
  assert.equal(made.entry("NBF-1").outcome?.kind, "stopped");
});

test("a planning outcome is read as planned, and nothing else is", () => {
  assert.deepEqual(parseOutcome(JSON.stringify({ kind: "planned" })), { kind: "planned" });
});

test("a planning run starts with an empty plan folder, so an earlier attempt's files are never attached as its own", async () => {
  const { tracker, attached } = planTracker();
  const { pool, status, settings } = setup({ max: 1, keys: ["NBF-1"], tickets: PLANNER, source: tracker, planFirst: ["NBF-1"] });
  const planDirectory = join(ticketDirectory(settings, "NBF-1"), "plan");
  mkdirSync(planDirectory, { recursive: true });
  writeFileSync(join(planDirectory, "NBF-1-0001-plan-old.md"), "# An earlier attempt\n");
  await pool.tick();
  writeFileSync(join(planDirectory, "NBF-1-0001-plan-new.md"), "# This run\n");
  writeFileSync(join(ticketDirectory(settings, "NBF-1"), "outcome.json"), JSON.stringify({ kind: "planned" }));
  status.set(herdrName("NBF-1"), "idle");
  await pool.tick();
  await settled();
  assert.deepEqual(attached.map((a) => a.files), [[join(planDirectory, "NBF-1-0001-plan-new.md")]]);
});

/** A planning run of NBF-1 that has written its plan and `planned`, its attach held by `heldTracker` until the test lets it go. */
async function heldPlanning() {
  const { tracker, held, calls } = heldTracker();
  const made = setup({ max: 1, keys: ["NBF-1"], tickets: PLANNER, source: tracker, planFirst: ["NBF-1"] });
  await plannedRun(made, () => calls.length > 0);
  return { ...made, held };
}

/**
 * Start NBF-1's planning run and have it write a plan and `planned`, then tick so its attach begins.
 * @param made the setup the planning run is started in
 * @param hasBegun whether the attach a test holds has begun: its plan is read first, so it may begin after the tick has ended
 */
async function plannedRun(made: ReturnType<typeof setup>, hasBegun: HasBegun = () => true) {
  await made.pool.tick();
  writeFileSync(join(ticketDirectory(made.settings, "NBF-1"), "plan", "NBF-1-0001-plan-fit.md"), "# Fit\n");
  writeFileSync(join(ticketDirectory(made.settings, "NBF-1"), "outcome.json"), JSON.stringify({ kind: "planned" }));
  made.status.set(herdrName("NBF-1"), "idle");
  await made.pool.tick();
  await until(hasBegun, "the attach of the plan");
}
/** A tracker whose attach waits until the test lets it go, then succeeds or fails. */
function heldTracker() {
  const held: HeldAttachment = { release: () => {}, fail: () => {} };
  const calls: string[] = [];
  const tracker: TicketSource = { ...source, attachPlan: (key) => {
    calls.push(key);
    return new Promise<string | null>((resolve, reject) => { held.release = () => resolve(null); held.fail = reject; });
  } };
  return { tracker, held, calls };
}

test("a run stopped and retried while its plan was attached is a new run, which the old attach leaves alone", async () => {
  const made = await heldPlanning();
  made.pool.stop("NBF-1");
  made.store.set(retry(made.store.get(), "NBF-1", { now: 200 }));
  made.status.delete(herdrName("NBF-1"));
  await made.pool.tick();
  assert.equal(made.entry("NBF-1").workspace, "w2", "the retried planning run has started");
  made.held.release();
  await settled();
  assert.deepEqual([made.entry("NBF-1").phase, made.entry("NBF-1").workspace, made.entry("NBF-1").plan !== undefined], ["running", "w2", true]);
});

test("a run stopped while its plan was attached stays stopped when the attach then fails", async () => {
  const made = await heldPlanning();
  made.pool.stop("NBF-1");
  made.held.fail(new Error("Linear answered 500"));
  await settled();
  assert.equal(made.entry("NBF-1").outcome?.kind, "stopped");
});

test("a plan folder holding a link or a file too big to be a plan attaches nothing, and the run ends for a person", async () => {
  await eachCaseAsync(([
    (directory: string) => { const secret = join(temporaryDirectory("ticket-secret-"), "board.key"); writeFileSync(secret, "a".repeat(48)); symlinkSync(secret, join(directory, "NBF-1-0001-plan-fit.md")); },
    (directory: string) => writeFileSync(join(directory, "NBF-1-0001-plan-fit.md"), "x".repeat(1_000_001)),
    (directory: string) => writeFileSync(join(directory, "diagram.png"), "png"),
  ]), async (write) => {
    const { tracker, attached } = planTracker();
    const { pool, status, entry, settings, store } = setup({ max: 1, keys: ["NBF-1"], tickets: PLANNER, source: tracker, planFirst: ["NBF-1"] });
    await pool.tick();
    spendFreshPlanner(store);
    write(join(ticketDirectory(settings, "NBF-1"), "plan"));
    await endWith({ pool, status }, { dir: ticketDirectory(settings, "NBF-1"), name: herdrName("NBF-1"), outcome: { kind: "planned" } });
    await settled();
    assert.deepEqual(attached, []);
    const outcome = entry("NBF-1").outcome;
    assert.match(outcome?.kind === "needs-human" ? outcome.reason : "", /which is not a markdown file of 1 MB or less, so nothing was attached/);
  });
});

test("a ticket whose plan reached it after it was queued is worked from that plan, not planned again", async () => {
  const tracker: TicketSource = { ...source, read: async (key) => ({ ...ticket(key), uploads: [`${key}-0001-plan-by-hand.md`] }), attachPlan: async () => { throw new Error("not called"); } };
  const { pool, entry, settings } = setup({ max: 1, keys: ["NBF-1"], tickets: PLANNER, source: tracker, planFirst: ["NBF-1"] });
  await pool.tick();
  assert.deepEqual([entry("NBF-1").phase, entry("NBF-1").plan, entry("NBF-1").planned], ["queued", undefined, undefined], "not marked as a plan nobody agreed");
  await pool.tick();
  assert.equal(entry("NBF-1").phase, "running");
  const nbf1BriefPath = join(ticketDirectory(settings, "NBF-1"), "brief.md");
  assert.match(readFileSync(nbf1BriefPath, "utf8"), /^# NBF-1: NBF-1\n/);
});

test("a plan attached without the planner's state still sends the ticket to be worked, and the board's log says why its state stayed", async () => {
  const tracker: TicketSource = { ...source, attachPlan: async () => "NBF-1's team has no state named Planned, so it stays in Todo" };
  const written = await captureStderr(async () => {
    const made = setup({ max: 1, keys: ["NBF-1"], tickets: PLANNER, source: tracker, planFirst: ["NBF-1"] });
    await plannedRun(made);
    await settled();
    assert.deepEqual([made.entry("NBF-1").plan, made.entry("NBF-1").planned], [undefined, true]);
  });
  assert.ok(written.includes("ticket:serve: NBF-1's team has no state named Planned, so it stays in Todo\n"));
});

test("a run whose plugin is installed only for another folder is not started, and says how to install it for every folder", async () => {
  const record = join(temporaryDirectory("ticket-plugins-"), "installed_plugins.json");
  writeFileSync(record, JSON.stringify({ version: 2, plugins: { "nbl-ui@applied-ai": [{ scope: "project", projectPath: "/work", installPath: "/cache/nbl-ui/0.17.0" }] } }));
  const { fakeHerdr, entry } = await startedRun({ tickets: { plugins: ["nbl-ui@applied-ai"] }, pluginRecord: record });
  const outcome = entry("NBF-1").outcome;
  assert.equal(outcome?.kind, "crashed");
  assert.match(outcome?.kind === "crashed" ? outcome.reason : "", /nbl-ui@applied-ai is installed only for \/work, so a worker in .* runs without it: install it for every folder with `claude plugin install nbl-ui@applied-ai --scope user`/);
  assert.equal(fakeHerdr.calls.some((commandArguments) => commandArguments.includes("start")), false, "no worker was started");
});

/** A plugin installed for the user, whose files hold `manifest` when it is given one, and the record that names those files. */
function installedPlugin(manifest: unknown = null): string {
  const root = temporaryDirectory("ticket-plugin-contract-");
  const install = join(root, "cache", "a11ign", "1.0.0");
  mkdirSync(join(install, ".claude-plugin"), { recursive: true });
  if (manifest !== null) writeFileSync(join(install, ".claude-plugin", "plugin.json"), JSON.stringify(manifest));
  const record = join(root, "installed_plugins.json");
  writeFileSync(record, JSON.stringify({ version: 2, plugins: { "a11ign@m": [{ scope: "user", installPath: install }] } }));
  return record;
}
const contractManifest = (needs: unknown) => ({ name: "a11ign", metadata: { agentOrg: { contract: "1.0", agentOrg: ">=0.0.0 <1.0.0", provides: {}, needs } } });

test("a run whose plugin declares a contract the host's keys do not meet is not started, and the mismatch is named", async () => {
  const { fakeHerdr, entry } = await startedRun({ tickets: { plugins: ["a11ign@m"] }, pluginRecord: installedPlugin(contractManifest({ connectors: ["^mcp__linear__get_"] })) });
  const { outcome } = entry("NBF-1");
  assert.deepEqual([outcome?.kind, fakeHerdr.calls.some((commandArguments) => commandArguments.includes("start"))], ["crashed", false], "refused before any worker started");
  assert.match(outcome?.kind === "crashed" ? outcome.reason : "", /^a11ign@m needs the connector tools matched by \^mcp__linear__get_, which tickets\.connectors does not allow: add the pattern to tickets\.connectors\.$/);
});

test("a run whose plugin's contract the host's keys meet starts, and so does one whose plugin declares no contract", async () => {
  const matched = await startedRun({ tickets: { plugins: ["a11ign@m"], connectors: ["^mcp__linear__get_"] }, pluginRecord: installedPlugin(contractManifest({ connectors: ["^mcp__linear__get_"] })) });
  assert.deepEqual([matched.entry("NBF-1").outcome, matched.fakeHerdr.calls.some((commandArguments) => commandArguments.includes("start"))], [undefined, true]);
  const none = await startedRun({ tickets: { plugins: ["a11ign@m"] }, pluginRecord: installedPlugin() });
  assert.deepEqual([none.entry("NBF-1").outcome, none.fakeHerdr.calls.some((commandArguments) => commandArguments.includes("start"))], [undefined, true]);
});
