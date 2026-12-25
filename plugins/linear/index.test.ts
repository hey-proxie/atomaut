// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the plugin is handed fake deps: no Keychain, program, file or network is touched
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { temporaryDirectory } from "../../src/lib/temporary-fixture.ts";
import { fakePluginDependencies } from "../../src/plugins/fakes/dependencies.ts";
import { fakePluginRepairs } from "../../src/plugins/fakes/repairs.ts";
import type { Runnable } from "../../src/install/doctor/doctor-repair.types.ts";
import { loadEnabled } from "../../src/plugins/loader.ts";
import { defaultCatalog, pluginNamed } from "../../src/plugins/registry.ts";
import { resolveProviders } from "../../src/ticket-mode/providers/providers.ts";
import { createFakeTracker } from "../../src/plugins/fakes/tracker.ts";
import { repairAll } from "../../src/install/doctor/doctor-repair.ts";
import { trackerRows } from "./checks.ts";
import type { TrackerPreflight } from "./checks.types.ts";
import { create, doctorChecks, onboardSteps } from "./index.ts";
import type { AskedRequest, AssignedImplementation, CallOptions, SentOperation, SentRequest } from "./index.types.ts";
import { newTeam, stubLinear } from "./stub.ts";

const KEY = "lin_api_SECRETSECRETSECRET";
const MCP = "Checking MCP server health…\n\nlinear: https://mcp.linear.app/mcp (HTTP) - ✔ Connected\n";

/**
 * Fake deps whose `security` prints the key (or fails) and whose `claude mcp list` prints `mcp` (or cannot run).
 * @param given the fake deps' answers
 * @param given.key the key `security` prints, or null when it cannot be found
 * @param given.mcp the output of `claude mcp list`, or null when `claude` cannot run
 * @param given.files the files the fake deps can read, by path
 * @param given.modes the file modes the fake deps report, by path
 */
const dependenciesWith = ({ key = KEY as string | null, mcp = MCP as string | null, files = {} as Record<string, string>, modes = {} as Record<string, number> } = {}) => fakePluginDependencies({
  exec: (file, arguments_) => {
    if (file === "security") return key === null ? { status: 44, stdout: "", stderr: "could not be found" } : { status: 0, stdout: `${key}\n`, stderr: "" };
    if (file === "claude" && arguments_.join(" ") === "mcp list") return mcp === null ? { status: null, stdout: "", stderr: "not found" } : { status: 0, stdout: mcp, stderr: "" };
    return { status: null, stdout: "", stderr: "cannot start" };
  },
  readFile: (path) => files[path] ?? (() => { throw new Error("ENOENT"); })(),
  mode: (path) => modes[path] ?? null,
});

test("the registry finds the plugin as the bundled tracker linear, from its manifest alone, and the manifest brings its settings, tooling and writer", () => {
  const plugin = pluginNamed(defaultCatalog(), "linear");
  assert.ok(plugin !== undefined);
  assert.deepEqual([plugin.concern, plugin.where, plugin.contract, plugin.entry], ["tracker", "bundled", "1.16", "index.ts"]);
  assert.deepEqual(Object.keys(plugin.settings), ["key", "key.path", "key.keychain", "connectors", "workingState", "plannedState", "ticketLabel", "takenStates"],
    "the entries the Settings page drew for the tracker, in the order it drew them");
  for (const [name, entry] of Object.entries(plugin.settings)) assert.equal(entry.key, `tickets.providers.tracker.${name}`);
  assert.deepEqual(plugin.tooling.connectors, ["^mcp__linear__(get|list|search|extract)_", "^mcp__linear__save_comment$"], "the read-only connectors, and a comment on a ticket: never a save of an issue");
  assert.deepEqual(plugin.tooling.mcpServers, ["linear"]);
  assert.deepEqual(plugin.tooling.writer?.createTool, "mcp__linear__save_issue");
  assert.deepEqual(plugin.tooling.writer?.attachTools, ["mcp__linear__prepare_attachment_upload", "mcp__linear__create_attachment_from_upload"]);
  assert.deepEqual(plugin.tooling.writer?.priorities, { urgent: 1, high: 2, medium: 3, low: 4, none: 0 });
  for (const connector of plugin.tooling.connectors) assert.equal(connector.startsWith("^mcp__linear__"), true);
  for (const pattern of plugin.tooling.connectors) assert.equal(new RegExp(pattern).test(plugin.tooling.writer!.createTool), false, `${pattern} lets a worker call the create tool`);
});

