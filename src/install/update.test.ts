// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- git runs in a remote this file builds; the dependency installs and the services are stand-ins (`update-fixture.ts`)
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { temporaryDirectory } from "../lib/temporary-fixture.ts";
import { STARTING_POLL_MS, STARTING_WAIT_MS, didUpdate } from "./update.ts";
import { readLiveRuns, readStartingRuns } from "./instance-queue.ts";
import { currentVersionName } from "./tool-copy/tool-install.ts";
import { pluginUpkeep } from "./programs/plugin-upkeep.ts";
import { fakePluginDependencies } from "../plugins/fakes/dependencies.ts";
import type { PluginDependencies } from "../plugins/manifest.ts";
import { parseTicketSettings } from "../ticket-mode/settings/settings.ts";
import { installed } from "./update/installed-rig-fixture.ts";
import type { GhRun, PluginsKeptCase, ProgramRun, StartingAfter } from "./update.types.ts";

test("update moves to the newest release by numeric order, and restarts only the service that was running", () => {
  const rig = installed({ states: { instance: "running", ui: "stopped" } });
  assert.equal(didUpdate({ version: undefined, channel: "release" }, rig.deps()), true);
  assert.equal(currentVersionName(rig.tool), "v0.10.0", "v0.10.0 is newer than v0.2.0, which a lexical sort gets backwards");
  assert.deepEqual(rig.restarted, ["instance"]);
});

test("update leaves a running listener that restarts itself at a quiet moment, and says so; the instance still restarts", () => {
  const rig = installed({ states: { instance: "running", listener: "running" } });
  rig.state.restartsItself.push("listener");
  didUpdate({ version: undefined, channel: "release" }, rig.deps());
  assert.deepEqual(rig.restarted, ["instance"]);
  assert.ok(rig.said.some((line) => line.startsWith("left the listener service running: it restarts itself")), rig.said.join("\n"));
});

test("update restarts a running listener that does not say it restarts itself", () => {
  const rig = installed({ states: { instance: "running", listener: "running" } });
  didUpdate({ version: undefined, channel: "release" }, rig.deps());
  assert.deepEqual([...rig.restarted].toSorted((a, b) => (a < b ? -1 : Number(a > b))), ["instance", "listener"]);
});

test("update --version moves to that release, and restarts nothing when no service runs", () => {
  const rig = installed({ states: { instance: "stopped" } });
  didUpdate({ version: "v0.2.0", channel: "release" }, rig.deps());
  assert.equal(currentVersionName(rig.tool), "v0.2.0");
  assert.deepEqual(rig.restarted, []);
});

test("update at the release it is at restarts nothing, builds nothing, and says nothing is newer", () => {
  const rig = installed();
  didUpdate({ version: undefined, channel: "release" }, rig.deps());
  rig.restarted.length = 0;
  rig.installs.length = 0;
  rig.said.length = 0;
  assert.equal(didUpdate({ version: undefined, channel: "release" }, rig.deps()), false);
  assert.deepEqual([rig.restarted, rig.installs], [[], []]);
  assert.deepEqual(rig.said, ["atomaut is at v0.10.0: nothing newer"]);
});

test("a host.json toolVersion pins the release when no --version is given, and --version wins", () => {
  const rig = installed();
  didUpdate({ version: undefined, channel: "release" }, rig.deps({ pinned: () => "v0.2.0" }));
  assert.equal(currentVersionName(rig.tool), "v0.2.0");
  didUpdate({ version: "v0.10.0", channel: "release" }, rig.deps({ pinned: () => "v0.2.0" }));
  assert.equal(currentVersionName(rig.tool), "v0.10.0");
});

test("update refuses a tag that is not a release, --version with --channel main, a release the remote does not hold, and says it does not fall back to main", () => {
  const rig = installed();
  assert.throws(() => didUpdate({ version: "v0.2", channel: "release" }, rig.deps()), /not a release tag/);
  assert.throws(() => didUpdate({ version: "v0.2.0", channel: "main" }, rig.deps()), /give one of them/);
  assert.throws(() => didUpdate({ version: "v9.9.9", channel: "release" }, rig.deps()), /v9\.9\.9 is not a release it holds.*does not fall back to main/);
  assert.equal(currentVersionName(rig.tool), "v0.1.0");
});

test("the status the update leaves says what is installed and what is newest, with the date it was cut", () => {
  const rig = installed();
  didUpdate({ version: undefined, channel: "release" }, rig.deps());
  const status = rig.statuses.at(-1);
  assert.deepEqual([status?.channel, status?.installed, status?.latest], ["release", "v0.10.0", "v0.10.0"]);
  assert.match(status?.latestSince ?? "", /^\d{4}-\d{2}-\d{2}T/);
});

