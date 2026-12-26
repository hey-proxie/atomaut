// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- every command runs against a scratch copy of a host file, in a scratch folder
import { test } from "node:test";
import assert from "node:assert/strict";
import { errorOf, HOST, NOTE, outOf, RUN, scratch, settingsOf, statusOf } from "./cli-fixture.ts";
import type { Scratch } from "./cli-fixture.types.ts";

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
  assert.match(out, /^ {2}fake-reviewer +available +contract 2\.7 +fake/m);
  assert.match(out, /^ {2}fake-publisher +available +contract 1\.1 +fake/m);
  assert.match(out, /^ {2}fake-messaging +available +contract 1\.2 +fake/m, "the messaging contract is 1.2 since HEY-68");
  assert.match(out, /^ {2}fake-exposure +available +contract 1\.2 +fake/m, "the exposure's unserve names the caller's loopback port since A11-279");
  assert.match(out, /^ {2}slack +enabled +contract 1\.1 +plugins\/slack$/m, "the publisher is a bundled package since A11-161");
  assert.match(out, /^ {2}atomic +available +contract 2\.7 +plugins\/atomic-reviewer$/m, "and so is the reviewer, whose folder is not its name");
  assert.match(out, /^ {2}fake-tracker +available +contract 1\.17 +fake/m);
  assert.match(out, /^ {2}fake-codeHost +available +contract 5\.10 +fake/m);
  assert.match(out, /^ {2}linear +enabled +contract 1\.16 +plugins\/linear$/m);
  assert.match(out, /^ {2}github +enabled +contract 5\.10 +plugins\/github$/m, "the code host is the bundled github, enabled by the default");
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

/** Runs the command `argv`, which `host` must refuse, and answers what it said on stderr. */
async function refusalSaid(host: Scratch, ...argv: string[]): Promise<string> {
  const { status, err } = await host.run(...argv);
  assert.equal(status, 1, argv.join(" "));
  return err;
}

test("disabling the only tracker or the only code host is refused by name, and the file is not touched", async () => {
  const host = scratch();
  for (const [name, sentence] of [["linear", "linear is the only tracker, and exactly one tracker must be enabled"], ["github", "github is the only code host, and exactly one code host must be enabled"]]) {
    const error = await refusalSaid(host, "disable", name);
    assert.ok(error.includes(sentence), error);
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
  assert.equal(host.text(), HOST.replace(`"run": "${RUN}", "connectors": ["^mcp__slack__send"] }`, () => `"run": "${RUN}", "connectors": ["^mcp__slack__send"], "enabled": false }`));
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
  assert.match(await outOf(host.run("enable", "slack")), /slack is already enabled/);
  assert.equal(host.backup(), null);
  await host.run("disable", "slack");
  const before = host.text();
  assert.match(await outOf(host.run("disable", "slack")), /slack is already disabled/);
  assert.equal(host.text(), before);
});

test("enable and disable are refused by name for a plugin no block names", async () => {
  const host = scratch();
  for (const command of ["enable", "disable"]) {
    const error = await refusalSaid(host, command, "atomic");
    assert.equal(error, "atomaut plugin: atomic is not installed: run `atomaut plugin install atomic`");
  }
  assert.equal(await errorOf(host.run("enable", "no-such-plugin")), "atomaut plugin: no plugin is named no-such-plugin: `atomaut plugin list` shows the plugins");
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
    const error = await refusalSaid(host, ...argv);
    assert.match(error, /fake-tracker is an in-memory tracker for core's tests: it runs no host, so it cannot be installed or enabled/);
  }
  assert.equal(host.text(), HOST);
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
  assert.equal(await outOf(host.run("config", "linear", "workingState")), "tickets.providers.tracker.workingState: not set");
  assert.equal(await errorOf(host.run("config", "linear", "port")), "atomaut plugin: port is not a setting of linear: its settings are key, connectors, workingState, plannedState, ticketLabel, takenStates");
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
  assert.equal(await errorOf(host.run("config", "slack", "enabled=false")), "atomaut plugin: enabled is not a setting to set here: `atomaut plugin install` names the plugin and `enable` and `disable` switch it");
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
  assert.match(await outOf(host.run("list")), /^publisher: slack \(from aliases \(tickets\.publish\)\)$/m);
  for (const argv of [["disable", "slack"], ["enable", "slack"], ["uninstall", "slack"], ["install", "slack", "--set", `run=${RUN}`], ["config", "slack", "model=sonnet"]]) {
    const error = await refusalSaid(host, ...argv);
    assert.match(error, /publisher settings are still read from old keys: run `atomaut doctor --fix` to move them to tickets\.providers\.publish, then try again/);
  }
  assert.equal(host.text(), old);
});

test("a host file the reader refuses cannot be changed, and the command says why in the reader's words", async () => {
  const host = scratch(JSON.stringify({ clones: { app: "/tmp/app" }, tickets: { providers: { tracker: { provider: "jira" } } } }));
  const { status, err } = await host.run("list");
  assert.equal(status, 1);
  assert.match(err, /the host file is refused, so no plugin can be changed: ticket mode: `tickets\.providers\.tracker\.provider` in the host file must be one of "github-issues", "linear", not "jira"/);
});

test("a command that is not one, and one with no plugin name, are usage errors and change nothing", async () => {
  const host = scratch();
  for (const argv of [[], ["frobnicate"], ["install"], ["list", "--nope"]]) assert.equal(await statusOf(host.run(...argv)), 2, argv.join(" "));
  assert.match(await errorOf(host.run("install")), /`install` needs a plugin name/);
  assert.match(await errorOf(host.run()), /no command given/);
  assert.equal(host.text(), HOST);
});

test("the plugin command is in the command table, so `atomaut plugin` runs it", async () => {
  const { COMMANDS } = await import("../commands.ts");
  assert.equal(COMMANDS.plugin, "commands/plugins/cli-cli.ts");
});
