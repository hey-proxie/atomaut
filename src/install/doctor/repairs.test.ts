/**
 * no-token: none -- every check's reading is injected: no `node`, PATH, Keychain, service manager or port is asked
 */

import type { CloneAnswerRun, HostEdit, RepairedOnOptions, RepairedOnRun } from "./repairs.types.ts";
import { byName, dependencies, HOST, recordingSeams, integrationsSaying, INTEGRATIONS, web, newestSeen, hostWith, TERMINAL, hostWithProviders, HOST_WITH_PROJECT, BROWSERS_READY, OLD_ALIAS } from "./fake-machine-fixture.ts";
import { diagnose } from "./diagnose.ts";
import type { DoctorDeps as DoctorDependencies } from "./doctor-dependencies.types.ts";
import { repairAll } from "./doctor-repair.ts";
import { test } from "node:test";
import type { HerdrPlace } from "../herdr/herdr-place.types.ts";
import type { ChromiumReport } from "../programs/chromium.types.ts";
import type { ServiceName, ServiceState } from "../service.ts";
import type { StatusFile } from "../update/update-safety.types.ts";
import type { CurrentName } from "../../plugins/contracts/code-host.types.ts";
import { currentNameOf } from "./machine-dependencies.ts";
import assert from "node:assert/strict";

const checksOf = async (over: Partial<DoctorDependencies> = {}) => byName(await diagnose(dependencies(over)));

/** The calls `doctor --fix` made when the code host answers `answer`, as `cloneWhenHostAnswers` gives them. */
async function callsWhenHostAnswers(answer: string | null | undefined): Promise<string[]> {
  const { calls } = await cloneWhenHostAnswers(answer);
  return calls;
}

/** What `doctor --fix` does on that project when the code host says `repo` is now called `answer` (`undefined`: it has no such operation). Each repository asked about is in `asked`. */
async function cloneWhenHostAnswers(answer: CurrentName | undefined): Promise<CloneAnswerRun> {
  const asked: string[] = [];
  const over = { ...DECLARES_WIDGETS, currentRepositoryName: async (repository: string) => { asked.push(repository); return answer; } };
  const { calls, lines } = await repairedOn(over);
  const cloneOfA11ignWidgetsChecks = await checksOf(over);
  return { calls, lines, asked, row: cloneOfA11ignWidgetsChecks["clone of a11ign/widgets"] };
}

/** A ui build that is not on this machine, at `version` (or none declared). */
const missing = (version: string | null) => ({ uiBuild: () => ({ found: null, declared: true, looked: "/tool/ui-build", version }) });

/**
 * The calls a repair run on `over` made, as `repairedOn` gives them.
 * @param over the machine's readings that the diagnosis starts from
 * @param options how the repair runs
 */
async function callsOn(over: Partial<DoctorDependencies>, options?: RepairedOnOptions): Promise<string[]> {
  const { calls } = await repairedOn(over, options);
  return calls;
}

/**
 * What `doctor --fix` runs on a machine read as `over`, and the lines it says.
 * @param over the machine's readings that the diagnosis starts from
 * @param options how the repair runs
 * @param options.host the host file's text
 * @param options.runsLive whether a run is live on this machine
 * @param options.context whether `doctor` or `update` runs the repair
 */
async function repairedOn(over: Partial<DoctorDependencies>, { host = HOST, runsLive = false, context = "doctor" }: RepairedOnOptions = {}): Promise<RepairedOnRun> {
  const { calls, seams } = recordingSeams(host);
  const lines = await repairAll(await diagnose(dependencies({ ...over, repairs: seams })), { context, dryRun: false, runsLive: () => runsLive });
  return { calls, lines };
}

test("A11-500: a healthy machine has nothing to repair", async () => {
  assert.deepEqual(await repairedOn({}), { calls: [], lines: [] });
});