test("A11-90: a status that cannot be written after the move still restarts the services that ran the old version", () => {
  const rig = installed({ states: { instance: "running", ui: "running" } });
  assert.throws(() => didUpdate({ version: undefined, channel: "release" }, rig.deps({ status: { write: () => { throw new Error("EACCES: status"); } } })), /EACCES: status/);
  assert.equal(currentVersionName(rig.tool), "v0.10.0");
  assert.deepEqual(rig.restarted, ["instance", "ui"]);
});

test("update restarts the services that run the tool, not herdr, the web terminal or the auto-update timer that ran it", () => {
  const rig = installed({ states: { herdr: "running", instance: "running", ui: "running", terminal: "running", "auto-update": "running" } });
  assert.equal(didUpdate({ version: undefined, channel: "release" }, rig.deps()), true);
  assert.deepEqual(rig.restarted, ["instance", "ui"]);
});

/**
 * A queue entry for a ticket in a phase, in a batch when it has one.
 * @param key the ticket's key
 * @param phase the phase the entry is in
 * @param batch the batch the entry belongs to, if any
 */
const entry = (key: string, phase: string, batch?: string) => ({ ticket: { key }, repos: [], model: "opus", effort: "high", phase, queuedAt: 0, ...(batch ? { batch } : {}) });

/** A host file naming a state directory with a `tickets` folder for the queue file: what the readers of the queue file are tested against.
 * @param prefix the prefix of the temporary folder's name
 */
function queueDirectory(prefix: string) {
  const root = temporaryDirectory(prefix);
  const host = join(root, "host.json");
  const stateDirectory = join(root, "state");
  writeFileSync(host, JSON.stringify({ clones: { a: "/r/a" }, stateDir: stateDirectory }));
  mkdirSync(join(stateDirectory, "tickets"), { recursive: true });
  return { root, host, stateDir: stateDirectory, entry };
}

/** An install with `starting` runs that the poll `startingAfter` says have cleared, and the pauses seen when each service was restarted. A restart that finds a run `starting` has nothing of it in herdr, so the update holds the restart back for a moment. */
function restartedWhileStarting(starting: number | null, startingAfter?: StartingAfter) {
  const rig = installed({ states: { instance: "running", ui: "running" } });
  rig.restarted.length = 0;
  rig.state.starting = starting;
  rig.state.startingAfter = startingAfter;
  const pausesAtRestart: number[] = [];
  const dependencies = rig.deps({ restart: (name) => { rig.restarted.push(name); pausesAtRestart.push(rig.state.pauses.length); } });
  assert.equal(didUpdate({ version: undefined, channel: "release" }, dependencies), true);
  return { rig, pausesAtRestart };
}

test("A11-294: the update restarts the instance only once no run is starting: it polls until the count is zero", () => {
  const { rig, pausesAtRestart } = restartedWhileStarting(2, (pauses) => (pauses >= 3 ? 0 : 2));
  assert.deepEqual(rig.state.pauses, [STARTING_POLL_MS, STARTING_POLL_MS, STARTING_POLL_MS], "polled three times, each a pause of the poll interval");
  assert.deepEqual(rig.restarted, ["instance", "ui"]);
  assert.deepEqual(pausesAtRestart, [3, 3], "both restarts came after the third poll found no run starting");
  assert.ok(rig.said.some((line) => /2 runs are starting, so the restart of the instance waits/.test(line)));
});

test("A11-294: the wait is capped at two minutes: a run still starting then does not hold the restart, and the update says so", () => {
  const { rig, pausesAtRestart } = restartedWhileStarting(1);
  assert.equal(STARTING_WAIT_MS, 120_000);
  assert.equal(rig.state.pauses.length, STARTING_WAIT_MS / STARTING_POLL_MS, "polled until two minutes had passed");
  assert.equal(rig.state.pauses.reduce((total, ms) => total + ms, 0), 120_000);
  assert.deepEqual(rig.restarted, ["instance", "ui"], "and then restarted");
  assert.deepEqual(pausesAtRestart, [24, 24]);
  assert.ok(rig.said.some((line) => /1 run is still starting after 120 seconds, so the instance restarts and the board queues it again/.test(line)));
});

test("A11-294: with no run starting, or a queue that cannot be read, the update restarts at once and waits for nothing", () => {
  for (const starting of [0, null]) {
    const { rig, pausesAtRestart } = restartedWhileStarting(starting);
    assert.deepEqual([rig.state.pauses, pausesAtRestart], [[], [0, 0]], `starting ${starting}`);
  }
});

