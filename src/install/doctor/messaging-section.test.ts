/**
 * no-token: none -- every check's reading is injected: no `node`, PATH, Keychain, service manager or port is asked
 */

import { test } from "node:test";
import { byName, dependencies, linesOf, assertRow } from "./fake-machine-fixture.ts";
import { diagnose } from "./diagnose.ts";
import { fakeAgentOrgPlugins } from "../../plugins/fakes/doctor-seam.ts";
import assert from "node:assert/strict";
import type { DoctorDeps as DoctorDependencies } from "./doctor-dependencies.types.ts";

const checksOf = async (over: Partial<DoctorDependencies> = {}) => byName(await diagnose(dependencies(over)));

test("A11-158: the messaging row says what the project's messaging key holds, and never a secret", async () => {
  const on = await checksOf({ agentOrgPlugins: fakeAgentOrgPlugins({ messaging: async () => ({ provider: "telegram", enabled: true, settings: { tokenFile: "/home/me/.config/agent-org/token" } }) }) });
  assert.equal(on["messaging (telegram)"].ok, true);
  assert.match(on["messaging (telegram)"].detail, /project\.json's messaging key/);
  assert.doesNotMatch(on["messaging (telegram)"].detail, /token/, "the row names no file the key points at");
  const off = await checksOf({ agentOrgPlugins: fakeAgentOrgPlugins({ messaging: async () => ({ provider: null, why: "project.json has no messaging key, so messaging is off" }) }) });
  assert.equal(off["messaging (none)"].detail, "project.json has no messaging key, so messaging is off");
});

test("A11-162: the messaging plugin's rows stand beside its row, which passes when they do and fails with the first failing row's fix when one does not", async () => {
  const state = { provider: "telegram", enabled: true, settings: {} } as const;
  const rows = [{ name: "telegram token file", ok: true, detail: "/h/.config/agent-org/token is readable by no one else", fix: null }, { name: "telegram chat", ok: true, detail: "NOT YET PAIRED: run `atomaut messaging:pair`", fix: null }];
  const passing = await diagnose(dependencies({ agentOrgPlugins: fakeAgentOrgPlugins({ messaging: async () => state, messagingChecks: async () => rows }) }));
  assert.deepEqual(passing.filter(({ name }) => name.startsWith("telegram") || name.startsWith("messaging")).map(({ name, ok }) => [name, ok]), [["telegram token file", true], ["telegram chat", true], ["messaging (telegram)", true]]);
  assert.equal(byName(passing)["messaging (telegram)"].detail, "configured in project.json's messaging key, and its checks pass");
  const failing = await checksOf({ agentOrgPlugins: fakeAgentOrgPlugins({ messaging: async () => state,
    messagingChecks: async () => [{ ...rows[0], ok: false, detail: "/h/.config/agent-org/token has mode 0644, not 0600", fix: "chmod 600 /h/.config/agent-org/token" }, rows[1]] }) });
  assert.equal(failing["messaging (telegram)"].ok, false);
  assert.equal(failing["messaging (telegram)"].detail, "configured in project.json's messaging key: /h/.config/agent-org/token has mode 0644, not 0600");
  assert.equal(failing["messaging (telegram)"].fix, "chmod 600 /h/.config/agent-org/token");
});

test("A11-162: a messaging key the reader or the loader refuses is one failing row naming it, and a plugin that is switched off asks for no rows", async () => {
  const state = { provider: "telegram", enabled: true, settings: {} } as const;
  const refused = await checksOf({ agentOrgPlugins: fakeAgentOrgPlugins({ messaging: async () => state,
    messagingChecks: async () => { throw new Error("project.json: messaging.tokenFile: `/etc/shadow` is not a file under ~/.config/agent-org/"); } }) });
  assert.equal(refused["plugin telegram"].ok, false);
  assert.match(refused["plugin telegram"].detail, /messaging\.tokenFile: `\/etc\/shadow` is not a file under/);
  assert.equal(refused["messaging (telegram)"].ok, false);
  const disabled = await checksOf({ agentOrgPlugins: fakeAgentOrgPlugins({ messaging: async () => ({ ...state, enabled: false }),
    messagingChecks: async () => { throw new Error("a disabled plugin is not asked"); } }) });
  assert.deepEqual([disabled["messaging (telegram, disabled)"].ok, disabled["plugin telegram"]], [true, undefined]);
  assert.match(disabled["messaging (telegram, disabled)"].detail, /disabled: nothing is sent to the chairman and nothing is asked, and its settings are kept for `atomaut plugin enable`/);
});

test("A11-163: the messaging section is headed by its plugin, and a project with none says so", async () => {
  const state = { provider: "telegram", enabled: true, settings: {} } as const;
  const rows = [{ name: "telegram token file", ok: true, detail: "readable by no one else", fix: null }];
  const plugins = fakeAgentOrgPlugins({ messaging: async () => state, messagingChecks: async () => rows });
  const lines = linesOf(await diagnose(dependencies({ agentOrgPlugins: plugins })));
  const at = lines.indexOf("messaging: telegram (enabled, contract 1.1, plugins/telegram)");
  assert.deepEqual(lines.slice(at + 1, at + 3), ["  ok    telegram token file: readable by no one else", "  ok    messaging (telegram): configured in project.json's messaging key, and its checks pass"]);
});

test("A11-163: a messaging key that names a plugin the registry does not hold is a FAIL, in its own section, as it was; it is not read as no messaging", async () => {
  const state = { provider: "nope", enabled: true, settings: {} } as const;
  const checks = await diagnose(dependencies({ agentOrgPlugins: fakeAgentOrgPlugins({ messaging: async () => state, messagingChecks: async () => { throw new Error("messaging: no provider named nope is installed"); } }) }));
  const row = byName(checks);
  assertRow(row, "plugin nope", { ok: false, detail: "messaging: no provider named nope is installed" });
  assert.equal(row["messaging (nope)"].ok, false);
  assert.equal(checks.every((check) => check.ok), false, "so the run fails, as it did");
  assert.ok(linesOf(checks).includes("messaging: none"));
});

test("A11-163: a host file the reader refuses still shows the messaging rows, as it always did", async () => {
  const state = { provider: "telegram", enabled: true, settings: {} } as const;
  const refusedText = JSON.stringify({ tickets: { port: "x" } });
  const checks = await checksOf({ readFile: () => refusedText, agentOrgPlugins: fakeAgentOrgPlugins({ messaging: async () => state,
    messagingChecks: async () => [{ name: "telegram token file", ok: false, detail: "mode 0644", fix: "chmod 600 the token" }] }) });
  assert.equal(checks["host file"].ok, false);
  assertRow(checks, "telegram token file", { ok: false });
  assertRow(checks, "messaging (telegram)", { ok: false, fix: "chmod 600 the token" });
});
