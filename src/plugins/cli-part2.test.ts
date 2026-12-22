/**
 * Split out of `src/plugins/cli.test.ts` (part 2) so each test file stays within 500 lines (max-lines burndown).
 * Hooks and setup from the original file are repeated here so this part keeps its isolation.
 */
// @ts-check

import { after, test } from "node:test";
import assert from "node:assert/strict";
import { rmSync } from "node:fs";

import {
  HOST, PLACEHOLDER, SLACK_INSTALL, STARTING_POINTS, WITH_REVIEWER, assertEveryCommandAccepted,
  entriesOf, hostOf, made, projectOf, scratch, settingsOf, shellWords,
} from "./cli.test.support.ts";

after(() => made.forEach((dir) => rmSync(dir, { recursive: true, force: true })));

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
  assert.equal(listed.out, "tickets.providers.reviewer.fallbackModel: not set\ntickets.providers.reviewer.required: false", "the plugin's own setting and the concern's are listed");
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
  assert.equal((await host.run("config", "slack", "when")).out, "tickets.providers.publish.when: \"awaiting-review\"");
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

for (const [label, providers, messaging] of STARTING_POINTS) {
  test(`HEY-255: every install command the Plugins page shows is accepted by the CLI, with ${label}`, async () => {
    await assertEveryCommandAccepted(hostOf(providers), projectOf(messaging));
  });
}

test("HEY-255: telegram's printed command over voice writes both paths with `~` and keeps core's own messaging settings", async () => {
  const core = { summary: { at: "08:00" }, milestones: "docs/milestones.json", liveDelivery: ["liaison"] };
  const project = scratch(projectOf({ provider: "voice", ...core }));
  const host = scratch(HOST, project.hostPath);
  const telegram = (await entriesOf(host, project)).find(({ name }) => name === "telegram")!;
  const result = await host.run(...shellWords(telegram.installCommand).slice(2));
  assert.equal(result.status, 0, result.err);
  assert.deepEqual(JSON.parse(project.text()).messaging, { provider: "telegram", enabled: true, ...core, tokenFile: "~/.config/agent-org/telegram-token", chairmanFile: "~/.config/agent-org/telegram-chairman.json" });
});

test("HEY-268: slack's printed command pasted unedited is refused, naming the placeholder, and nothing is written", async () => {
  const initial = hostOf({});
  const host = scratch(initial);
  const { status, err } = await host.run(...shellWords(SLACK_INSTALL).slice(2));
  assert.equal(status, 1);
  assert.equal(err, `atomaut plugin: run still holds its placeholder: put your own value in place of \`${PLACEHOLDER}\``);
  assert.equal(host.text(), initial);
  assert.equal(host.backup(), null);
});