test("A11-500: a service not registered, refused or not answering is started, and one started by hand is left alone", async () => {
  const unregistered = await repairedOn({ serviceState: () => "not-registered", answers: async () => false, healthy: async () => false });
  assert.deepEqual(unregistered.calls, ["atomaut start instance", "atomaut start ui", "atomaut start terminal", "atomaut start auto-update", "atomaut start watchdog"]);
  const refused = await repairedOn({ unitProblem: (name) => (name === "ui" ? "bad-setting: Unknown key" : null) });
  assert.deepEqual(refused.calls, ["atomaut start ui"]);
  const silent = await repairedOn({ answers: async (port) => port === 4801 });
  assert.deepEqual(silent.calls, ["atomaut start instance"], "a registered instance that does not answer is restarted by its start");
  const byHand = await repairedOn({ serviceState: (name) => (name === "ui" ? "not-registered" : "running") });
  assert.deepEqual(byHand.calls, [], "something answers on the ui's port: which process to stop is not known, so nothing is started over it");
});

test("A11-500: herdr missing is installed at the pin, its service and scope are started, and the --move waits for a quiet board", async () => {
  assert.deepEqual(await callsOn({ which: (name) => (name === "herdr" ? null : `/home/me/.local/bin/${name}`) }), ["install herdr"]);
  const noServer = await repairedOn({ herdrPlace: () => ({ kind: "none" }), serviceState: (name) => (name === "herdr" ? "not-registered" : "running") });
  assert.deepEqual(noServer.calls, ["atomaut start herdr"]);
  const inInstance = { herdrPlace: (): HerdrPlace => ({ kind: "instance", where: "/user.slice/agent-org.service" }) };
  assert.deepEqual(await callsOn(inInstance), ["atomaut start herdr --move"]);
  const live = await repairedOn(inInstance, { runsLive: true });
  assert.deepEqual(live.calls, []);
  assert.match(live.lines.join("\n"), /waits until no run is live.*herdr scope/);
});

test("A11-500: herdr's integrations are installed as the update installs them, and an unreadable herdr status runs the update", async () => {
  const outdated = await repairedOn({ herdrIntegrations: integrationsSaying(INTEGRATIONS.replace("claude: current (v10)", "claude: outdated (v8 < v10)")) });
  assert.deepEqual(outdated.calls, ["herdr integration install claude"]);
  const unreadable = await repairedOn({ herdrIntegrations: () => ({ status: 1, stdout: "", stderr: "herdr: no server" }) });
  assert.deepEqual(unreadable.calls, ["herdr integration install claude", "herdr integration install codex", "herdr integration install opencode"]);
  assert.deepEqual(await callsOn({ herdrStatus: () => ({ kind: "unreadable", why: "not JSON" }) }), ["atomaut update"]);
  const unlisted = await repairedOn({ herdrIntegrations: integrationsSaying("claude: current (v10)\ncodex: current (v8)\n") });
  assert.deepEqual(unlisted.calls, [], "the unlisted opencode integration warns and repairs nothing");
});

