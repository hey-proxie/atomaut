// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- every command runs against a scratch copy of a host file, in a scratch folder
import { test } from "node:test";
import assert from "node:assert/strict";
import { homedir } from "node:os";
import { join } from "node:path";
import { CHAIRMAN, errorOf, HOST, MESSAGING, outOf, projectOf, scratch, TOKEN } from "./cli-fixture.ts";

test("A11-162: messaging is written to the project's project.json through the Settings page's path, and enable, disable and config keep every setting", async () => {
  const project = scratch(projectOf(MESSAGING));
  const host = scratch(HOST, project.hostPath);
  const disabled = await host.run("disable", "telegram");
  assert.equal(disabled.status, 0, disabled.err);
  assert.match(disabled.out, /disabled telegram: nothing is sent to the chairman and nothing is asked, and its settings are kept for `enable`/);
  assert.deepEqual(JSON.parse(project.text()).messaging, { ...MESSAGING, enabled: false }, "the settings stay, the switch is off");
  assert.equal(project.backup(), projectOf(MESSAGING), "project.json.bak is the file as it was");
  assert.equal(host.text(), HOST, "and the host file is not touched");
  assert.match(await outOf(host.run("list")), /^messaging: none \(configured in project\.json's messaging key\)$\n {2}telegram +disabled/m);
  assert.match(await outOf(host.run("disable", "telegram")), /telegram is already disabled/);
  const enabled = await host.run("enable", "telegram");
  assert.equal(enabled.status, 0, enabled.err);
  assert.deepEqual(JSON.parse(project.text()).messaging, { ...MESSAGING, enabled: true });
  assert.match(await outOf(host.run("enable", "telegram")), /telegram is already enabled/);
  const config = await host.run("config", "telegram", `announcementsFile=${join(homedir(), ".config", "agent-org", "channel")}`);
  assert.equal(config.status, 0, config.err);
  assert.equal(JSON.parse(project.text()).messaging.announcementsFile, join(homedir(), ".config", "agent-org", "channel"));
  const shown = await host.run("config", "telegram");
  const tokenPattern = RegExp.escape(JSON.stringify(TOKEN));
  assert.match(shown.out, new RegExp(String.raw`^messaging\.tokenFile: ${tokenPattern}$`, "m"), "a secret file is shown by its path");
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
  assert.equal(await errorOf(host.run("uninstall", "telegram")), `atomaut plugin: telegram is not installed: run \`atomaut plugin install telegram --set 'tokenFile=~/.config/agent-org/telegram-token' --set 'chairmanFile=~/.config/agent-org/telegram-chairman.json'\``);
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
