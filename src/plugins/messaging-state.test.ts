// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- reads project.json files the test writes into a scratch folder, and no file they name
import { test } from "node:test";
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { temporaryDirectory } from "../lib/temporary-fixture.ts";
import { messagingStateOf, messagingStateOfFile } from "./messaging-state.ts";

function projectWith(text: string): string {
  const path = join(temporaryDirectory("messaging-state-"), "project.json");
  writeFileSync(path, text);
  return path;
}

test("the provider the project's messaging key names is the state, with whether it is enabled and its settings, and nothing it points at is opened", async () => {
  const project = projectWith(JSON.stringify({ messaging: { provider: "telegram", tokenFile: "/nonexistent/token", chairmanFile: "/nonexistent/chairman" } }));
  assert.deepEqual(await messagingStateOf({}, project), { provider: "telegram", enabled: true, settings: { tokenFile: "/nonexistent/token", chairmanFile: "/nonexistent/chairman" } });
  const off = projectWith(JSON.stringify({ messaging: { provider: "telegram", enabled: false, tokenFile: "/t" } }));
  assert.deepEqual(await messagingStateOf({}, off), { provider: "telegram", enabled: false, settings: { tokenFile: "/t" } }, "enabled is the switch, not a setting; absent is true");
});

test("no messaging key is off, a key that names no provider says so, and a file that cannot be read says why", async () => {
  assert.deepEqual(await messagingStateOf({}, projectWith("{}")), { provider: null, why: "project.json has no messaging key, so messaging is off" });
  const emptyMessaging = projectWith(JSON.stringify({ messaging: {} }));
  assert.deepEqual(await messagingStateOf({}, emptyMessaging), { provider: null, why: "project.json's messaging key names no provider" });
  const unreadable = await messagingStateOf({}, join(temporaryDirectory("messaging-state-"), "missing.json"));
  assert.equal(unreadable.provider, null);
  assert.match("why" in unreadable ? unreadable.why : "", /^project\.json could not be read: /);
});

test("a ticket-only host keeps its messaging in tickets.messaging, so with none it says so by name, and an unreadable host file says so", async () => {
  const host = join(temporaryDirectory("messaging-state-"), "host.json");
  writeFileSync(host, JSON.stringify({ clones: { app: "/tmp/app" }, tickets: {} }));
  assert.deepEqual(await messagingStateOfFile(host), { provider: null, why: "host.json's tickets.messaging is not set, so messaging is off", place: { file: "host.json", block: "tickets.messaging" } });
  const missing = await messagingStateOfFile(join(temporaryDirectory("messaging-state-"), "absent.json"));
  assert.match("why" in missing ? missing.why : "", /the host file .*absent\.json cannot be read, so project\.json is not found/);
});