test("the plugin has no dependencies and its entry exports what the loader needs", () => {
  assert.equal(typeof create, "function");
  assert.equal(typeof doctorChecks, "function");
  assert.deepEqual(onboardSteps.map(({ name }) => name), ["key location", "key storage", "mcp registration", "read connectors"]);
  for (const step of onboardSteps) assert.ok(step.explain.length > 0, step.name);
});

test("the loader loads the plugin for the default host, builds its source from the Keychain, and never prints the key", async () => {
  const providers = resolveProviders({ tickets: {} });
  const log: string[] = [];
  const result = await loadEnabled(providers, defaultCatalog(), { deps: { ...dependenciesWith(), log: (line) => { log.push(line); } } });
  assert.deepEqual(result.refusals, []);
  assert.deepEqual(result.loaded.map(({ plugin }) => plugin.name), ["linear", "github", "local"], "the default host enables the bundled code host beside the tracker (A11-160), and the bundled exposure (A11-162)");
  assert.equal(typeof (result.loaded[0].implementation as AssignedImplementation).assigned, "function");
  assert.equal(log.join("\n").includes(KEY), false);
});

test("create reads the key where the block says, sends it only to Linear, and refuses a key it cannot read or a shape it does not know, naming the Keychain command", async () => {
  const sent: SentRequest[] = [];
  const fetch = (async (url: string, init: RequestInit = {}) => {
    sent.push({ url, authorization: (init.headers as Record<string, string>).Authorization });
    return Response.json({ data: { viewer: { id: "u-1", name: "Dan Beck", email: null } } }, { status: 200 });
  }) as typeof globalThis.fetch;
  const source = create({}, { ...dependenciesWith(), fetch });
  assert.equal(await source.viewer!(), "Dan Beck");
  assert.deepEqual(sent, [{ url: "https://api.linear.app/graphql", authorization: KEY }]);
  const onFile = create({ key: { path: "/k/linear.key" } }, { ...dependenciesWith({ files: { "/k/linear.key": `${KEY}\n` } }), fetch });
  assert.equal(await onFile.viewer!(), "Dan Beck");
  assert.throws(() => create({}, dependenciesWith({ key: null })), /no Linear key in the Keychain under agent-org-linear\. Store one with: security add-generic-password -a "\$USER" -s agent-org-linear -w/);
  assert.throws(() => create({ key: { path: "relative" } }, dependenciesWith()), /tickets\.providers\.tracker\.key\.path must be an absolute path/);
  assert.throws(() => create({ key: "file" }, dependenciesWith()), /tickets\.providers\.tracker\.key must be \{ "keychain"/);
});

test("A11-359: create sends every call through the deps' fresh-connection fetch when it has one, and through `fetch` when it has not", async () => {
  const seen: string[] = [];
  const answer = (name: string) => (async () => { seen.push(name); return Response.json({ data: { viewer: { id: "u-1", name: "Dan Beck", email: null } } }, { status: 200 }); }) as typeof globalThis.fetch;
  await create({}, { ...dependenciesWith(), fetch: answer("pooled"), freshFetch: answer("fresh") }).viewer!();
  await create({}, { ...dependenciesWith(), fetch: answer("pooled") }).viewer!();
  assert.deepEqual(seen, ["fresh", "pooled"]);
});

test("A11-359: only the board's process keeps the count of calls in the state folder: a short-lived one leaves the board's alone", async () => {
  const directory = temporaryDirectory("linear-record-");
  const answer = (async () => Response.json({ data: { viewer: { id: "u-1", name: "Dan Beck", email: null } } }, { status: 200 })) as typeof globalThis.fetch;
  const callWith = async (extra: CallOptions) => { await create({}, { ...dependenciesWith(), stateDir: directory, fetch: answer, ...extra }).viewer!(); };
  await callWith({});
  assert.equal(existsSync(join(directory, "linear-calls.json")), false, "a process that is not the board writes no count");
  await callWith({ recordCalls: true });
  assert.equal(existsSync(join(directory, "linear-calls.json")), true, "the board does");
});

/**
 * The rows of doctor, by name, for the deps and the settings given.
 * @param dependencies the deps doctor is run with
 * @param settings the settings doctor is run with
 */
const rows = async (dependencies: ReturnType<typeof dependenciesWith>, settings = {}) => {
  const checks = await doctorChecks(settings, dependencies);
  return Object.fromEntries(checks.map((row) => [row.name, row]));
};

test("the plugin's rows are the ones doctor had: the key is readable, and Linear's MCP is connected, each with its own fix", async () => {
  const working = await rows(dependenciesWith());
  assert.deepEqual(Object.keys(working), ["tracker key", "linear mcp", "linear calls", "tracker states", "ticket label", "dependency epic"]);
  assert.deepEqual([working["tracker key"].ok, working["tracker key"].detail], [true, "readable from Keychain service agent-org-linear"]);
  assert.deepEqual([working["linear mcp"].ok, working["linear mcp"].detail], [true, "linear: https://mcp.linear.app/mcp (HTTP) - ✔ Connected"]);
  assert.equal(JSON.stringify(working).includes(KEY), false, "the key is never in a row");
  const noKey = await rows(dependenciesWith({ key: null }));
  assert.equal(noKey["tracker key"].fix, "security add-generic-password -a \"$USER\" -s agent-org-linear -w");
  const noFile = await rows(dependenciesWith({}), { key: { path: "/k/linear.key" } });
  assert.equal(noFile["tracker key"].fix, "write your Linear personal API key to /k/linear.key with mode 600, or run `atomaut onboard`");
  const open = await rows(dependenciesWith({ files: { "/k/linear.key": KEY }, modes: { "/k/linear.key": 0o644 } }), { key: { path: "/k/linear.key" } });
  assert.deepEqual([open["tracker key"].ok, open["tracker key"].detail, open["tracker key"].fix], [false, "/k/linear.key can be read by other users (mode 644)", "chmod 600 /k/linear.key"]);
  const private600 = await rows(dependenciesWith({ files: { "/k/linear.key": KEY }, modes: { "/k/linear.key": 0o600 } }), { key: { path: "/k/linear.key" } });
  assert.equal(private600["tracker key"].ok, true);
  const relative = await rows(dependenciesWith(), { key: { path: "relative" } });
  assert.equal(relative["tracker key"].ok, false, "a key of the wrong shape fails its row, with the refusal's words");
  assert.match(relative["tracker key"].detail, /must be an absolute path/);
});

/**
 * The row of Linear's MCP that doctor gives for the output of `claude mcp list`, or null when `claude` cannot run.
 * @param output the output of `claude mcp list`, or null when it cannot run
 */
const mcp = async (output: string | null) => {
  const checks = await doctorChecks({}, dependenciesWith({ mcp: output }));
  return checks[1];
};

test("Linear's MCP row says whether Claude Code has it, whether it connects, and whether `claude` can run", async () => {
  const absent = await mcp("bookctx: http://x - ✔ Connected\n");
  assert.deepEqual([absent.ok, absent.detail], [false, "Claude Code has no `linear` MCP, so workers cannot read their tickets"]);
  assert.match(absent.fix ?? "", /atomaut onboard/);
  const failing = await mcp("linear: https://mcp.linear.app/mcp (HTTP) - ✘ Failed to connect\n");
  assert.equal(failing.ok, false);
  assert.match(failing.fix ?? "", /claude mcp remove linear --scope user/);
  const none = await mcp(null);
  assert.deepEqual([none.ok, none.detail], [false, "`claude mcp list` could not run"]);
});

/**
 * A Linear that answers the team the `ticket label` row asks for (FAKE, unless `teams` says) and the labels it can give a ticket, and records the variables of each call.
 * @param given the team's labels and the workspace's
 * @param given.labels the labels the team has
 * @param given.teams the teams Linear answers with
 * @param given.groups the label groups Linear answers with
 * @param given.workspace the workspace's labels
 */
function labelLinear({ labels = ["Ticket mode", "Bug"] as string[], teams = [{ id: "t1", key: "FAKE" }], groups = [] as string[], workspace = [] as string[] } = {}) {
  const asked: AskedRequest[] = [];
  const fetch: typeof globalThis.fetch = async (_url, init) => {
    const { query, variables } = JSON.parse(String(init?.body)) as SentOperation;
    asked.push({ query, variables, key: new Headers(init?.headers).get("authorization") });
    const data = query.includes("issueLabels")
      ? { issueLabels: { nodes: [...labels.map((name) => ({ name, isGroup: false })), ...groups.map((name) => ({ name, isGroup: true })), ...workspace.map((name) => ({ name, isGroup: false }))] } }
      : { teams: { nodes: teams } };
    return Response.json({ data }, { status: 200 });
  };
  return { asked, fetch };
}

/**
 * The ticket label row. A label is picked only from exactly one candidate: the team's label and the workspace's of the same name count as two, and so do labels that differ only in case.
 * @param settings the tracker block's settings
 * @param over the fake deps to change for this row
 */
const labelRow = async (settings: Record<string, unknown>, over: Parameters<typeof fakePluginDependencies>[0] = {}) => {
  const checks = await doctorChecks(settings, { ...dependenciesWith(), ...over });
  return checks.find(({ name }) => name === "ticket label")!;
};

test("A11-500: the ticket label row fails when ticketLabel is unset or names a label the team lacks, naming the team's labels, and passes when the team has it", async () => {
  const linear = labelLinear({ groups: ["Area"], workspace: ["Bug"] });
  const unset = await labelRow({}, { fetch: linear.fetch });
  assert.deepEqual([unset.ok, unset.detail], [false, "tickets.providers.tracker.ticketLabel is not set, so `file_ticket` refuses every ticket: team FAKE's labels are Ticket mode, Bug"],
    "each name once, and no group, which no ticket is given");
  assert.equal(unset.fix, "set tickets.providers.tracker.ticketLabel to the label tickets are filed with");
  assert.equal(linear.asked[0].key, KEY, "Linear is asked with the block's key, which no row prints");
  assert.equal(JSON.stringify(unset).includes(KEY), false);
  const lacking = await labelRow({ ticketLabel: "Agent" }, { fetch: labelLinear().fetch, repairs: fakePluginRepairs() });
  assert.deepEqual([lacking.ok, lacking.detail], [false, "tickets.providers.tracker.ticketLabel is Agent, which team FAKE lacks, so `file_ticket` refuses every ticket: team FAKE's labels are Ticket mode, Bug"]);
  assert.equal((lacking.repair as Runnable).says, 'create the label "Agent" in Linear team FAKE', "the label that is set is made: the setting is not rewritten (HEY-8)");
  const held = await labelRow({ ticketLabel: "Ticket mode" }, { fetch: labelLinear().fetch });
  assert.deepEqual([held.ok, held.detail, held.repair], [true, "Ticket mode, which team FAKE has", undefined]);
  const picked = labelLinear({ teams: [{ id: "t9", key: "OPS" }] });
  const pickedRow = await labelRow({ ticketLabel: "Ticket mode" }, { fetch: picked.fetch, pick: { team: "OPS" } });
  assert.equal(pickedRow.detail, "Ticket mode, which team OPS has");
  assert.deepEqual(picked.asked.map(({ variables }) => variables), [{ key: "OPS" }, { id: "t9" }], "the team tickets.pick names, and that team's labels");
});

test("A11-500: an unset ticket label is repaired as Ticket mode only when the team has a label of that name, through the host-file writer", async () => {
  const host = { tickets: { providers: { tracker: { provider: "linear" } } } };
  const repairs = fakePluginRepairs({ host });
  const unset = await labelRow({}, { fetch: labelLinear().fetch, repairs });
  const repair = unset.repair as Runnable;
  assert.equal(repair.says, "write tickets.providers.tracker.ticketLabel as Ticket mode");
  assert.deepEqual(await repair.run(), { ok: true, line: "wrote tickets.providers.tracker.ticketLabel as Ticket mode, and the old host file is kept at /host.json.before-repair-test" });
  assert.deepEqual(repairs.record.edits, [[{ path: ["tickets", "providers", "tracker", "ticketLabel"], value: "Ticket mode" }]]);
  const withoutRepairs = await labelRow({}, { fetch: labelLinear().fetch });
  assert.equal(withoutRepairs.repair, undefined, "deps that give no repairs build none");
  const other = await labelRow({}, { fetch: labelLinear({ labels: ["Bug", "ticket mode"] }).fetch, repairs });
  assert.deepEqual([other.ok, other.repair], [false, undefined], "a label like Ticket mode in another case: which label tickets are filed with is a choice no command knows");
  assert.match(other.detail, /team FAKE's labels are Bug, ticket mode$/);
  for (const [labels, workspace] of [[["Ticket mode"], ["Ticket mode"]], [["Ticket mode", "ticket mode"], []], [["Ticket mode", " Ticket Mode "], []]]) {
    const two = await labelRow({}, { fetch: labelLinear({ labels, workspace }).fetch, repairs });
    assert.deepEqual([two.ok, two.repair], [false, undefined], `${JSON.stringify([...labels, ...workspace])} leave a choice of label`);
  }
  const labelled = await labelRow({}, { fetch: labelLinear({ labels: ["Ticket mode"], workspace: ["Ticket mode"] }).fetch });
  assert.match(labelled.detail, /team FAKE's labels are Ticket mode$/, "the row names each label once");
  const since = fakePluginRepairs({ host: { tickets: { providers: { tracker: { provider: "linear", ticketLabel: "Agent" } } } } });
  const sinceRow = await labelRow({}, { fetch: labelLinear().fetch, repairs: since });
  const late = sinceRow.repair as Runnable;
  assert.deepEqual([await late.run(), since.record.edits], [{ ok: true, line: "tickets.providers.tracker.ticketLabel is set already, so nothing was written" }, []], "a label set since the row was read is left");
  const blocklessRow = await labelRow({}, { fetch: labelLinear().fetch, repairs: fakePluginRepairs({ host: { tickets: {} } }) });
  const blockless = blocklessRow.repair as Runnable;
  assert.deepEqual(await blockless.run(), { ok: false, line: "the host file has no tracker block that names its provider to put the label in: run `atomaut onboard`, which writes it" });
});

/** A fetch that cannot reach Linear at all. */
const refused: typeof globalThis.fetch = () => Promise.reject(new Error("fetch failed"));

test("A11-500: labels that cannot be read leave the ticket label row failed and unrepaired, saying why", async () => {
  const repairs = fakePluginRepairs({ host: { tickets: { providers: { tracker: { provider: "linear" } } } } });
  const unset = await labelRow({}, { fetch: refused, repairs });
  assert.deepEqual([unset.ok, unset.detail, unset.repair], [false, "tickets.providers.tracker.ticketLabel is not set, so `file_ticket` refuses every ticket, and the team's labels could not be read: fetch failed", undefined]);
  const set = await labelRow({ ticketLabel: "Ticket mode" }, { fetch: refused });
  assert.deepEqual([set.ok, set.detail], [false, "tickets.providers.tracker.ticketLabel is Ticket mode, and whether the team a ticket is filed in has it is unknown: its labels could not be read: fetch failed"]);
  const keyless = await labelRow({ ticketLabel: "Ticket mode" }, { ...dependenciesWith({ key: null }), fetch: labelLinear().fetch });
  assert.equal(keyless.ok, false, "no key, no labels read");
  const many = await labelRow({}, { fetch: labelLinear({ teams: [{ id: "a", key: "A" }, { id: "b", key: "B" }] }).fetch, repairs });
  assert.match(many.detail, /tickets\.pick names no team, and the workspace has more than one team/);
  assert.equal(many.repair, undefined);
});

test("A11-500: a calls count that cannot be read is repaired by moving it aside, so the board writes it afresh", async () => {
  const repairs = fakePluginRepairs();
  const unreadable = await doctorChecks({}, { ...dependenciesWith(), fetch: labelLinear().fetch, stateDir: "/state", readFile: () => { throw Object.assign(new Error("EACCES: permission denied"), { code: "EACCES" }); }, repairs });
  const calls = unreadable.find(({ name }) => name === "linear calls")!;
  assert.equal(calls.ok, false);
  const repair = calls.repair as Runnable;
  assert.equal(repair.says, "move /state/linear-calls.json aside, so the board writes it afresh");
  assert.deepEqual(await repair.run(), { ok: true, line: "moved /state/linear-calls.json to /state/linear-calls.json.unreadable-test" });
  assert.deepEqual(repairs.record.moved, ["/state/linear-calls.json"]);
  const garbled = await doctorChecks({}, { ...dependenciesWith({ files: { "/state/linear-calls.json": "not json" } }), fetch: labelLinear().fetch, stateDir: "/state", repairs });
  assert.equal((garbled.find(({ name }) => name === "linear calls")!.repair as Runnable).says, "move /state/linear-calls.json aside, so the board writes it afresh");
  const none = await doctorChecks({}, { ...dependenciesWith(), fetch: labelLinear().fetch, stateDir: "/state", repairs });
  assert.equal(none.find(({ name }) => name === "linear calls")!.repair, undefined, "a file that is not there is no call yet, which passes");
});

/** The tracker the rows ask, over core's `fake`: its one team, FAKE, and what it holds. */
const preflightOf = (fake: ReturnType<typeof createFakeTracker>): TrackerPreflight => ({ filingTeam: async () => "FAKE", setup: fake.setup!, readTicket: (key) => fake.read(key) });

const SETTINGS = { plannedState: "Planned", workingState: "In Progress" };

/** The fake's team as a new one, with no label, and the host file as onboard leaves it. */
function emptyTeam() {
  const fake = createFakeTracker();
  fake.setFiling({ labels: { FAKE: [] } });
  const host = { tickets: { providers: { tracker: { provider: "linear", ...SETTINGS } } } };
  return { fake, repairs: fakePluginRepairs({ host }) };
}

test("HEY-8: an empty team fails `tracker states` and `ticket label`, `dependency epic` warns, and after their repairs all three pass", async () => {
  const { fake, repairs } = emptyTeam();
  const rowsWith = (settings: Record<string, unknown>, epic: string | null) => trackerRows(settings, { ...dependenciesWith(), repairs, dependencyEpic: epic }, preflightOf(fake));
  const before = await rowsWith(SETTINGS, null);
  assert.deepEqual(before.map(({ name, ok: passed, warning }) => [name, passed, warning]), [["tracker states", false, undefined], ["ticket label", false, undefined], ["dependency epic", true, true]]);
  assert.equal(before[0].detail, 'team FAKE lacks the state "Planned" (unstarted): its states are Backlog, Todo, In Progress, Done, Canceled, Duplicate');
  assert.deepEqual(before.map(({ repair }) => (repair as Runnable).creates),
    ['the state "Planned" (unstarted) in Linear team FAKE', 'the label "Ticket mode" in Linear team FAKE', 'the epic "Dependency updates" in Linear team FAKE']);
  assert.deepEqual(fake.created, [], "reading the rows makes nothing");

  await repairAll(before, { context: "doctor", dryRun: false, runsLive: () => false });
  assert.deepEqual(fake.created, [
    { kind: "state", team: "FAKE", name: "Planned", type: "unstarted" },
    { kind: "label", team: "FAKE", name: "Ticket mode" },
    { kind: "epic", team: "FAKE", key: "FAKE-1", title: "Dependency updates" },
  ]);
  assert.deepEqual(repairs.record.edits.flat(), [{ path: ["tickets", "providers", "tracker", "ticketLabel"], value: "Ticket mode" }, { path: ["tickets", "dependencyEpic"], value: "FAKE-1" }]);
  const after = await rowsWith({ ...SETTINGS, ticketLabel: "Ticket mode" }, "FAKE-1");
  assert.deepEqual(after.map(({ ok: passed, warning, detail }) => [passed, warning, detail]), [
    [true, undefined, 'team FAKE has the states "Planned" (unstarted) and "In Progress" (started)'],
    [true, undefined, "Ticket mode, which team FAKE has"],
    [true, undefined, "FAKE-1, which the tracker has"],
  ]);
});

test("HEY-8: `--dry-run` says what each repair would create and creates nothing, and the update leaves them all to `doctor --fix`", async () => {
  const { fake, repairs } = emptyTeam();
  const rows = await trackerRows(SETTINGS, { ...dependenciesWith(), repairs, dependencyEpic: null }, preflightOf(fake));
  const dry = await repairAll(rows, { context: "doctor", dryRun: true, runsLive: () => false });
  assert.deepEqual(dry, [
    'would repair tracker states: create the state "Planned" (unstarted) in Linear team FAKE',
    'would repair ticket label: create the label "Ticket mode" in Linear team FAKE and write tickets.providers.tracker.ticketLabel as it',
    'would repair dependency epic: create the epic "Dependency updates" in Linear team FAKE, unless it has one, and write its key to tickets.dependencyEpic',
  ]);
  const byUpdate = await repairAll(rows, { context: "update", dryRun: false, runsLive: () => false });
  assert.ok(byUpdate.every((line) => line.startsWith("left for `atomaut doctor --fix`")), byUpdate.join("\n"));
  assert.deepEqual([fake.created, repairs.record.edits], [[], []]);
});

test("HEY-8: a state the settings leave unset is not checked, and both settings naming one state check it once", async () => {
  const { fake } = emptyTeam();
  const states = async (settings: Record<string, unknown>) => {
    const rowsOf = await trackerRows(settings, dependenciesWith(), preflightOf(fake));
    return rowsOf[0];
  };
  const unsetRow = await states({});
  assert.deepEqual([unsetRow.ok, unsetRow.detail], [true, "no planned or working state is set, so none is checked"]);
  const doingRow = await states({ workingState: "Doing" });
  assert.equal(doingRow.detail.startsWith('team FAKE lacks the state "Doing" (started)'), true);
  const twiceRow = await states({ workingState: "Doing", plannedState: "Doing" });
  assert.equal(twiceRow.detail.startsWith('team FAKE lacks the state "Doing" (unstarted)'), true);
});

test("HEY-8: an epic the tracker has no ticket for fails and is replaced; one that cannot be read is left alone", async () => {
  const { fake } = emptyTeam();
  const repairs = fakePluginRepairs({ host: { tickets: { dependencyEpic: "OLD-1" } } });
  const epicRow = async (preflight: TrackerPreflight) => {
    const rowsOf = await trackerRows({}, { ...dependenciesWith(), repairs, dependencyEpic: "OLD-1" }, preflight);
    return rowsOf[2];
  };
  const unread = await epicRow({ ...preflightOf(fake), readTicket: () => Promise.reject(new Error("fetch failed")) });
  assert.deepEqual([unread.ok, unread.detail, unread.repair], [false, "whether the tracker has tickets.dependencyEpic OLD-1 is unknown: it could not be read: fetch failed", undefined]);
  const gone = await epicRow(preflightOf(fake));
  assert.deepEqual([gone.ok, gone.detail], [false, "tickets.dependencyEpic is OLD-1, which the tracker has no ticket for, so the board files no ticket of its own"]);
  const goneRun = await (gone.repair as Runnable).run();
  assert.equal(goneRun.ok, true);
  assert.deepEqual(repairs.record.edits, [[{ path: ["tickets", "dependencyEpic"], value: "FAKE-1" }]]);
});

test("HEY-8: an epic set since the row was read is left, and no second one is made", async () => {
  const { fake } = emptyTeam();
  const repairs = fakePluginRepairs({ host: { tickets: { dependencyEpic: "ENG-9" } } });
  const rowsFound = await trackerRows({}, { ...dependenciesWith(), repairs, dependencyEpic: null }, preflightOf(fake));
  const row = rowsFound[2];
  assert.deepEqual(await (row.repair as Runnable).run(), { ok: true, line: "tickets.dependencyEpic changed since the row was read, so nothing was created" });
  assert.deepEqual([fake.created, repairs.record.edits], [[], []]);
});

test("HEY-8: an epic made but not written is named, so a person can write it", async () => {
  const { fake } = emptyTeam();
  const writing = fakePluginRepairs();
  const repairs = { ...writing, editHostFile: (edits: Parameters<typeof writing.editHostFile>[0]) => {
    if (edits({}).length > 0) throw new Error("EACCES");
    return null;
  } };
  const rowsFound = await trackerRows({}, { ...dependenciesWith(), repairs, dependencyEpic: null }, preflightOf(fake));
  const row = rowsFound[2];
  assert.deepEqual(await (row.repair as Runnable).run(), { ok: false, line: "the epic is FAKE-1, but tickets.dependencyEpic could not be written (EACCES): set it to FAKE-1" });
});

test("HEY-8: the plugin's own rows create what a new Linear team lacks, over Linear's API", async () => {
  const world = stubLinear({ teams: [newTeam("NEW")] });
  const host = { tickets: { providers: { tracker: { provider: "linear", ...SETTINGS } } } };
  const repairs = fakePluginRepairs({ host });
  const dependencies = { ...dependenciesWith(), fetch: world.fetch, repairs };
  await repairAll(await doctorChecks(SETTINGS, dependencies), { context: "doctor", dryRun: false, runsLive: () => false });
  assert.deepEqual(world.teams[0].states.at(-1), { name: "Planned", type: "unstarted" });
  assert.deepEqual(world.teams[0].labels, [{ name: "Ticket mode", isGroup: false }]);
  assert.deepEqual(world.tickets.map(({ identifier, title }) => [identifier, title]), [["NEW-1", "Dependency updates"]]);
  const after = await doctorChecks({ ...SETTINGS, ticketLabel: "Ticket mode" }, { ...dependencies, dependencyEpic: "NEW-1" });
  assert.deepEqual(after.filter(({ name }) => ["tracker states", "ticket label", "dependency epic"].includes(name)).map(({ ok: passed, warning }) => [passed, warning]), [[true, undefined], [true, undefined], [true, undefined]]);
});

test("HEY-8: a team that has the dependency epic already, as after another machine's repair, gets its key written and no second epic", async () => {
  const world = stubLinear({ teams: [newTeam("NEW")] });
  const first = fakePluginRepairs({ host: {} });
  const rowOf = async (repairs: ReturnType<typeof fakePluginRepairs>) => {
    const checks = await doctorChecks(SETTINGS, { ...dependenciesWith(), fetch: world.fetch, repairs, dependencyEpic: null });
    return checks.find(({ name }) => name === "dependency epic")!;
  };
  const firstRow = await rowOf(first);
  await (firstRow.repair as Runnable).run();
  const second = fakePluginRepairs({ host: {} });
  const secondRow = await rowOf(second);
  const reused = await (secondRow.repair as Runnable).run();
  assert.equal(reused.line.startsWith('team NEW has the epic "Dependency updates" already, NEW-1'), true, reused.line);
  assert.deepEqual(world.tickets.map(({ identifier }) => identifier), ["NEW-1"]);
  assert.deepEqual(second.record.edits.at(-1), [{ path: ["tickets", "dependencyEpic"], value: "NEW-1" }]);
});

test("HEY-8: a host file with nowhere to write the label gets no label created", async () => {
  const { fake } = emptyTeam();
  const repairs = fakePluginRepairs({ host: { tickets: {} } });
  const [, row] = await trackerRows({}, { ...dependenciesWith(), repairs, dependencyEpic: null }, preflightOf(fake));
  const result = await (row.repair as Runnable).run();
  assert.deepEqual([result.ok, result.line.startsWith("the host file has no tracker block that names its provider")], [false, true], result.line);
  assert.deepEqual(fake.created, []);
});
