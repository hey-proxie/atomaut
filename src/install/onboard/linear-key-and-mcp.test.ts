import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { onboard } from "../onboard.ts";
import { trimmed, KEY, options, hostOf, deps as dependencies } from "./onboard-world-fixture.ts";
import type { KeySource } from "./linear-key-and-mcp.types.ts";

test("a Linear key flag replaces the key the host file holds, as it always has; without a flag the host file's key is kept", async () => {
  const { deps: onboardDependencies, home, repo, stored } = dependencies();
  stored.set("keychain:new-service", KEY);
  mkdirSync(join(home, ".atomaut"), { recursive: true });
  writeFileSync(join(home, ".atomaut", "host.json"), JSON.stringify({ clones: { netbox: repo }, tickets: { providers: { tracker: { provider: "linear", key: { path: "/old/key" } } } } }));
  await onboard(options({ repos: [repo], keychain: "new-service", start: false }), onboardDependencies);
  assert.deepEqual(hostOf(home).tickets.providers.tracker.key, { keychain: "new-service" });
  await onboard(options({ repos: [repo], start: false }), onboardDependencies);
  assert.deepEqual(hostOf(home).tickets.providers.tracker.key, { keychain: "new-service" }, "a run with no flag keeps the key the last run wrote");
});

test("onboard never prints the key: not when it reads one, and not when it stores one from a hidden prompt", async () => {
  for (const source of [{ keychain: undefined, keyFile: undefined }, { keychain: undefined, keyFile: "~/.atomaut/linear.key" }]) await assertKeyNeverPrinted(source);
});

async function assertKeyNeverPrinted(source: KeySource): Promise<void> {
  const { deps: onboardDependencies, repo, printed, stored } = dependencies({ interactive: true });
  await onboard(options({ repos: [repo], ...source }), onboardDependencies);
  assert.equal(stored.size, 1, "a key was stored");
  assert.ok(printed.length > 0);
  for (const line of printed) assert.ok(!line.includes(KEY), `printed the key: ${line}`);
}

test("onboard registers Linear's MCP at user scope with the key as a bearer header, and never prints the key", async () => {
  const { deps: onboardDependencies, repo, stored, ran, printed, answers } = dependencies();
  stored.set("keychain:agent-org-linear", KEY);
  answers["claude mcp get"] = () => ({ status: 1, stdout: "", stderr: "No MCP server named \"linear\"" });
  await onboard(options({ repos: [repo], verbose: true }), onboardDependencies);
  assert.ok(ran.includes(`claude mcp add --scope user --transport http linear https://mcp.linear.app/mcp --header Authorization: Bearer ${KEY}`));
  assert.ok(printed.includes("  ✓ Workers can read Linear"));
  assert.ok(trimmed(printed).includes("registered Linear's MCP for Claude Code (user scope), authenticated by the key in the Keychain service agent-org-linear"));
  for (const line of printed) assert.ok(!line.includes(KEY), `printed the key: ${line}`);
});

test("onboard leaves an existing linear MCP alone, scrubs the key from a failed add, and writes no connectors without a readable key", async () => {
  const existing = dependencies();
  existing.stored.set("keychain:agent-org-linear", KEY);
  await onboard(options({ repos: [existing.repo] }), existing.deps);
  assert.ok(existing.ran.every((line) => !line.startsWith("claude mcp add")));
  const failing = dependencies();
  failing.stored.set("keychain:agent-org-linear", KEY);
  failing.answers["claude mcp get"] = () => ({ status: 1, stdout: "", stderr: "" });
  failing.answers["claude mcp add"] = () => ({ status: 1, stdout: "", stderr: `invalid header Authorization: Bearer ${KEY}` });
  await onboard(options({ repos: [failing.repo] }), failing.deps);
  const said = trimmed(failing.printed).find((line) => line.startsWith("could not register Linear's MCP")) ?? "";
  assert.ok(said.includes("Bearer <key>") && !said.includes(KEY));
  const keyless = dependencies();
  await onboard(options({ repos: [keyless.repo] }), keyless.deps);
  assert.ok(keyless.ran.every((line) => !line.startsWith("claude")));
  assert.equal(hostOf(keyless.home).tickets.providers.tracker.connectors, undefined);
});

test("onboard adds Linear's read and comment tools to the tracker block, and keeps the person's own tickets.connectors", async () => {
  const { deps: onboardDependencies, home, repo, stored } = dependencies();
  stored.set("keychain:agent-org-linear", KEY);
  mkdirSync(join(home, ".atomaut"));
  const own = ["^mcp__slack__read_", "^mcp__linear__save_comment$"];
  writeFileSync(join(home, ".atomaut", "host.json"), JSON.stringify({ clones: { netbox: repo }, tickets: { connectors: own } }));
  await onboard(options({ repos: [repo] }), onboardDependencies);
  assert.deepEqual(hostOf(home).tickets.connectors, ["^mcp__slack__read_"]);
  assert.deepEqual(hostOf(home).tickets.providers.tracker.connectors, ["^mcp__linear__save_comment$", "^mcp__linear__(get|list|search|extract)_"]);
});
