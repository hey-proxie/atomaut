import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { test } from "node:test";

import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { messagingStateOf, messagingStateOfFile } from "./messaging-state.ts";

function projectWith(text: string): string {
  const path = join(temporaryDirectory("messaging-state-"), "project.json");
  writeFileSync(path, text);
  return path;
}

function folderWith(provider: string): string {
  const root = temporaryDirectory("messaging-state-");
  mkdirSync(join(root, ".agent-org"));
  writeFileSync(join(root, ".agent-org", "project.json"), JSON.stringify({ messaging: { provider } }));
  return root;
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

test("HEY-591: a host file that names a primary has its messaging key read from that project's settings folder, and from its checkout when it names none", async () => {
  const checkout = folderWith("in-the-checkout");
  const apart = { primary: "app", projects: [{ id: "other", checkout: "/nonexistent" }, { id: "app", checkout, settings: folderWith("kept-apart") }] };
  const settingsApart = await messagingStateOf(apart);
  const inCheckout = await messagingStateOf({ primary: "app", projects: [{ id: "app", checkout }] });
  assert.equal(settingsApart.provider, "kept-apart");
  assert.equal(inCheckout.provider, "in-the-checkout");
});

test("HEY-591: a primary's folder that is not an absolute path is never read from the working directory", async () => {
  const checkout = relative(process.cwd(), folderWith("read-from-the-cwd"));
  const state = await messagingStateOf({ primary: "app", projects: [{ id: "app", checkout }] });
  assert.notEqual(state.provider, "read-from-the-cwd");
});
