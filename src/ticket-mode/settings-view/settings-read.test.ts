// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- reads temporary host and project files written by the test, and runs the real project reader on them; nothing outside the temporary folder
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { parseTicketSettings } from "../settings/settings.ts";
import { readSettingsView } from "./settings-read.ts";
import type { SettingsReadOptions } from "./settings-read.types.ts";
import type { View } from "./settings-view.types.ts";
import { standInForFile } from "../../lib/stand-ins/stand-in-programs.test.support.ts";
import type { StandIn } from "../../lib/stand-ins/stand-in-programs.test.support.types.ts";

const NO_RELEASE_TAGS: StandIn = ({ file, args }) => (file === "git" && args[0] === "tag" ? { stdout: "" } : undefined);
after(standInForFile(NO_RELEASE_TAGS));

const rowsIn = (view: View) => view.groups.flatMap((group) => group.rows);

const inUse = (view: View) => Object.fromEntries(rowsIn(view).filter((row) => /^tickets\.providers\.tracker\.(repo|token|key|workingState)$/.test(row.key)).map((row) => [row.key.split(".").pop(), row.inUse]));
const NO_PROJECT = /declares no project/;

test("a project the readers cannot resolve is a refusal of the project, not the note that no project is declared", async () => {
  const directory = temporaryDirectory("settings-read-unresolved-");
  const view = await readSettingsView(options(directory, primaryHost(directory), {
    loadProject: async () => { throw new Error("ticket mode: `ATOMAUT_HOST` REFUSED: the project cannot be resolved"); },
  }));
  assert.deepEqual(view.refusals.filter((r) => r.file === "project.json").map((r) => r.message), ["ticket mode: `ATOMAUT_HOST` REFUSED: the project cannot be resolved"]);
  assert.equal(view.notes.some((note) => NO_PROJECT.test(note)), false, "the failure is not reported as a machine with no project");
});

test("a project declaration that is read and refused names its field, and the rest of the page still draws", async () => {
  const directory = temporaryDirectory("settings-read-refused-");
  const project = join(directory, "project.json");
  writeFileSync(project, JSON.stringify({ schema: 1, tracker: [], code: [{ key: "", repo: "owner/app" }] }));
  const view = await readSettingsView(options(directory, primaryHost(directory), { projectPath: project }));
  assert.equal(view.refusals.find((r) => r.file === "project.json")?.message.includes("`tracker`"), true, "the refusal names the field");
  assert.ok(rowsIn(view).some((row) => row.key === "tickets.max"), "the ticket keys still draw");
});

test("a valid project declaration draws its keys from the file as it is", async () => {
  const directory = temporaryDirectory("settings-read-valid-");
  const project = join(directory, "project.json");
  writeFileSync(project, JSON.stringify({ schema: 1, tracker: [{ key: "", repo: "owner/app", board: { owner: "owner", number: 1 } }], code: [{ key: "", repo: "owner/app" }] }));
  const view = await readSettingsView(options(directory, primaryHost(directory), { projectPath: project }));
  assert.deepEqual(view.refusals.filter((r) => r.file === "project.json"), []);
  const tracker = rowsIn(view).find((row) => row.key === "tracker");
  assert.deepEqual([tracker?.file, tracker?.source, tracker?.state], ["project.json", "project.json", "enabled"]);
});

test("a ticket-only host, which names no primary, is a note that it declares no project, and no refusal", async () => {
  const directory = temporaryDirectory("settings-read-ticket-only-");
  const path = join(directory, "host.json");
  writeFileSync(path, JSON.stringify({ clones: { r: "/r" }, stateDir: directory, tickets: { max: 2 } }));
  const view = await readSettingsView(options(directory, path));
  assert.equal(view.notes.some((note) => NO_PROJECT.test(note)), true);
  assert.deepEqual(view.refusals.filter((r) => r.file === "project.json"), []);
});

/**
 * The page's view of a plugin the session loads, declaring `agentOrg`, against a host whose `tickets` keys are `tickets`.
 * @param directory the temporary folder the files are written in
 * @param agentOrg the `agentOrg` the plugin's manifest declares, or undefined for none
 * @param tickets the keys added to the host's `tickets`
 */
function viewOfPlugin(directory: string, agentOrg: unknown, tickets: Record<string, unknown> = {}): Promise<View> {
  const record = pluginWithContract(directory, agentOrg);
  const settings = parseTicketSettings({ clones: { r: "/r" }, stateDir: directory, tickets: { plugins: ["a11ign@m"], ...tickets } });
  return readSettingsView(options(directory, primaryHost(directory), { settings, pluginRecord: record }));
}

/**
 * A plugin the session loads, whose install holds the manifest `metadata` names, and the install record that names it.
 * @param directory the temporary folder the files are written in
 * @param agentOrg the `agentOrg` the plugin's manifest declares, or undefined for a manifest with none
 */
function pluginWithContract(directory: string, agentOrg: unknown): string {
  const install = join(directory, "install");
  mkdirSync(join(install, ".claude-plugin"), { recursive: true });
  writeFileSync(join(install, ".claude-plugin", "plugin.json"), JSON.stringify(agentOrg === undefined ? { name: "a11ign" } : { name: "a11ign", metadata: { agentOrg } }));
  const record = join(directory, "installed_plugins.json");
  writeFileSync(record, JSON.stringify({ version: 2, plugins: { "a11ign@m": [{ scope: "user", installPath: install }] } }));
  return record;
}

/**
 * A host file that names a primary project, so the machine is not a ticket-only one.
 * @param directory the temporary folder the host file is written in
 */