test("A11-294: `--force` applies at once: it waits for no start before it restarts", () => {
  const rig = installed({ states: { instance: "running", ui: "running" } });
  rig.state.starting = 1;
  rig.release("0.11.0", { summary: "Breaking: the queue file moves" });
  rig.restarted.length = 0;
  assert.equal(didUpdate({ version: undefined, channel: "release", force: true }, rig.deps()), true);
  assert.deepEqual([rig.state.pauses, rig.restarted], [[], ["instance", "ui"]]);
});

test("A11-294: a service list without the instance (the ui alone ran) waits for no start", () => {
  const rig = installed({ states: { ui: "running" } });
  rig.state.starting = 1;
  rig.restarted.length = 0;
  didUpdate({ version: undefined, channel: "release" }, rig.deps());
  assert.deepEqual([rig.state.pauses, rig.restarted], [[], ["ui"]]);
});

test("A11-294: the starting runs are read from the queue file: a batch is one run, and the publish run and a new-ticket run count while they start", () => {
  const { root, host, stateDir, entry } = queueDirectory("update-starting-");
  const queue = { max: 3, paused: false, entries: [entry("A-1", "running"), entry("A-2", "starting"), entry("A-3", "queued"), entry("A-4", "starting", "b1"), entry("A-5", "starting", "b1")] };
  const write = (extra: object) => writeFileSync(join(stateDir, "tickets", "queue.json"), JSON.stringify({ ...queue, ...extra }));
  const environment = { ATOMAUT_HOST: host, HOME: root };
  write({});
  assert.equal(readStartingRuns(environment), 2, "one run and one batch's run; running and queued are not starting");
  write({ publish: { id: "p1", keys: [], prs: [], phase: "starting", queuedAt: 0 } });
  assert.equal(readStartingRuns(environment), 3, "the publish run counts");
  assert.equal(readStartingRuns({ ATOMAUT_HOST: join(root, "none.json"), HOME: root }), null);
});

test("the live runs are read from the queue file in the state directory the host file names, and none is null without a host file", () => {
  const { root, host, stateDir, entry } = queueDirectory("update-live-");
  writeFileSync(join(stateDir, "tickets", "queue.json"), JSON.stringify({ max: 3, paused: false,
    entries: [entry("A-1", "running"), entry("A-2", "starting"), entry("A-3", "queued"), entry("A-4", "finished"), entry("A-5", "running", "b1"), entry("A-6", "running", "b1")] }));
  assert.equal(readLiveRuns({ ATOMAUT_HOST: host, HOME: root }), 3, "two runs and one batch's run; queued and finished are not live");
  assert.equal(readLiveRuns({ ATOMAUT_HOST: join(root, "none.json"), HOME: root }), null);
});

test("A11-106: update keeps what the plugins keep true, the stacking extension among it, whether `current` moved or did not, with runs live or none", () => {
  for (const [live, moved] of [[0, true], [3, true]] as const) assertPluginsKept({ live, moved });
});

function assertPluginsKept({ live, moved }: PluginsKeptCase): void {
  const rig = installed();
  rig.state.live = live;
  const ensured: string[] = [];
  assert.equal(didUpdate({ version: undefined, channel: "release" }, rig.deps({ upkeep: () => { ensured.push("ensured"); return []; } })), moved);
  assert.deepEqual(ensured, ["ensured"], `live ${live}, moved ${moved}`);
  assert.equal(didUpdate({ version: undefined, channel: "release" }, rig.deps({ upkeep: () => { ensured.push("again"); return []; } })), false);
  assert.equal(ensured.length, 2, "and when nothing moved");
}

test("A11-106: an extension that was installed is said, and one that could not be installed is said as missing, without failing the update", () => {
  const installedNow = installed();
  assert.equal(didUpdate({ version: undefined, channel: "release" }, installedNow.deps({ upkeep: () => [{ ok: true, detail: "installed the github/gh-stack extension (v0.2.1)" }] })), true);
  assert.ok(installedNow.said.includes("atomaut update: installed the github/gh-stack extension (v0.2.1)"));

  const missing = installed({});
  assert.equal(didUpdate({ version: undefined, channel: "release" }, missing.deps({ upkeep: () => [{ ok: false, detail: "the github/gh-stack extension is missing and could not be installed: could not reach github.com" }] })), true, "the move still happens: a failed extension does not stop it");
  assert.deepEqual(missing.errors, ["atomaut update: the github/gh-stack extension is missing and could not be installed: could not reach github.com"]);
});

test("A11-106: what the plugins keep is kept even when the update refuses, and its failure never replaces the refusal", () => {
  const refused = installed({});
  assert.throws(() => didUpdate({ version: "v0.2", channel: "release" }, refused.deps({ upkeep: () => [{ ok: false, detail: "the github/gh-stack extension is missing and could not be installed: no network" }] })), /not a release tag/);
  assert.equal(refused.errors.length, 1);
});

