// no-token: none -- every command runs against a scratch copy of a host file, in a scratch folder
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { rmSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { loadOutgoing } from "./cli.ts";
import { buildCatalog } from "./registry.ts";
import type { StepResult } from "./manifest.ts";
import {
  CHAIRMAN, HOST, MESSAGING, NOTE, RUN, SLACK_INSTALL, SWITCHED, TAILNET, TERMINAL_ON_TAILNET,
  TOKEN, WITH_REVIEWER, assertReleasedFirst, assertTerminalAfterSwitch, leavingTailscale,
  leavingWhileTheFileChanges, made, projectOf, refusalSaid, scratch, settingsOf,
} from "./cli.test.support.ts";

after(() => made.forEach((dir) => rmSync(dir, { recursive: true, force: true })));

test("`plugin list` shows each concern in order with the plugin enabled for it, where its settings came from, and every plugin known for it, the fakes included", async () => {
  const host = scratch();
  const { status, out } = await host.run("list");
  assert.equal(status, 0);
  const sections = out.split("\n").filter((line) => !line.startsWith(" "));
  assert.deepEqual(sections, [
    "tracker: linear (from tickets.providers.tracker)",
    "code host: github (no block: the default, github, with every role on a user account, applies)",
    "publisher: slack (from tickets.providers.publish)",
    "reviewer: none (no block: the default, none, which starts no reviewer, applies)",
    "exposure: tailscale (from tickets.providers.exposure)",
    "messaging: none (host.json's tickets.messaging is not set, so messaging is off)",
  ]);
  assert.match(out, /^ {2}fake-reviewer +available +contract 2\.4 +fake/m);
  assert.match(out, /^ {2}fake-publisher +available +contract 1\.1 +fake/m);
  assert.match(out, /^ {2}fake-messaging +available +contract 1\.2 +fake/m, "the messaging contract is 1.2 since HEY-68");
  assert.match(out, /^ {2}fake-exposure +available +contract 1\.2 +fake/m, "the exposure's unserve names the caller's loopback port since A11-279");
  assert.match(out, /^ {2}slack +enabled +contract 1\.1 +plugins\/slack$/m, "the publisher is a bundled package since A11-161");
  assert.match(out, /^ {2}atomic +available +contract 2\.4 +plugins\/atomic-reviewer$/m, "and so is the reviewer, whose folder is not its name");
  assert.match(out, /^ {2}fake-tracker +available +contract 1\.14 +fake/m);
  assert.match(out, /^ {2}fake-codeHost +available +contract 4\.14 +fake/m);
  assert.match(out, /^ {2}linear +enabled +contract 1\.14 +plugins\/linear$/m);
  assert.match(out, /^ {2}github +enabled +contract 4\.14 +plugins\/github$/m, "the code host is the bundled github, enabled by the default");
  assert.match(out, /^ {2}local +available +contract 1\.1 +plugins\/local$/m, "local is a bundled plugin since A11-162");
  assert.match(out, /^ {2}tailscale +enabled +contract 1\.2 +plugins\/tailscale$/m);
  assert.match(out, /^ {2}telegram +available +contract 1\.1 +plugins\/telegram$/m, "and so is telegram, which no project here enables");
  assert.match(out, /^ {2}fake-tracker +available.*refused: fake-tracker is an in-memory tracker for core's tests: it runs no host, so it cannot be installed or enabled/m);
});

test("`plugin list` reads messaging from the project's project.json, and says it is configured there", async () => {
  const project = scratch(JSON.stringify({ messaging: { provider: "telegram", tokenFile: "~/t", chairmanFile: "~/c" } }));
  const host = scratch(HOST, project.hostPath);
  const { out } = await host.run("list");
  assert.match(out, /^messaging: telegram \(configured in project\.json's messaging key\)$/m);
  assert.match(out, /^ {2}telegram +enabled/m);
  assert.match(out, /^ {2}fake-messaging +available/m);
});

test("disabling the only tracker or the only code host is refused by name, and the file is not touched", async () => {
  const host = scratch();
  for (const [name, sentence] of [["linear", "linear is the only tracker, and exactly one tracker must be enabled"], ["github", "github is the only code host, and exactly one code host must be enabled"]]) {
    const err = await refusalSaid(host, "disable", name);
    assert.ok(err.includes(sentence), err);
  }
  assert.equal(host.text(), HOST);
  assert.equal(host.backup(), null, "a refused command leaves no backup");
});

test("disabling the publisher works: the file keeps the person's layout and settings, the board then publishes nothing, and enabling restores it", async () => {
  const host = scratch();
  assert.notEqual(settingsOf(HOST).publish, null);
  const disabled = await host.run("disable", "slack");
  assert.equal(disabled.status, 0, disabled.err);
  assert.match(disabled.out, /disabled slack: the board publishes nothing, and its settings are kept for `enable`/);
  assert.equal(host.text(), HOST.replace(`"run": "${RUN}", "connectors": ["^mcp__slack__send"] }`, `"run": "${RUN}", "connectors": ["^mcp__slack__send"], "enabled": false }`));
  assert.equal(host.backup(), HOST, "host.json.bak is the file as it was");
  assert.equal(settingsOf(host.text()).publish, null, "the board publishes nothing");
  assert.match(host.text(), new RegExp(NOTE));
  const enabled = await host.run("enable", "slack");
  assert.equal(enabled.status, 0, enabled.err);
  assert.equal(JSON.parse(host.text()).tickets.providers.publish.enabled, true);
  assert.deepEqual(settingsOf(host.text()).publish?.connectors, ["^mcp__slack__send"], "the settings it kept are back");
});

test("enabling a plugin that is on, or disabling one that is off, says so and writes nothing", async () => {
  const host = scratch();
  assert.match((await host.run("enable", "slack")).out, /slack is already enabled/);
  assert.equal(host.backup(), null);
  await host.run("disable", "slack");
  const before = host.text();
  assert.match((await host.run("disable", "slack")).out, /slack is already disabled/);
  assert.equal(host.text(), before);
});

test("enable and disable are refused by name for a plugin no block names", async () => {
  const host = scratch();
  for (const command of ["enable", "disable"]) {
    const err = await refusalSaid(host, command, "atomic");
    assert.equal(err, "atomaut plugin: atomic is not installed: run `atomaut plugin install atomic`");
  }
  assert.equal((await host.run("enable", "no-such-plugin")).err, "atomaut plugin: no plugin is named no-such-plugin: `atomaut plugin list` shows the plugins");
});

test("install writes the plugin's block with enabled true and the settings given, and the reader's own message refuses what is missing", async () => {
  const host = scratch(JSON.stringify({ clones: { app: "/tmp/app" } }));
  const missing = await host.run("install", "slack");
  assert.equal(missing.status, 1);
  assert.match(missing.err, /`tickets\.providers\.publish\.run` in the host file must be \{ "run": "<the publish run's instruction, naming \{prs\} and \{dir\}>"/);
  assert.equal(host.backup(), null, "nothing the reader refuses is written");
  const unconfirmed = await host.run("install", "slack", "--set", `run=${RUN}`);
  assert.match(unconfirmed.err, /tickets\.providers\.publish\.run is dangerous and needs a second confirmation.*Run it again with --confirm/, "the publish run is a dangerous key, so installing it asks for the second step");
  assert.equal(host.backup(), null);
  const installed = await host.run("install", "slack", "--set", `run=${RUN}`, "--set", 'connectors=["^mcp__slack__send"]', "--confirm");
  assert.equal(installed.status, 0, installed.err);
  assert.deepEqual(JSON.parse(host.text()).tickets.providers.publish, { provider: "slack", enabled: true, run: RUN, connectors: ["^mcp__slack__send"] });
  assert.equal(settingsOf(host.text()).publish?.run, RUN);
});

test("install over a block that names another plugin is refused unless --replace, which names the plugin it replaces and drops its settings", async () => {
  const host = scratch();
  const refused = await host.run("install", "local");
  assert.equal(refused.status, 1);
  assert.match(refused.err, /the exposure is tailscale \(tickets\.providers\.exposure\) and exactly one exposure plugin is installed: use --replace to replace tailscale with local, which drops tailscale's settings/);
  assert.equal(host.text(), HOST);
  const replaced = await host.run("install", "local", "--replace");
  assert.equal(replaced.status, 0, replaced.err);
  assert.match(replaced.out, /installed local as the exposure, replacing tailscale/);
  assert.deepEqual(JSON.parse(host.text()).tickets.providers.exposure, { provider: "local", enabled: true });
});

test("a fake is neither installed nor enabled on a host, though the reader would accept it: it has no code to run, so the start would be refused", async () => {
  const host = scratch();
  for (const argv of [["install", "fake-tracker", "--replace"], ["enable", "fake-tracker"]]) {
    const err = await refusalSaid(host, ...argv);
    assert.match(err, /fake-tracker is an in-memory tracker for core's tests: it runs no host, so it cannot be installed or enabled/);
  }
  assert.equal(host.text(), HOST);
});

test("uninstall removes the block, the concern falls back to its default, and the output says so", async () => {
  const host = scratch();
  const { status, out } = await host.run("uninstall", "slack");
  assert.equal(status, 0);
  assert.match(out, /uninstalled slack: the publisher falls back to its default, none/);
  assert.equal(JSON.parse(host.text()).tickets.providers.publish, undefined);
  assert.equal(settingsOf(host.text()).publish, null);
  assert.equal((await host.run("uninstall", "slack")).err, `atomaut plugin: slack is not installed: run \`${SLACK_INSTALL}\``);
});

test("uninstalling the only tracker or code host is refused by name, since its default would put it back", async () => {
  const host = scratch();
  const refusals = await Promise.all([host.run("uninstall", "linear"), host.run("uninstall", "github")]);
  assert.deepEqual(refusals.map(({ status }) => status), [1, 1]);
  assert.match(refusals[0].err, /linear is the only tracker, and exactly one tracker must be enabled: it cannot be uninstalled, since its default would put linear back/);
  assert.match(refusals[1].err, /github is the only code host/);
  assert.equal(host.text(), HOST);
});

test("config shows a plugin's settings, a key file by its path, and reads no file", async () => {
  const host = scratch(HOST.replace('"provider": "linear"', '"provider": "linear", "key": { "path": "/nonexistent/linear.key" }'));
  const { status, out } = await host.run("config", "linear");
  assert.equal(status, 0);
  assert.match(out, /^tickets\.providers\.tracker\.key: \{"path":"\/nonexistent\/linear\.key"\}$/m);
  assert.match(out, /^tickets\.providers\.tracker\.workingState: not set$/m);
  assert.equal((await host.run("config", "linear", "workingState")).out, "tickets.providers.tracker.workingState: not set");
  assert.equal((await host.run("config", "linear", "port")).err, "atomaut plugin: port is not a setting of linear: its settings are key, connectors, workingState, plannedState, ticketLabel, takenStates");
});

test("config sets and unsets a setting through the same path, and the reader refuses a setting the plugin does not declare", async () => {
  const host = scratch();
  const set = await host.run("config", "slack", "model=sonnet");
  assert.equal(set.status, 0, set.err);
  assert.equal(JSON.parse(host.text()).tickets.providers.publish.model, "sonnet");
  const unset = await host.run("config", "slack", "--unset", "model");
  assert.equal(unset.status, 0, unset.err);
  assert.equal(JSON.parse(host.text()).tickets.providers.publish.model, undefined);
  const unknown = await host.run("config", "slack", "colour=red");
  assert.equal(unknown.status, 1);
  assert.match(unknown.err, /`tickets\.providers\.publish\.colour` in the host file is not a setting of slack/);
  assert.equal((await host.run("config", "slack", "enabled=false")).err, "atomaut plugin: enabled is not a setting to set here: `atomaut plugin install` names the plugin and `enable` and `disable` switch it");
});

test("a dangerous key needs --confirm, as the Settings page's second step does", async () => {
  const host = scratch();
  const refused = await host.run("config", "slack", "run=publish {prs} elsewhere {dir}");
  assert.equal(refused.status, 1);
  assert.match(refused.err, /tickets\.providers\.publish\.run is dangerous and needs a second confirmation.*Run it again with --confirm/);
  assert.equal(host.text(), HOST);
  const confirmed = await host.run("config", "slack", "run=publish {prs} elsewhere {dir}", "--confirm");
  assert.equal(confirmed.status, 0, confirmed.err);
  assert.equal(JSON.parse(host.text()).tickets.providers.publish.run, "publish {prs} elsewhere {dir}");
});

test("a write is refused while the concern is read from an old key, naming `atomaut doctor --fix`", async () => {
  const old = JSON.stringify({ clones: { app: "/tmp/app" }, tickets: { publish: { run: RUN } } });
  const host = scratch(old);
  assert.match((await host.run("list")).out, /^publisher: slack \(from aliases \(tickets\.publish\)\)$/m);
  for (const argv of [["disable", "slack"], ["enable", "slack"], ["uninstall", "slack"], ["install", "slack", "--set", `run=${RUN}`], ["config", "slack", "model=sonnet"]]) {
    const err = await refusalSaid(host, ...argv);
    assert.match(err, /publisher settings are still read from old keys: run `atomaut doctor --fix` to move them to tickets\.providers\.publish, then try again/);
  }
  assert.equal(host.text(), old);
});

test("A11-162: messaging is written to the project's project.json through the Settings page's path, and enable, disable and config keep every setting", async () => {
  const project = scratch(projectOf(MESSAGING));
  const host = scratch(HOST, project.hostPath);
  const disabled = await host.run("disable", "telegram");
  assert.equal(disabled.status, 0, disabled.err);
  assert.match(disabled.out, /disabled telegram: nothing is sent to the chairman and nothing is asked, and its settings are kept for `enable`/);
  assert.deepEqual(JSON.parse(project.text()).messaging, { ...MESSAGING, enabled: false }, "the settings stay, the switch is off");
  assert.equal(project.backup(), projectOf(MESSAGING), "project.json.bak is the file as it was");
  assert.equal(host.text(), HOST, "and the host file is not touched");
  assert.match((await host.run("list")).out, /^messaging: none \(configured in project\.json's messaging key\)$\n {2}telegram +disabled/m);
  assert.match((await host.run("disable", "telegram")).out, /telegram is already disabled/);
  const enabled = await host.run("enable", "telegram");
  assert.equal(enabled.status, 0, enabled.err);
  assert.deepEqual(JSON.parse(project.text()).messaging, { ...MESSAGING, enabled: true });
  assert.match((await host.run("enable", "telegram")).out, /telegram is already enabled/);
  const config = await host.run("config", "telegram", `announcementsFile=${join(homedir(), ".config", "agent-org", "channel")}`);
  assert.equal(config.status, 0, config.err);
  assert.equal(JSON.parse(project.text()).messaging.announcementsFile, join(homedir(), ".config", "agent-org", "channel"));
  const shown = await host.run("config", "telegram");
  assert.match(shown.out, new RegExp(`^messaging\\.tokenFile: ${JSON.stringify(TOKEN).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, "m"), "a secret file is shown by its path");
  assert.doesNotMatch(shown.out, /summary/, "summary is the core's, not a setting of the plugin");
});

for (const [argv, label] of [[["enable", "voice"], "`enable voice`"], [["install", "voice", "--replace"], "`install voice --replace`"]] as const) {
  test(`HEY-70: ${label} on a telegram project drops telegram's files and keeps core's own messaging settings`, async () => {
    const core = { summary: { at: "08:00" }, milestones: "docs/milestones.json", liveDelivery: ["liaison"] };
    const project = scratch(projectOf({ ...MESSAGING, ...core }));
    const host = scratch(HOST, project.hostPath);
    const switched = await host.run(...argv);
    assert.equal(switched.status, 0, switched.err);
    assert.deepEqual(JSON.parse(project.text()).messaging, { provider: "voice", enabled: true, ...core });
    assert.doesNotMatch(switched.out, /dropping[^\n]*(summary|milestones|liveDelivery)/);
    const back = await host.run("install", "telegram", "--replace", "--set", `tokenFile=${TOKEN}`, "--set", `chairmanFile=${CHAIRMAN}`);
    assert.equal(back.status, 0, back.err);
    assert.deepEqual(JSON.parse(project.text()).messaging, { provider: "telegram", enabled: true, ...core, tokenFile: TOKEN, chairmanFile: CHAIRMAN });
  });
}

test("A11-162: installing the messaging plugin writes the provider, enabled and the settings given, and the messaging reader refuses what it does not accept", async () => {
  const project = scratch(projectOf());
  const host = scratch(HOST, project.hostPath);
  const missing = await host.run("install", "telegram");
  assert.equal(missing.status, 1);
  assert.match(missing.err, /messaging\.tokenFile: it must be a non-empty string/, "the reader's words: a token file is needed");
  assert.equal(project.text(), projectOf());
  const outside = await host.run("install", "telegram", "--set", "tokenFile=/etc/shadow", "--set", `chairmanFile=${CHAIRMAN}`);
  assert.match(outside.err, /messaging\.tokenFile: .*is not a file under ~\/\.config\/agent-org\//);
  assert.equal(project.text(), projectOf());
  const installed = await host.run("install", "telegram", "--set", `tokenFile=${TOKEN}`, "--set", `chairmanFile=${CHAIRMAN}`);
  assert.equal(installed.status, 0, installed.err);
  assert.match(installed.out, /installed telegram as the messaging/);
  assert.deepEqual(JSON.parse(project.text()).messaging, { provider: "telegram", enabled: true, tokenFile: TOKEN, chairmanFile: CHAIRMAN });
  assert.match(installed.out, /in force after you reinstall and restart the units that run messaging:listen and messaging:watch/);
});

test("A11-162: uninstalling the messaging plugin removes the whole messaging key, says its summary goes too, and leaves the host file alone", async () => {
  const project = scratch(projectOf(MESSAGING));
  const host = scratch(HOST, project.hostPath);
  const { status, out } = await host.run("uninstall", "telegram");
  assert.equal(status, 0);
  assert.match(out, /uninstalled telegram: the messaging falls back to its default, none, and the whole messaging key goes with it \(its summary and milestones too; project\.json\.bak holds it\)/);
  assert.equal(JSON.parse(project.text()).messaging, undefined);
  assert.equal(project.backup(), projectOf(MESSAGING));
  assert.equal(host.text(), HOST);
  assert.equal((await host.run("uninstall", "telegram")).err, `atomaut plugin: telegram is not installed: run \`atomaut plugin install telegram --set 'tokenFile=~/.config/agent-org/telegram-token' --set 'chairmanFile=~/.config/agent-org/telegram-chairman.json'\``);
});

test("A11-162, HEY-102: a messaging plugin that tickets.messaging does not name is not installed, so it cannot be disabled, and a fake is not installable", async () => {
  const host = scratch();
  const disabled = await host.run("disable", "telegram");
  const fake = await host.run("install", "fake-messaging");
  assert.equal(disabled.status, 1);
  assert.equal(disabled.err, `atomaut plugin: telegram is not installed: run \`atomaut plugin install telegram --set 'tokenFile=~/.config/agent-org/telegram-token' --set 'chairmanFile=~/.config/agent-org/telegram-chairman.json'\``);
  assert.match(fake.err, /fake-messaging is an in-memory messaging for core's tests: it runs no host, so it cannot be installed or enabled/);
  assert.equal(host.text(), HOST);
});

test("a host file the reader refuses cannot be changed, and the command says why in the reader's words", async () => {
  const host = scratch(JSON.stringify({ clones: { app: "/tmp/app" }, tickets: { providers: { tracker: { provider: "jira" } } } }));
  const { status, err } = await host.run("list");
  assert.equal(status, 1);
  assert.match(err, /the host file is refused, so no plugin can be changed: ticket mode: `tickets\.providers\.tracker\.provider` in the host file must be one of "github-issues", "linear", not "jira"/);
});

test("a command that is not one, and one with no plugin name, are usage errors and change nothing", async () => {
  const host = scratch();
  for (const argv of [[], ["frobnicate"], ["install"], ["list", "--nope"]]) assert.equal((await host.run(...argv)).status, 2, argv.join(" "));
  assert.match((await host.run("install")).err, /`install` needs a plugin name/);
  assert.match((await host.run()).err, /no command given/);
  assert.equal(host.text(), HOST);
});

test("the plugin command is in the command table, so `atomaut plugin` runs it", async () => {
  const { COMMANDS } = await import("../commands.ts");
  assert.equal(COMMANDS.plugin, "plugins/cli.ts");
});

// ---- A11-162: `enable` switches within a concern, and the plugin it leaves is released first

test("A11-162: `enable local` on a host whose exposure is tailscale switches the block, keeps the settings both declare, drops tailnetPorts and the tailnet's own terminal, and says so", async () => {
  const released: string[] = [];
  const host = scratch(SWITCHED, undefined, leavingTailscale(released));
  const result = await host.run("enable", "local");
  assert.equal(result.status, 0, result.err);
  assert.deepEqual(JSON.parse(host.text()).tickets.providers.exposure, { provider: "local", enabled: true, port: 5000, uiPort: 5001 });
  assert.match(result.out, /switched the exposure from tailscale to local, keeping port, uiPort, terminal and dropping tailnetPorts, which local does not declare/);
  assert.match(result.out, /dropped tickets\.providers\.exposure\.terminal, which named tailscale's own address \(https:\/\/agents\.tail1234\.ts\.net:9444\//);
  assert.match(result.out, /took this board's tailscale serve entries off the tailnet/);
  assert.match(result.out, /in force after the instance, the page and the terminal restart: run `atomaut start instance`, `atomaut start ui` and `atomaut start terminal`\./, "the line names the terminal, which A11-158's line left out");
  assert.deepEqual(released, [SWITCHED], "tailscale was released while it was still the enabled exposure: the host file was not yet written");
  assert.deepEqual(host.left.map(({ plugin, settings }) => [plugin, settings]), [["tailscale", { port: 5000, uiPort: 5001, terminal: TERMINAL_ON_TAILNET, tailnetPorts: { ui: 9500, terminal: 9501 } }]],
    "it was given the settings the block held that it declares");
  assert.equal(settingsOf(host.text()).port, 5000);
});

test("A11-162: a terminal on this machine's loopback, or on another machine, survives a switch: only the outgoing plugin's own address is dropped", async () => {
  for (const [terminal, kept] of [["http://127.0.0.1:7318/?ws={workspace}&pane={pane}", true], ["https://elsewhere.example:9444/?ws={workspace}&pane={pane}", true], [TERMINAL_ON_TAILNET, false]] as const) {
    await assertTerminalAfterSwitch(terminal, kept ? terminal : undefined);
  }
});

test("A11-162: a terminal is kept when the outgoing plugin has no name to compare it with", async () => {
  const host = scratch(SWITCHED, undefined, leavingTailscale([], { machineName: null }));
  assert.equal((await host.run("enable", "local")).status, 0);
  assert.equal(JSON.parse(host.text()).tickets.providers.exposure.terminal, TERMINAL_ON_TAILNET, "nothing proves it is the outgoing plugin's, so nothing is dropped");
});

test("A11-162: a release that cannot refuses the switch by name, and nothing is written: the host file and the machine agree", async () => {
  const released: string[] = [];
  const host = scratch(SWITCHED, undefined, leavingTailscale(released, { outcome: { ok: false, detail: "cannot take the ui entry on tailnet port 9500 off: Tailscale is not Running on this machine (BackendState Stopped): run `sudo tailscale up`" } }));
  const result = await host.run("enable", "local");
  assert.deepEqual([result.status, host.text() === SWITCHED, host.backup(), released.length], [1, true, null, 1], "refused, the file as it was, no backup, and the release asked once");
  assert.match(result.err, /^atomaut plugin: tailscale could not be released, so nothing was changed: cannot take the ui entry on tailnet port 9500 off: Tailscale is not Running/);
});

test("A11-162: disable and uninstall of the enabled tailscale release it first, and enabling it back after a disable releases nothing", async () => {
  for (const command of ["disable", "uninstall"]) await assertReleasedFirst(command);
  const released: string[] = [];
  const host = scratch(SWITCHED, undefined, leavingTailscale(released));
  await host.run("disable", "tailscale");
  assert.equal(JSON.parse(host.text()).tickets.providers.exposure.enabled, false);
  released.length = 0;
  host.left.length = 0;
  const again = await host.run("enable", "tailscale");
  assert.equal(again.status, 0, again.err);
  assert.deepEqual([released, host.left], [[], []], "enabling a plugin leaves none");
});

test("A11-162: switching away from a tailscale that is already disabled releases nothing, since it released when it was disabled", async () => {
  const released: string[] = [];
  const host = scratch(SWITCHED.replace('"provider": "tailscale",', '"provider": "tailscale", "enabled": false,'), undefined, leavingTailscale(released));
  const result = await host.run("enable", "local");
  assert.equal(result.status, 0, result.err);
  assert.deepEqual([released, host.left], [[], []]);
  assert.deepEqual(JSON.parse(host.text()).tickets.providers.exposure, { provider: "local", enabled: true, port: 5000, uiPort: 5001, terminal: TERMINAL_ON_TAILNET }, "and with no machine name to compare, the terminal stays");
});

test("A11-162: install --replace releases the plugin it replaces, as the switch does", async () => {
  const released: string[] = [];
  const host = scratch(SWITCHED, undefined, leavingTailscale(released));
  const result = await host.run("install", "local", "--replace");
  assert.equal(result.status, 0, result.err);
  assert.deepEqual(released, [SWITCHED]);
  assert.deepEqual(JSON.parse(host.text()).tickets.providers.exposure, { provider: "local", enabled: true }, "install --replace keeps its meaning: the replaced plugin's settings go");
});

test("A11-162: enabling a plugin of a concern whose block names none is still refused as not installed: the switch is for a block that names another plugin", async () => {
  const host = scratch(HOST.replace(/,\n\s+"exposure": \{ "provider": "tailscale", "port": 5000 \}/, ""));
  assert.doesNotMatch(host.text(), /"exposure"/);
  const result = await host.run("enable", "tailscale");
  assert.equal(result.status, 1);
  assert.equal(result.err, "atomaut plugin: tailscale is not installed: run `atomaut plugin install tailscale --replace`");
});

test("A11-162: the plugin a command leaves is loaded from its entry module, asked its name, and a release that throws is a refusal with its words, not a crash", async () => {
  const catalog = buildCatalog();
  const tailscale = catalog.plugins.find(({ name }) => name === "tailscale")!;
  const urls: string[] = [];
  const throwing = async (url: string) => { urls.push(url); return { create: () => ({ machineName: async () => TAILNET }), doctorChecks: () => [], onboardSteps: [], release: () => { throw new Error("tickets.providers.exposure.tailnetPorts ui and terminal must be different ports"); } }; };
  const outgoing = await loadOutgoing(tailscale, { tailnetPorts: { ui: 1, terminal: 1 } }, throwing);
  assert.equal(urls.length, 1);
  assert.match(urls[0], /\/plugins\/tailscale\/index\.ts$/);
  assert.equal(outgoing.machineName, TAILNET);
  assert.deepEqual(outgoing.release(), { ok: false, detail: "tickets.providers.exposure.tailnetPorts ui and terminal must be different ports" });
  const quiet = await loadOutgoing(tailscale, {}, async () => ({ create: () => ({}), doctorChecks: () => [], onboardSteps: [] }));
  assert.deepEqual([quiet.machineName, quiet.release()], [null, { ok: true, detail: "" }], "a plugin with no release has nothing to release, and one that cannot be built has no name");
  const fake = await loadOutgoing(catalog.plugins.find(({ name }) => name === "fake-publisher")!, {}, async () => { throw new Error("a fake's code is not imported"); });
  assert.deepEqual([fake.machineName, fake.release()], [null, { ok: true, detail: "" }]);
});

test("A11-162: a write that the dangerous-key rule will refuse is refused BEFORE the plugin is released, so the board is not taken off the tailnet by a change that is not written", async () => {
  const released: string[] = [];
  const host = scratch(SWITCHED, undefined, leavingTailscale(released));
  const refused = await host.run("install", "local", "--replace", "--set", "port=6100");
  assert.equal(refused.status, 1);
  assert.match(refused.err, /tickets\.providers\.exposure\.port is dangerous and needs a second confirmation.*Run it again with --confirm/);
  assert.deepEqual([released, host.text()], [[], SWITCHED], "nothing was released and nothing was written");
  const confirmed = await host.run("install", "local", "--replace", "--set", "port=6100", "--confirm");
  assert.equal(confirmed.status, 0, confirmed.err);
  assert.deepEqual(released, [SWITCHED]);
});

test("A11-162: a plugin with nothing to release is not built to be left: a messaging plugin does not read its secret files to be disabled", async () => {
  const telegram = buildCatalog().plugins.find(({ name }) => name === "telegram")!;
  const outgoing = await loadOutgoing(telegram, { tokenFile: "~/not-resolved" }, async () => ({ create: () => { throw new Error("create reads the token file"); }, doctorChecks: () => [], onboardSteps: [] }));
  assert.deepEqual([outgoing.machineName, outgoing.release()], [null, { ok: true, detail: "" }]);
});

test("A11-162: a save refused after the release (the file changed since the readers looked) puts the released plugin back and says so, so the file and the machine agree", async () => {
  const restored: StepResult[] = [];
  const host = scratch(SWITCHED, undefined, leavingWhileTheFileChanges(restored));
  const result = await host.run("enable", "local");
  assert.equal(result.status, 1);
  assert.match(result.err, /the file changed since you looked: read it again\. tailscale had been released, so it was put back: put back/);
  assert.deepEqual(restored.map(({ settings }) => settings), [{ released: [{ service: "ui", port: 9500, local: 5001 }] }], "it was handed what its own release answered");
  assert.equal(JSON.parse(host.text()).tickets.providers.exposure.provider, "tailscale", "the file still names tailscale, which is served again");
});

test("A11-162: a plugin that cannot be put back is named as not put back, with its words", async () => {
  const host = scratch(SWITCHED, undefined, leavingWhileTheFileChanges([], { ok: false, detail: "run `atomaut start ui`" }));
  const result = await host.run("enable", "local");
  assert.equal(result.status, 1);
  assert.match(result.err, /tailscale had been released, so it could NOT be put back: run `atomaut start ui`/);
});

test("A11-162: a plugin whose release removed nothing is not asked to put anything back", async () => {
  const restored: StepResult[] = [];
  const host = scratch(SWITCHED, undefined, (hostPath, left) => async (plugin, settings) => {
    const outgoing = await leavingWhileTheFileChanges(restored)(hostPath, left)(plugin, settings);
    return { ...outgoing, release: () => { outgoing.release(); return { ok: true, detail: "" }; } };
  });
  const result = await host.run("enable", "local");
  assert.equal(result.status, 1);
  assert.deepEqual([restored.length, /put back/.test(result.err)], [0, false]);
});

test("A11-162: a plugin whose restore throws is named as not put back, with the error's words, and the refusal still comes", async () => {
  const host = scratch(SWITCHED, undefined, (hostPath, left) => async (plugin, settings) => {
    const outgoing = await leavingWhileTheFileChanges([])(hostPath, left)(plugin, settings);
    return { ...outgoing, restore: () => { throw new Error("tailscale is gone"); } };
  });
  const result = await host.run("enable", "local");
  assert.equal(result.status, 1);
  assert.match(result.err, /the file changed since you looked: read it again\. tailscale had been released, so it could NOT be put back: tailscale is gone/);
});

test("A11-161: `plugin list` shows slack and atomic as bundled plugins, from the folders plugins/slack and plugins/atomic-reviewer, with the state their blocks give them", async () => {
  const host = scratch(WITH_REVIEWER);
  const { out } = await host.run("list");
  for (const line of [/^publisher: slack \(from tickets\.providers\.publish\)$/m, /^reviewer: atomic \(from tickets\.providers\.reviewer\)$/m, /^ {2}slack +enabled +contract 1\.1 +plugins\/slack$/m,
    /^ {2}atomic +enabled +contract 2\.4 +plugins\/atomic-reviewer$/m]) assert.match(out, line);
});

test("A11-161: the publisher is switched off and on, keeping its settings, and each change is read back from the file", async () => {
  const host = scratch();
  const off = await host.run("disable", "slack");
  assert.equal(off.status, 0, off.err);
  assert.match(off.out, /disabled slack: the board publishes nothing, and its settings are kept for `enable`/);
  const disabled = JSON.parse(host.text()).tickets.providers.publish;
  assert.deepEqual([disabled.provider, disabled.enabled, disabled.run, disabled.connectors], ["slack", false, RUN, ["^mcp__slack__send"]]);
  assert.equal(settingsOf(host.text()).publish, null, "the board has no publisher while it is off");
  const on = await host.run("enable", "slack");
  assert.equal(on.status, 0, on.err);
  assert.notEqual(settingsOf(host.text()).publish, null);
  assert.equal(JSON.parse(host.text()).tickets.providers.publish.enabled, true);
  assert.ok(host.text().includes(NOTE), "the person's note stays");
});

test("A11-161: slack is installed with its run and its connectors, and refused by the reader without them, naming the setting", async () => {
  const host = scratch(HOST.replace(/\n      "publish": \{[^\n]*\},/, ""));
  const refused = await host.run("install", "slack");
  assert.equal(refused.status, 1);
  assert.match(refused.err, /tickets\.providers\.publish\.run/);
  assert.equal(host.text().includes('"publish"'), false, "nothing was written");
  const installed = await host.run("install", "slack", "--set", `run=${RUN}`, "--set", 'connectors=["^mcp__chat__send"]', "--confirm");
  assert.equal(installed.status, 0, installed.err);
  assert.deepEqual(JSON.parse(host.text()).tickets.providers.publish, { provider: "slack", enabled: true, run: RUN, connectors: ["^mcp__chat__send"] });
  assert.deepEqual(settingsOf(host.text()).publish?.connectors, ["^mcp__chat__send"]);
});

