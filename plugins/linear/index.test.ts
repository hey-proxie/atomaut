import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { repairAll } from "../../src/install/doctor/doctor-repair.ts";
import type { Runnable } from "../../src/install/doctor/doctor-repair.types.ts";
import { present } from "../../src/lib/present.ts";
import { temporaryDirectory } from "../../src/lib/temporary-fixture.ts";
import { loadEnabled } from "../../src/plugins/activation/loader.ts";
import { fakePluginRepairs } from "../../src/plugins/fakes/repairs.ts";
import { defaultCatalog, pluginNamed } from "../../src/plugins/registry.ts";
import { resolveProviders } from "../../src/ticket-mode/providers/providers.ts";
import { trackerRows } from "./checks.ts";
import { dependenciesWith, emptyTeam, KEY, labelLinear, preflightOf, SETTINGS } from "./checks/tracker-rows.test.support.ts";
import { create, doctorChecks, onboardSteps } from "./index.ts";
import type { AssignedImplementation, CallOptions, SentRequest } from "./index.types.ts";
import { newTeam, stubLinear } from "./stub.ts";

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
  for (const pattern of plugin.tooling.connectors) assert.equal(new RegExp(pattern).test(plugin.tooling.writer.createTool), false, `${pattern} lets a worker call the create tool`);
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
  assert.equal(await source.viewer(), "Dan Beck");
  assert.deepEqual(sent, [{ url: "https://api.linear.app/graphql", authorization: KEY }]);
  const onFile = create({ key: { path: "/k/linear.key" } }, { ...dependenciesWith({ files: { "/k/linear.key": `${KEY}\n` } }), fetch });
  assert.equal(await onFile.viewer(), "Dan Beck");
  assert.throws(() => create({}, dependenciesWith({ key: null })), /no Linear key in the Keychain under agent-org-linear\. Store one with: security add-generic-password -a "\$USER" -s agent-org-linear -w/);
  assert.throws(() => create({ key: { path: "relative" } }, dependenciesWith()), /tickets\.providers\.tracker\.key\.path must be an absolute path/);
  assert.throws(() => create({ key: "file" }, dependenciesWith()), /tickets\.providers\.tracker\.key must be \{ "keychain"/);
});

test("A11-359: create sends every call through the deps' fresh-connection fetch when it has one, and through `fetch` when it has not", async () => {
  const seen: string[] = [];
  const answer = (name: string) => (async () => { seen.push(name); return Response.json({ data: { viewer: { id: "u-1", name: "Dan Beck", email: null } } }, { status: 200 }); }) as typeof globalThis.fetch;
  await create({}, { ...dependenciesWith(), fetch: answer("pooled"), freshFetch: answer("fresh") }).viewer();
  await create({}, { ...dependenciesWith(), fetch: answer("pooled") }).viewer();
  assert.deepEqual(seen, ["fresh", "pooled"]);
});

test("A11-359: only the board's process keeps the count of calls in the state folder: a short-lived one leaves the board's alone", async () => {
  const directory = temporaryDirectory("linear-record-");
  const answer = (async () => Response.json({ data: { viewer: { id: "u-1", name: "Dan Beck", email: null } } }, { status: 200 })) as typeof globalThis.fetch;
  const callWith = async (extra: CallOptions) => { await create({}, { ...dependenciesWith(), stateDir: directory, fetch: answer, ...extra }).viewer(); };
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

test("A11-500: a calls count that cannot be read is repaired by moving it aside, so the board writes it afresh", async () => {
  const repairs = fakePluginRepairs();
  const unreadable = await doctorChecks({}, { ...dependenciesWith(), fetch: labelLinear().fetch, stateDir: "/state", readFile: () => { throw Object.assign(new Error("EACCES: permission denied"), { code: "EACCES" }); }, repairs });
  const calls = present(unreadable.find(({ name }) => name === "linear calls"), "the linear calls check when unreadable");
  assert.equal(calls.ok, false);
  const repair = calls.repair as Runnable;
  assert.equal(repair.says, "move /state/linear-calls.json aside, so the board writes it afresh");
  assert.deepEqual(await repair.run(), { ok: true, line: "moved /state/linear-calls.json to /state/linear-calls.json.unreadable-test" });
  assert.deepEqual(repairs.record.moved, ["/state/linear-calls.json"]);
  const garbled = await doctorChecks({}, { ...dependenciesWith({ files: { "/state/linear-calls.json": "not json" } }), fetch: labelLinear().fetch, stateDir: "/state", repairs });
  assert.equal((present(garbled.find(({ name }) => name === "linear calls"), "the linear calls check of the garbled file").repair as Runnable).says, "move /state/linear-calls.json aside, so the board writes it afresh");
  const none = await doctorChecks({}, { ...dependenciesWith(), fetch: labelLinear().fetch, stateDir: "/state", repairs });
  assert.equal(present(none.find(({ name }) => name === "linear calls"), "the linear calls check with no file").repair, undefined, "a file that is not there is no call yet, which passes");
});

test("HEY-8: an empty team fails `tracker states` and `ticket label`, `dependency epic` warns, and after their repairs all three pass", async () => {
  const { fake, repairs } = emptyTeam();
  const rowsWith = (settings: Record<string, unknown>, epic?: string) => trackerRows(settings, { ...dependenciesWith(), repairs, dependencyEpic: epic }, preflightOf(fake));
  const before = await rowsWith(SETTINGS);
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
  const rows = await trackerRows(SETTINGS, { ...dependenciesWith(), repairs }, preflightOf(fake));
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
