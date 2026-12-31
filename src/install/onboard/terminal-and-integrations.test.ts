import assert from "node:assert/strict";
import { existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { onboard, OnboardRefusalError } from "../onboard.ts";
import { hostOf, onboardWorld, options, PLUGINS, TERMINAL, trimmed } from "./onboard-world-fixture.ts";

test("onboard installs herdr web ui when herdr lists it not, with bun's directory first on PATH, and writes the exposure block's terminal", async () => {
  const { deps: onboardDependencies, home, repo, ran, printed } = onboardWorld({ env: { PATH: "/usr/bin" }, ensureBun: async () => ({ path: "/h/.bun/bin/bun", installed: true }) });
  let pathGiven = "";
  const run = onboardDependencies.run;
  await onboard(options({ repos: [repo], verbose: true }), { ...onboardDependencies, run: (file, arguments_, environment) => { if (file === "herdr" && arguments_[0] === "plugin") pathGiven = environment?.PATH ?? ""; return run(file, arguments_, environment); } });
  assert.ok(ran.includes("herdr plugin install devswha/herdr-web-ui --ref v0.4.13 --yes"), "at the newest release tag, never the default branch");
  assert.ok(!ran.includes("herdr plugin install devswha/herdr-web-ui --yes"));
  assert.equal(pathGiven, "/h/.bun/bin:/usr/bin");
  assert.ok(printed.includes("  ✓ Worker terminal installed"));
  assert.ok(trimmed(printed).includes("installed bun at /h/.bun/bin/bun, for the web terminal"), "the details are for --verbose");
  assert.equal(hostOf(home).tickets.providers.exposure.terminal, TERMINAL);
});

test("onboard keeps an existing terminal address, moving the old key into its block with a backup, and does not reinstall an installed plugin", async () => {
  const { deps: onboardDependencies, home, repo, ran, setPlugins } = onboardWorld();
  setPlugins(PLUGINS);
  mkdirSync(join(home, ".atomaut"), { recursive: true });
  const mine = "http://127.0.0.1:9000/?ws={workspace}";
  writeFileSync(join(home, ".atomaut", "host.json"), JSON.stringify({ clones: { netbox: repo }, tickets: { terminal: mine } }));
  await onboard(options({ repos: [repo] }), onboardDependencies);
  assert.ok(ran.every((line) => !line.startsWith("herdr plugin install")));
  assert.equal(hostOf(home).tickets.providers.exposure.terminal, mine);
  assert.equal(hostOf(home).tickets.terminal, undefined, "the old key is moved, not kept beside its block");
  assert.ok(readdirSync(join(home, ".atomaut")).some((name) => name.startsWith("host.json.before-providers-")), "the old file is kept as a backup");
});

test("a terminal that cannot be set up is said, writes no terminal address and starts no terminal service; --no-terminal does not try", async () => {
  const failing = onboardWorld({}, [], (file) => (file === "herdr" ? { status: 1, stdout: "", stderr: "herdr: no network\nmore" } : undefined));
  await onboard(options({ repos: [failing.repo] }), failing.deps);
  assert.ok(failing.printed.includes("  ✗ Worker terminal not set up"));
  assert.ok(trimmed(failing.printed).some((line) => line.startsWith("`herdr plugin install devswha/herdr-web-ui --ref v0.4.13 --yes` failed: herdr: no network. The board shows no terminal link until it is")));
  assert.equal(hostOf(failing.home).tickets.providers.exposure.terminal, undefined);
  assert.deepEqual(failing.started, ["herdr", "instance", "ui", "auto-update", "watchdog"]);
  const off = onboardWorld({ ensureBun: async () => { throw new Error("must not be asked"); } });
  await onboard(options({ repos: [off.repo], terminal: false, autoUpdate: false }), off.deps);
  assert.ok(off.ran.every((line) => !line.startsWith("herdr plugin")));
  assert.deepEqual(off.started, ["herdr", "instance", "ui", "watchdog"]);
});

test("A11-184: onboard installs herdr's claude, codex and opencode integrations, one line each, with or without the terminal", async () => {
  const full = onboardWorld();
  await onboard(options({ repos: [full.repo], verbose: true }), full.deps);
  assert.deepEqual(full.ran.filter((line) => line.startsWith("herdr integration")), ["herdr integration install claude", "herdr integration install codex", "herdr integration install opencode"]);
  assert.ok(full.printed.includes("  ✓ herdr knows Claude, Codex and OpenCode"), "one line for all three");
  assert.deepEqual(trimmed(full.printed.filter((line) => line.includes("integration"))), ["installed herdr's claude integration", "installed herdr's codex integration", "installed herdr's opencode integration"], "and each integration under --verbose");
  const off = onboardWorld({ ensureBun: async () => { throw new Error("must not be asked"); } });
  await onboard(options({ repos: [off.repo], terminal: false, verbose: true }), off.deps);
  assert.deepEqual(off.ran.filter((line) => line.startsWith("herdr")), ["herdr integration install claude", "herdr integration install codex", "herdr integration install opencode"], "--no-terminal does not skip them");
  assert.ok(off.printed.includes("  ✓ herdr knows Claude, Codex and OpenCode"));
});

test("HEY-341: onboard on a machine without opencode installs only claude's and codex's integrations, and does not mention OpenCode", async () => {
  const harness = onboardWorld();
  rmSync(join(harness.home, ".config", "opencode"), { recursive: true });
  await onboard(options({ repos: [harness.repo], verbose: true }), harness.deps);
  assert.deepEqual(harness.ran.filter((line) => line.startsWith("herdr integration")), ["herdr integration install claude", "herdr integration install codex"]);
  assert.ok(harness.printed.includes("  ✓ herdr knows Claude and Codex"), harness.printed.join("\n"));
  assert.deepEqual(harness.printed.filter((line) => /opencode/i.test(line)), []);
});

test("A11-184: an integration that does not install is said with its reason and the command to run, and onboard still finishes", async () => {
  const harness = onboardWorld({}, [], (file, arguments_) => (file === "herdr" && arguments_.join(" ") === "integration install codex" ? { status: 1, stdout: "", stderr: "herdr: no write access to ~/.codex\nmore" } : undefined));
  const hostFile = await onboard(options({ repos: [harness.repo] }), harness.deps);
  assert.ok(harness.printed.includes("  ✓ herdr knows Claude and OpenCode"));
  assert.ok(harness.printed.includes("  ✗ herdr does not know Codex yet"));
  assert.ok(harness.printed.includes("    herdr: no write access to ~/.codex. Run `herdr integration install codex`."));
  assert.ok(existsSync(hostFile), "the host file is written");
  assert.ok(harness.printed.some((line) => line.startsWith("started")) || harness.started.length > 0, "the services still start");
});

test("A11-184: with herdr gone after the first step every integration line says so, with onboard's command and the same integration commands, and nothing is run", async () => {
  let asked = 0;
  const harness = onboardWorld({ which: (name) => (name === "herdr" ? (asked++ === 0 ? "/usr/local/bin/herdr" : null) : "/usr/local/bin/tool") });
  await assert.rejects(onboard(options({ repos: [harness.repo], terminal: false }), harness.deps), OnboardRefusalError);
  assert.deepEqual(harness.printed.filter((line) => line.includes("integration")), [
    "    herdr is not on PATH. Run `atomaut onboard`, which installs herdr 0.9.3, then run `herdr integration install claude`.",
    "    herdr is not on PATH. Run `atomaut onboard`, which installs herdr 0.9.3, then run `herdr integration install codex`.",
    "    herdr is not on PATH. Run `atomaut onboard`, which installs herdr 0.9.3, then run `herdr integration install opencode`.",
  ]);
  assert.deepEqual(harness.printed.filter((line) => line.startsWith("  ✗ herdr does not know")), ["  ✗ herdr does not know Claude yet", "  ✗ herdr does not know Codex yet", "  ✗ herdr does not know OpenCode yet"]);
  assert.deepEqual(harness.ran.filter((line) => line.startsWith("herdr")), []);
});

test("A11-184: a web UI release tag that cannot be read fails the terminal step, installs nothing, and never falls back to the default branch", async () => {
  const harness = onboardWorld({ newestPluginTag: () => { throw new Error("devswha/herdr-web-ui has no release tag, and atomaut installs a plugin only at a release tag, never a branch"); } });
  await onboard(options({ repos: [harness.repo] }), harness.deps);
  assert.ok(harness.ran.every((line) => !line.startsWith("herdr plugin")), "no install at all, with or without a ref");
  assert.ok(harness.printed.includes("  ✗ Worker terminal not set up"));
  assert.ok(trimmed(harness.printed).some((line) => line.startsWith("devswha/herdr-web-ui has no release tag")));
  assert.equal(hostOf(harness.home).tickets.providers.exposure.terminal, undefined);
  assert.ok(harness.ran.includes("herdr integration install claude"), "the integrations are installed all the same");
});