test("A11-500, HEY-78: a herdr plugin whose build is gone is reinstalled, and so is one whose install the update recorded as failing, which the update holds; a failed restart runs the update", async () => {
  const unbuilt = await repairedOn({ herdrPlugins: () => web("v0.4.13"), exists: (path) => !path.includes("/.ovis/") && !path.endsWith("/dist") });
  assert.deepEqual(unbuilt.calls, ["reinstall herdr plugin devswha/herdr-web-ui"]);
  assert.deepEqual(unbuilt.lines, ["repaired herdr plugin devswha/herdr-web-ui: reinstalled devswha/herdr-web-ui"]);
  const inUpdate = await repairedOn({ herdrPlugins: () => web("v0.4.13"), exists: (path) => !path.includes("/.ovis/") && !path.endsWith("/dist") }, { context: "update" });
  assert.deepEqual(inUpdate.calls, [], "the update's own upkeep reinstalls it: no second build in the same run");
  assert.match(inUpdate.lines.join("\n"), /^left to `atomaut doctor --fix`, since the update installs a plugin only once per release: herdr plugin devswha\/herdr-web-ui: /);
  const failed = { command: "herdr plugin install devswha/herdr-web-ui --ref v0.4.13 -y", tag: "v0.4.13", output: "error: bun install failed", at: "2026-10-25T09:50:00.000Z" };
  const recorded = await repairedOn({ herdrPlugins: () => web("v0.4.12"), herdrStatus: () => newestSeen("v0.4.13", failed) });
  assert.deepEqual(recorded.calls, ["reinstall herdr plugin devswha/herdr-web-ui at v0.4.13"], "the update does not install the same release again, so the repair does");
  const restart = { ...failed, command: "atomaut start terminal" };
  assert.deepEqual(await callsOn({ herdrPlugins: () => web("v0.4.13"), herdrStatus: () => newestSeen("v0.4.13", restart) }), ["atomaut update"]);
});

test("A11-500: herdr at another version than its pin is frozen, and left for a person", async () => {
  const { calls, lines } = await repairedOn({ herdrVersion: () => "herdr 0.9.1" });
  assert.deepEqual(calls, []);
  assert.match(lines.join("\n"), /^left for a person \(frozen\): herdr version: /);
});

test("A11-500: the drain record, the update status and an install behind are repaired by the update", async () => {
  assert.deepEqual(await callsOn({ drain: () => ({ kind: "unreadable", why: "not JSON" }) }), ["atomaut update"]);
  assert.deepEqual(await callsOn({ updateStatus: () => ({ kind: "unreadable", why: "not JSON" }) }), ["atomaut update"]);
  const behind = { kind: "status", status: { channel: "release", installed: "v0.300.0", latest: "v0.301.0", latestSince: "2026-10-17T00:00:00.000Z", checkedAt: "2026-10-18T09:50:00.000Z" } } as unknown as StatusFile;
  assert.deepEqual(await callsOn({ updateStatus: () => behind }), ["atomaut update"]);
});

test("A11-500: an unreadable flake log is moved aside, so the board starts a new one", async () => {
  const { calls } = await repairedOn({ flakes: () => ({ limit: 3, days: 7, tests: [], unreadable: "not JSON" }) });
  assert.equal(calls.length, 1);
  assert.match(calls[0], /^move aside .*\/tickets\/flakes\.json$/);
});

test("A11-500: a ticket writer that cannot read the tracker has its read tools added to the tracker's connectors", async () => {
  const host = hostWith({ writer: { run: "Run the a11ign:create-ticket skill for this request: {request}, in {dir}." }, connectors: ["^mcp__claude_ai_Linear__save_"], terminal: TERMINAL });
  const { calls } = await repairedOn({ readFile: (path) => (path.endsWith("host.json") ? host : HOST) }, { host });
  assert.equal(calls.length, 1);
  const [edit] = JSON.parse(calls[0].replace(/^edit host /, "")) as HostEdit[];
  assert.deepEqual(edit.path, ["tickets", "connectors"], "the old key the file holds them under");
  assert.equal(edit.value[0], "^mcp__claude_ai_Linear__save_", "what was there is kept");
  assert.ok(edit.value.length > 1 && edit.value.slice(1).every((pattern) => /^\^mcp__.*\$$/.test(pattern)), "each read tool is added as an exact pattern");
});

test("A11-500: tickets.terminal unset is written as onboard writes it", async () => {
  const host = hostWithProviders({ exposure: { provider: "local", port: 4800, uiPort: 4801 } });
  const { calls } = await repairedOn({ readFile: (path) => (path.endsWith("host.json") ? host : HOST) }, { host });
  assert.deepEqual(calls, [`edit host ${JSON.stringify([{ path: ["tickets", "providers", "exposure", "terminal"], value: TERMINAL }])}`]);
});