const settingsFor = (tickets: Record<string, unknown> = {}) => parseTicketSettings({ clones: { netbox: "/src/netbox" }, stateDir: "/state", tickets });

test("A11-160: the upkeep asks the code host plugin to keep the stacking extension, as the workers' account, and reads no tracker key for it", async () => {
  const programs: ProgramRun[] = [];
  const exec: PluginDependencies["exec"] = (file, arguments_, options) => {
    programs.push({ file, args: arguments_, env: options?.env });
    return { status: 0, stdout: "", stderr: "" };
  };
  const upkeep = await pluginUpkeep(settingsFor(), { env: {}, deps: fakePluginDependencies({ exec }) });
  assert.equal(programs.length, 0, "nothing runs until the update is done: the modules are imported, not built");
  const said = upkeep();
  assert.deepEqual([...new Set(programs.map(({ file }) => file))], ["gh"], "only gh is run: the Linear key is not read from the Keychain to ask what it keeps");
  assert.deepEqual(programs.map(({ args }) => args.join(" ")), ["extension list", "extension install github/gh-stack", "extension list"], "the extension is missing, so it is installed, and read back");
  assert.deepEqual(said.map(({ ok }) => ok), [false], "and the read-back found none, which is said as an error");
  assert.match(said[0].detail, /the github\/gh-stack extension is missing and could not be installed: the install succeeded, but the extension list does not show github\/gh-stack/);
});

test("A11-160: a host whose extension is listed keeps nothing to say, and one that names the workers' account runs gh as it", async () => {
  const programs: GhRun[] = [];
  const exec: PluginDependencies["exec"] = (_file, arguments_, options) => {
    programs.push({ args: arguments_, env: options?.env });
    return { status: 0, stdout: "gh stack  github/gh-stack  v0.2.1\n", stderr: "" };
  };
  const upkeep = await pluginUpkeep(settingsFor({ providers: { codeHost: { provider: "github", gh: { workers: "/home/agent/workers" } } } }), { env: {}, deps: fakePluginDependencies({ exec }) });
  assert.deepEqual(upkeep(), []);
  assert.deepEqual(programs, [{ args: ["extension", "list"], env: { GH_CONFIG_DIR: "/home/agent/workers/gh" } }]);
});

test("A11-160: a host file that does not read as ticket settings still has the extension kept, for the account it names or the person's own, as update always kept it", async () => {
  const runs: GhRun[] = [];
  const exec: PluginDependencies["exec"] = (_file, arguments_, options) => {
    runs.push({ args: arguments_, env: options?.env });
    return { status: 0, stdout: 'x  github/gh-stack  v0.2.1\n', stderr: "" };
  };
  const keepFor = async (hostText: string | null) => (await pluginUpkeep(null, { env: {}, deps: fakePluginDependencies({ exec }), hostText }))();
  runs.length = 0;
  assert.deepEqual(await keepFor(JSON.stringify({ gh: { workers: "/home/agent/workers" }, tickets: { providers: { codeHost: { provider: "github" } } } })), []);
  assert.deepEqual(runs, [{ args: ["extension", "list"], env: { GH_CONFIG_DIR: "/home/agent/workers/gh" } }], "a file with no clones, which the settings reader refuses, still names the workers' account");
  const runsFor = async (hostText: string | null) => {
    runs.length = 0;
    await keepFor(hostText);
    return runs;
  };
  for (const text of [null, "{ not json", JSON.stringify({ tickets: { providers: { codeHost: { provider: "gitlab" } } } })]) {
    assert.deepEqual(await runsFor(text), [{ args: ["extension", "list"], env: {} }], `${text}: no host file, one that is not JSON, and one the reader refuses are the person's own gh account`);
  }
});

/**
 * The modules a test imports: the linear plugin cannot be imported, and every other one keeps nothing and throws from its keep.
 * @param url the module's address
 */
const importingPlugins = async (url: string): Promise<unknown> => {
  if (url.endsWith("/plugins/linear/index.ts")) throw new Error("cannot import");
  return { create: () => ({}), doctorChecks: () => [], onboardSteps: [], keep: () => { throw new Error("gh exploded"); } };
};

test("A11-160: a plugin that cannot be imported, and a keep that throws, are said as errors and never raised", async () => {
  const said = (await pluginUpkeep(settingsFor(), { env: {}, deps: fakePluginDependencies(), importModule: importingPlugins }))();
  assert.deepEqual(said.map(({ ok, detail }) => [ok, detail]), [
    [false, "the tracker plugin linear was refused: cannot import"],
    [false, "the github plugin could not be kept up: gh exploded"],
    [false, "the local plugin could not be kept up: gh exploded"],
  ], "and the exposure the host enables is imported to ask what it keeps too");
});
