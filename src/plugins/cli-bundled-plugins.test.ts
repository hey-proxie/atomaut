// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- every command runs against a scratch copy of a host file, in a scratch folder
import { test } from "node:test";
import assert from "node:assert/strict";
import { HOST, NOTE, outOf, RUN, scratch, settingsOf } from "./cli-fixture.ts";

const WITH_REVIEWER = HOST.replace('"exposure"', '"reviewer": { "provider": "atomic" },\n      "exposure"');

test("A11-161: `plugin list` shows slack and atomic as bundled plugins, from the folders plugins/slack and plugins/atomic-reviewer, with the state their blocks give them", async () => {
  const host = scratch(WITH_REVIEWER);
  const { out } = await host.run("list");
  for (const line of [/^publisher: slack \(from tickets\.providers\.publish\)$/m, /^reviewer: atomic \(from tickets\.providers\.reviewer\)$/m, /^ {2}slack +enabled +contract 1\.1 +plugins\/slack$/m,
    /^ {2}atomic +enabled +contract 2\.7 +plugins\/atomic-reviewer$/m]) assert.match(out, line);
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

test("A11-161: the reviewer is installed, switched off and on, and the board's reviewer follows each: settings.reviewer is the plugin's name, or null", async () => {
  const host = scratch();
  assert.equal(settingsOf(host.text()).reviewer, null);
  const installed = await host.run("install", "atomic");
  assert.equal(installed.status, 0, installed.err);
  assert.deepEqual(JSON.parse(host.text()).tickets.providers.reviewer, { provider: "atomic", enabled: true });
  assert.equal(settingsOf(host.text()).reviewer, "atomic");
  const off = await host.run("disable", "atomic");
  assert.match(off.out, /disabled atomic: the board starts no reviewer/);
  assert.deepEqual([settingsOf(host.text()).reviewer, settingsOf(host.text()).reviewerRequired], [null, true], "no reviewer, and reviews are still required: the block names one");
  await host.run("enable", "atomic");
  assert.equal(settingsOf(host.text()).reviewer, "atomic");
});

test("A11-161: `required` is the reviewer concern's setting: `plugin config atomic required=false` sets it while a reviewer is installed, reads back, and the reader refuses a value that is not true or false", async () => {
  const host = scratch(WITH_REVIEWER);
  assert.equal(settingsOf(host.text()).reviewerRequired, true, "absent, a reviewer plugin makes it true");
  const set = await host.run("config", "atomic", "--set", "required=false");
  assert.equal(set.status, 0, set.err);
  assert.equal(JSON.parse(host.text()).tickets.providers.reviewer.required, false);
  assert.equal(settingsOf(host.text()).reviewerRequired, false);
  const read = await host.run("config", "atomic", "required");
  assert.equal(read.out, "tickets.providers.reviewer.required: false");
  const listed = await host.run("config", "atomic");
  assert.equal(listed.out, "tickets.providers.reviewer.fallbackEngine: not set\ntickets.providers.reviewer.fallbackModel: not set\ntickets.providers.reviewer.required: false", "the plugin's own setting and the concern's are listed");
  const refused = await host.run("config", "atomic", "--set", "required=sometimes");
  assert.equal(refused.status, 1);
  assert.match(refused.err, /tickets\.providers\.reviewer\.required.*must be true or false/);
  assert.equal(JSON.parse(host.text()).tickets.providers.reviewer.required, false, "nothing was written");
});

test("`when` is the publisher concern's setting: `plugin config slack when=awaiting-review` sets it, reads back, refuses a value that is not one, and an uninstall keeps it", async () => {
  const host = scratch();
  assert.equal(settingsOf(host.text()).publishWhen, "ready-to-merge", "absent, a machine publishes at Ready to merge");
  const set = await host.run("config", "slack", "when=awaiting-review");
  assert.equal(set.status, 0, set.err);
  assert.equal(JSON.parse(host.text()).tickets.providers.publish.when, "awaiting-review");
  assert.equal(settingsOf(host.text()).publishWhen, "awaiting-review");
  assert.equal(await outOf(host.run("config", "slack", "when")), "tickets.providers.publish.when: \"awaiting-review\"");
  const refused = await host.run("config", "slack", "when=always");
  assert.equal(refused.status, 1);
  assert.match(refused.err, /tickets\.providers\.publish\.when.*must be one of "ready-to-merge", "awaiting-review", not "always"/);
  assert.equal(JSON.parse(host.text()).tickets.providers.publish.when, "awaiting-review", "nothing was written");
  const gone = await host.run("uninstall", "slack");
  assert.equal(gone.status, 0, gone.err);
  assert.deepEqual(JSON.parse(host.text()).tickets.providers.publish, { provider: "none", when: "awaiting-review" }, "the machine's setting outlives the plugin");
});

test("A11-161: uninstalling the reviewer keeps an explicit `required`: the block becomes none with it, since the setting is the concern's and not the plugin's", async () => {
  const host = scratch(WITH_REVIEWER.replace('"reviewer": { "provider": "atomic" }', '"reviewer": { "provider": "atomic", "required": false }'));
  const gone = await host.run("uninstall", "atomic");
  assert.equal(gone.status, 0, gone.err);
  assert.match(gone.out, /uninstalled atomic: the reviewer falls back to its default, none, keeping required: false, which is the reviewer's and not atomic's/);
  assert.deepEqual(JSON.parse(host.text()).tickets.providers.reviewer, { provider: "none", required: false });
  assert.deepEqual([settingsOf(host.text()).reviewer, settingsOf(host.text()).reviewerRequired], [null, false]);
  const plain = scratch(WITH_REVIEWER);
  await plain.run("uninstall", "atomic");
  assert.equal(JSON.parse(plain.text()).tickets.providers.reviewer, undefined, "with no required to keep, the block goes whole");
  assert.deepEqual([settingsOf(plain.text()).reviewer, settingsOf(plain.text()).reviewerRequired], [null, false], "and a machine with no reviewer block is not required");
});