/** A project that declares `a11ign/widgets`, which the host file holds no clone of. */
const DECLARES_WIDGETS: Partial<DoctorDependencies> = { readFile: (path) => (path.endsWith("host.json") ? HOST_WITH_PROJECT : HOST), declaredRepositories: async () => [{ key: "widgets", repo: "a11ign/widgets" }] };

/** What `doctor --fix` says on that project when the clone fails with `why`. */
async function cloneFailing(why: string): Promise<string[]> {
  const { seams } = recordingSeams();
  const refusing = { ...seams, cloneRepository: () => Promise.reject(new Error(why)) };
  return repairAll(await diagnose(dependencies({ ...DECLARES_WIDGETS, repairs: refusing })), { context: "doctor", dryRun: false, runsLive: () => false });
}

test("A11-500: a declared repository with no clone is cloned, and a clone the code host refuses is left for a person (access)", async () => {
  assert.deepEqual(await callsOn(DECLARES_WIDGETS), ["clone a11ign/widgets"]);
  const lines = await cloneFailing("remote: Repository not found.");
  assert.ok(lines.includes("could not repair clone of a11ign/widgets: left for a person (access): the clone of a11ign/widgets failed: remote: Repository not found."), lines.join("\n"));
});

test("HEY-247: a declared repository the code host now names differently is reported and not cloned", async () => {
  const { calls, lines, asked, row } = await cloneWhenHostAnswers("hey-proxie/widgets");
  assert.deepEqual(asked.slice(0, 1), ["a11ign/widgets"]);
  assert.deepEqual(calls, [], "no clone call");
  assert.match(row.detail, /a11ign\/widgets is now hey-proxie\/widgets, so it is not cloned from its old name/);
  assert.match(row.fix ?? "", /remove or rename a11ign\/widgets in `code` of project\.json \(it is hey-proxie\/widgets now\)/);
  assert.ok(lines.includes("could not repair clone of a11ign/widgets: a11ign/widgets was not cloned: a11ign/widgets is now hey-proxie/widgets, so it is not cloned from its old name (the transfer check would hold it again)"), lines.join("\n"));
});

test("HEY-247: a code host that does not answer clones nothing and says the next pass asks again", async () => {
  const { calls, lines } = await cloneWhenHostAnswers(null);
  assert.deepEqual(calls, []);
  assert.match(lines.join("\n"), /the code host did not answer about a11ign\/widgets \(it may be unreachable, or closed to this account\), so it is not cloned on this pass and the next pass asks again/);
});

test("HEY-247: the same name in other letters, and a code host without the operation, clone as before", async () => {
  assert.deepEqual(await callsWhenHostAnswers("A11ign/Widgets"), ["clone a11ign/widgets"]);
  assert.deepEqual(await callsWhenHostAnswers(undefined), ["clone a11ign/widgets"]);
});