function primaryHost(directory: string): string {
  const path = join(directory, "host.json");
  writeFileSync(path, JSON.stringify({ schema: 1, home: directory, binDir: join(directory, "bin"), primary: "app", projects: [{ id: "app", checkout: join(directory, "app") }],
    clones: { r: "/r" }, stateDir: directory, gh: { workers: join(directory, "w"), leads: join(directory, "l"), leadsHeader: [], leadsWorkspaces: [] }, tickets: {} }));
  return path;
}
/**
 * The options a page read needs, with the files the test writes in one temporary folder.
 * @param directory the temporary folder the files are written in
 * @param hostPath the host file the page reads
 * @param extra the options that differ from the defaults
 */
function options(directory: string, hostPath: string, extra: Partial<SettingsReadOptions> = {}): SettingsReadOptions {
  return { hostPath, settings: parseTicketSettings({ clones: { r: "/r" }, stateDir: directory }), queuePath: join(directory, "queue.json"), queueMax: 3, choicePath: join(directory, "choice.json"), ...extra };
}

test("the Settings page reads the same contract rows a run start refuses on, and the plugin's line says it loads", async () => {
  const directory = temporaryDirectory("settings-read-contract-");
  const record = pluginWithContract(directory, { contract: "2.0", agentOrg: ">=0.0.0 <1.0.0", provides: {}, needs: {} });
  const settings = parseTicketSettings({ clones: { r: "/r" }, stateDir: directory, tickets: { plugins: ["a11ign@m"] } });
  const view = await readSettingsView(options(directory, primaryHost(directory), { settings, pluginRecord: record }));
  assert.deepEqual(view.contract.map(({ plugin, kind }) => [plugin, kind]), [["a11ign@m", "contract-major"]]);
  assert.deepEqual(view.plugins.map(({ plugin, loads }) => [plugin, loads]), [["a11ign@m", "a worker's session loads it"]]);
});


test("a plugin's connector need that tickets.connectors does not allow is one row, naming the plugin and the key", async () => {
  const view = await viewOfPlugin(temporaryDirectory("settings-read-connector-"), { contract: "1.0", agentOrg: ">=0.0.0 <999.0.0", provides: {}, needs: { connectors: ["^mcp__linear__get_"] } }, { connectors: ["^mcp__other__"] });
  assert.deepEqual(view.contract.map(({ plugin, kind }) => [plugin, kind]), [["a11ign@m", "connector-need"]]);
  assert.match(view.contract[0].why, /^a11ign@m needs the connector tools matched by \^mcp__linear__get_, which tickets\.connectors does not allow/);
});

test("a connector need that tickets.connectors already allows is no row", async () => {
  const view = await viewOfPlugin(temporaryDirectory("settings-read-allowed-"), { contract: "1.0", agentOrg: ">=0.0.0 <999.0.0", provides: {}, needs: { connectors: ["^mcp__linear__get_"] } }, { connectors: ["^mcp__linear__get_"] });
  assert.deepEqual(view.contract, [], "the host allows the connector");
});

test("a plugin with no contract has no rows", async () => {
  const view = await viewOfPlugin(temporaryDirectory("settings-read-no-contract-"), undefined);
  assert.deepEqual(view.contract, [], "a plugin with no contract declares none");
});

test("A11-447: a Linear host's Settings page draws the GitHub Issues tracker's own rows as not in use, and Linear's key and the shared rows as in use; a GitHub Issues host the other way round", async () => {
  const directory = temporaryDirectory("settings-read-two-trackers-");
  const path = join(directory, "host.json");
  writeFileSync(path, JSON.stringify({ clones: { r: "/r" }, stateDir: directory, tickets: {} }));
  const view = await readSettingsView(options(directory, path));
  assert.deepEqual(inUse(view), { repo: false, token: false, key: true, workingState: true }, "the default tracker, Linear: an edit of repo or token would be refused");
  const issues = { ...options(directory, path), settings: parseTicketSettings({ clones: { r: "/r" }, stateDir: directory, tickets: { providers: { tracker: { provider: "github-issues", repo: "acme/tracker" } } } }) };
  assert.deepEqual(inUse(await readSettingsView(issues)), { repo: true, token: true, key: false, workingState: true });
});

test("A11-447: a GitHub Issues host that still holds Linear's tickets.linearKey draws it as not in use, and sends no one to a doctor --fix that has nothing to move", async () => {
  const directory = temporaryDirectory("settings-read-stale-linear-key-");
  const path = join(directory, "host.json");
  const host = { clones: { r: "/r" }, stateDir: directory, tickets: { linearKey: { path: "/k/linear.key" }, providers: { tracker: { provider: "github-issues", repo: "acme/tracker" } } } };
  writeFileSync(path, JSON.stringify(host));
  const view = await readSettingsView({ ...options(directory, path), settings: parseTicketSettings(host) });
  const row = rowsIn(view).find((candidate) => candidate.key === "tickets.linearKey");
  assert.equal(row?.inUse, false, "Linear's old key is not read for GitHub Issues");
  assert.equal(row?.alias, null, "no Alias of tickets.providers.tracker.key: run atomaut doctor --fix");
  const linear = { clones: { r: "/r" }, stateDir: directory, tickets: { linearKey: { path: "/k/linear.key" } } };
  writeFileSync(path, JSON.stringify(linear));
  const kept = rowsIn(await readSettingsView({ ...options(directory, path), settings: parseTicketSettings(linear) })).find((candidate) => candidate.key === "tickets.linearKey");
  assert.equal(kept?.alias, "Alias of tickets.providers.tracker.key: run atomaut doctor --fix", "a Linear host is still told to move it");
});