test("HEY-75: a name read that a rate limit refused is said with the time, and nothing is cloned", async () => {
  const { calls, row } = await cloneWhenHostAnswers({ rateLimitedUntil: "2026-12-25T10:32:00Z" });
  assert.deepEqual(calls, []);
  assert.match(row.detail, /; could not check what a11ign\/widgets is called now: rate limited, retry after 2026-12-25T10:32:00Z, so it is not cloned/);
  assert.match(row.fix ?? "", /^add `/);
});

test("HEY-75: doctor reads a name with the operation that says a rate limit, else with the one it had", async () => {
  const limited = { rateLimitedUntil: "2026-12-25T10:32:00Z" };
  const currentRepositoryName = async () => "acme/old";
  assert.deepEqual(await currentNameOf("acme/web", { currentRepositoryName, readRepositoryName: async () => limited }), limited);
  assert.equal(await currentNameOf("acme/web", { currentRepositoryName }), "acme/old");
  assert.equal(await currentNameOf("acme/web", {}), undefined);
});

test("HEY-247: a repository that already has a clone is never asked about", async () => {
  const asked: string[] = [];
  await diagnose(dependencies({ currentRepositoryName: async (repository) => { asked.push(repository); return null; } }));
  assert.deepEqual(asked, []);
});

test("A11-500: an organisation that cannot be listed is left for a person (access)", async () => {
  const { calls, lines } = await repairedOn({ unclonedRepositories: () => ({ unreadable: "HTTP 401" }) });
  assert.deepEqual(calls, []);
  assert.match(lines.join("\n"), /^left for a person \(access\): organisation clones: /);
});

test("A11-500: the UI build is fetched for a release, built in a checkout, and left alone on main", async () => {
  assert.deepEqual(await callsOn(missing("v0.280.0")), ["fetch ui build"]);
  const nullCalls = await callsOn(missing(null));
  assert.equal(nullCalls.length, 1);
  assert.match(nullCalls[0], /^pnpm ui:build in /);
  assert.deepEqual(await callsOn(missing("main-1a2b3c4d")), [], "leaving main is the person's choice of channel");
});

test("A11-500: a missing browser is downloaded, and missing system libraries are left for a person (access)", async () => {
  const missing: ChromiumReport = { builds: [{ build: "chromium", binary: null, missing: [] }, BROWSERS_READY.builds[1]], unchecked: null };
  const download = await repairedOn({ chromium: () => missing });
  assert.equal(download.calls.length, 1);
  assert.match(download.calls[0], /^node .*playwright-core\/cli\.js install chromium$/);
  const lacking: ChromiumReport = { builds: [BROWSERS_READY.builds[0], { build: "chromium-headless-shell", binary: "/cache/shell", missing: ["libcups.so.2"] }], unchecked: null };
  const root = await repairedOn({ chromium: () => lacking });
  assert.deepEqual(root.calls, []);
  assert.match(root.lines.join("\n"), /^left for a person \(access\): chromium headless shell: /);
  assert.deepEqual(await callsOn({ chromium: () => ({ builds: [], unchecked: "no playwright-core" }) }), ["atomaut update"]);
});

test("A11-500: a shell that runs another copy of atomaut is repaired by command:check --fix", async () => {
  assert.deepEqual(await callsOn({ shellCommand: () => OLD_ALIAS }), ["atomaut command:check --fix"]);
});

test("A11-500: a passing row carries no repair, and a reader given no seams gets none but the escalation items", async () => {
  const checks = await diagnose(dependencies({ serviceState: () => "not-registered", answers: async () => false, herdrVersion: () => "herdr 0.9.1" }));
  assert.ok(checks.filter((check) => check.ok && check.warning !== true).every((check) => check.repair === undefined));
  assert.deepEqual(checks.filter((check) => check.repair !== undefined).map((check) => [check.name, check.repair?.item]), [["herdr version", "frozen"]]);
});

test("A11-500: a host file edit never writes a provider block with no provider: with none, the repair fails and says onboard writes it", async () => {
  const writer = { run: "Run the a11ign:create-ticket skill for this request: {request}, in {dir}." };
  const noBlock = JSON.stringify({ clones: { netbox: "/src/netbox" }, tickets: { writer, dependencyEpic: "FAKE-1", providers: { exposure: { provider: "local", port: 4800, uiPort: 4801 } } } });
  const { calls, lines } = await repairedOn({ readFile: (path) => (path.endsWith("host.json") ? noBlock : HOST) }, { host: noBlock });
  assert.ok(lines.some((line) => line.startsWith("could not repair ticket writer: the host file has no tracker block that names its provider")), lines.join("\n"));
  assert.deepEqual(calls, [`edit host ${JSON.stringify([{ path: ["tickets", "providers", "exposure", "terminal"], value: TERMINAL }])}`], "only the terminal is written: the exposure block names its provider");
  const noExposure = JSON.stringify({ clones: { netbox: "/src/netbox" }, tickets: { dependencyEpic: "FAKE-1", providers: { tracker: { provider: "linear", key: { keychain: "agent-org-linear" }, ticketLabel: "Ticket mode" } } } });
  const terminal = await repairedOn({ readFile: (path) => (path.endsWith("host.json") ? noExposure : HOST) }, { host: noExposure });
  assert.ok(terminal.lines.some((line) => line.startsWith("could not repair terminal address: the host file has no exposure block that names its provider")), terminal.lines.join("\n"));
  assert.ok(terminal.calls.every((call) => !call.startsWith("edit host")));
});

test("A11-500: the connectors are added to both lists the tracker's patterns are read from, so the two never differ", async () => {
  const { connectorEdits } = await import("./rows/ticket-writer-row.ts");
  const host = { tickets: { connectors: ["^a$"], providers: { tracker: { provider: "linear", connectors: ["^a$"] } } } };
  assert.deepEqual(connectorEdits(host, ["^a$", "^b$"]), [
    { path: ["tickets", "providers", "tracker", "connectors"], value: ["^a$", "^b$"] },
    { path: ["tickets", "connectors"], value: ["^a$", "^b$"] },
  ]);
  assert.deepEqual(connectorEdits({ tickets: { providers: { tracker: { provider: "linear" } } } }, ["^b$"]), [{ path: ["tickets", "providers", "tracker", "connectors"], value: ["^b$"] }]);
  assert.deepEqual(connectorEdits(host, ["^a$"]), []);
});

test("A11-500: a running instance that does not answer is restarted only with no live run; one that is not running is started at once", async () => {
  const silent = { answers: async (port: number) => port === 4801 };
  const live = await repairedOn(silent, { runsLive: true });
  assert.deepEqual(live.calls, [], "a restart of the instance would end the runs in it");
  assert.match(live.lines.join("\n"), /waits until no run is live.*instance answering/);
  assert.deepEqual(await callsOn(silent), ["atomaut start instance"]);
  const down = await repairedOn({ serviceState: (name) => (name === "instance" ? "not-registered" : "running"), answers: async (port) => port === 4801 }, { runsLive: true });
  assert.deepEqual(down.calls, ["atomaut start instance"], "an instance that is not running has no run to interrupt");
});

test("A11-500: a service that is not running is started by doctor --fix, and left as it is by the update, since it may be a person's choice", async () => {
  const stopped = { serviceState: (name: ServiceName): ServiceState => (name === "ui" ? "stopped" : "running"), answers: async (port: number) => port !== 4801 };
  assert.deepEqual(await callsOn(stopped), ["atomaut start ui"]);
  const byUpdate = await repairedOn(stopped, { context: "update" });
  assert.deepEqual(byUpdate.calls, [], "the update undoes no `atomaut stop`");
  assert.match(byUpdate.lines.join("\n"), /left as it is by the update.*ui answering/);
  const optedOut = { serviceState: (name: ServiceName): ServiceState => (name === "terminal" || name === "auto-update" ? "not-registered" : "running"), healthy: async () => false };
  assert.deepEqual(await callsOn(optedOut, { context: "update" }), [], "`onboard --no-terminal` and `--no-auto-update` are not undone by the update");
  assert.deepEqual(await callsOn(optedOut), ["atomaut start terminal", "atomaut start auto-update"]);
  const silentUi = { answers: async (port: number) => port !== 4801 };
  assert.deepEqual(await callsOn(silentUi, { context: "update" }), ["atomaut start ui"], "a running ui that does not answer is restarted by the update");
});

test("A11-500: only a clone the code host refuses is left for a person (access)", async () => {
  const lines = await cloneFailing("the clone of a11ign/widgets took more than 600 seconds");
  assert.ok(lines.includes("could not repair clone of a11ign/widgets: the clone of a11ign/widgets failed: the clone of a11ign/widgets took more than 600 seconds"), lines.join("\n"));
});
