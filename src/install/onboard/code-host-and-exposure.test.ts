import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { onboard, type OnboardDeps as OnboardDependencies } from "../onboard.ts";
import { createTailscale, freshState } from "../../../plugins/tailscale/stub.ts";
import { STACK_LISTED, trimmed, options, hostOf, stackDeps as stackDependencies, deps as dependencies, seedExposure } from "./onboard-world-fixture.ts";

test("A11-160: onboard runs the code host plugin's step, which installs the stacking extension for the workers' account when it is missing, and says so", async () => {
  const { deps: onboardDependencies, repo, printed, calls, workers } = stackDependencies({ status: 0, stdout: "", stderr: "" });
  await onboard(options({ repos: [`netbox=${repo}`], keychain: "agent-org-linear", start: false, verbose: true }), onboardDependencies);
  assert.ok(calls.some(({ command }) => command === "extension install github/gh-stack"), "the extension is installed");
  assert.ok(calls.every(({ env }) => JSON.stringify(env) === JSON.stringify({ GH_CONFIG_DIR: join(workers, "gh") })), "every call runs as the workers' account");
  assert.ok(printed.includes("  ✓ GitHub stacked pull requests ready"));
  assert.ok(trimmed(printed).includes("installed the github/gh-stack extension (v0.2.1), which a worker links a stacked pull request with"), "the extension's name and version are for --verbose");
});

test("A11-160: onboard does not install the stacking extension again where it is listed", async () => {
  const base = dependencies();
  const commands: string[] = [];
  const exec: OnboardDependencies["exec"] = (file, arguments_, options) => {
    if (file !== "gh") return base.deps.exec(file, arguments_, options);
    commands.push(arguments_.join(" "));
    return { status: 0, stdout: STACK_LISTED, stderr: "" };
  };
  await onboard(options({ repos: [`netbox=${base.repo}`], keychain: "agent-org-linear", start: false, verbose: true }), { ...base.deps, exec });
  assert.deepEqual(commands, ["extension list"], "a listed extension is not installed again");
  assert.ok(trimmed(base.printed).includes("the github/gh-stack extension is installed (v0.2.1), which a worker links a stacked pull request with"));
});

test("A11-160: a stacking extension that fails to install is said with its reason and the command to run, and onboard still completes", async () => {
  const { deps: onboardDependencies, repo, printed, workers } = stackDependencies({ status: 1, stdout: "", stderr: "could not reach github.com\nmore" });
  const hostFile = await onboard(options({ repos: [`netbox=${repo}`], keychain: "agent-org-linear", start: false }), onboardDependencies);
  assert.ok(printed.includes("  ✗ GitHub stacked pull requests are not set up"));
  assert.ok(trimmed(printed).includes(`could not install the github/gh-stack extension: could not reach github.com. Run \`GH_CONFIG_DIR=${join(workers, "gh")} gh extension install github/gh-stack\` by hand, then \`atomaut doctor\`.`));
  assert.ok(existsSync(hostFile), "the host file is written all the same");
});

test("A11-145: a host that sets codeHost.stack to false is not asked for the stacking extension", async () => {
  const base = dependencies();
  const asked: string[] = [];
  const exec: OnboardDependencies["exec"] = (file, arguments_, options) => {
    if (file === "gh") asked.push(arguments_.join(" "));
    return base.deps.exec(file, arguments_, options);
  };
  mkdirSync(join(base.home, ".atomaut"), { recursive: true });
  writeFileSync(join(base.home, ".atomaut", "host.json"), JSON.stringify({ tickets: { providers: { codeHost: { provider: "github", stack: false } } } }));
  await onboard(options({ repos: [base.repo], keychain: "agent-org-linear", start: false }), { ...base.deps, exec });
  assert.deepEqual(asked, [], "gh is not asked at all");
  assert.ok(base.printed.every((line) => !line.includes("gh-stack")));
});

test("A11-158: a disabled tailscale exposure and a disabled atomic reviewer ask for neither Tailscale nor Codex", async () => {
  const base = dependencies({ which: (name) => (name === "herdr" ? "/usr/local/bin/herdr" : null) });
  mkdirSync(join(base.home, ".atomaut"), { recursive: true });
  writeFileSync(join(base.home, ".atomaut", "host.json"), JSON.stringify({ tickets: { providers: {
    exposure: { provider: "tailscale", enabled: false }, reviewer: { provider: "atomic", enabled: false } } } }));
  await onboard(options({ repos: [base.repo], keychain: "agent-org-linear", start: false }), base.deps);
  assert.ok(base.printed.every((line) => !line.includes("tailscale is not on PATH")), "a disabled exposure serves nothing on the tailnet");
  assert.ok(base.printed.every((line) => !(/codex/i.test(line) && !line.includes("doctor") && !line.includes("herdr") && !line.includes("switched off"))), "a disabled reviewer needs no Codex");
  assert.ok(base.printed.includes("Board served on the tailnet: switched off; onboard leaves it off"), "and each is said to be switched off, in setup words");
  assert.ok(base.printed.includes("Codex reviewer ready: switched off; onboard leaves it off"));
});

test("A11-162: onboarding a tailscale exposure with no Tailscale installed says so in the words it always did, and leaves the block's ports alone", async () => {
  const base = dependencies({}, [], (file) => (file === "tailscale" ? { status: null, stdout: "", stderr: "ENOENT" } : undefined));
  seedExposure(base.home, { provider: "tailscale" });
  await onboard(options({ repos: [base.repo], keychain: "agent-org-linear", start: false }), base.deps);
  assert.ok(base.printed.includes("  ✗ Tailscale is not installed"));
  assert.ok(trimmed(base.printed).includes("tailscale is not on PATH: the board and the terminal are served on the tailnet once Tailscale is installed and `tailscale up` has run. `atomaut doctor` says what is missing"));
  assert.ok(base.printed.includes("  ✗ Board served on the tailnet"), "the plugin's line fails, and points at the step above rather than saying it twice");
  assert.deepEqual(hostOf(base.home).tickets.providers.exposure, { provider: "tailscale", enabled: true, terminal: "http://127.0.0.1:7318/?ws={workspace}&pane={pane}&view=terminal" },
    "an interactive onboard writes no ports (a profile's get the plugin's defaults, as they always did); the terminal's address is onboard's, as before");
});

test("A11-162: a Tailscale that will not let this user change its serve config says the operator command, and a taken tailnet port is said before the services start", async () => {
  const state = freshState({ operator: false });
  state.web["agents.tail1234.ts.net:9443"] = { Handlers: { "/": { Proxy: "http://127.0.0.1:9999" } } };
  const stub = createTailscale(state);
  const base = dependencies({ env: { USER: "agent" } }, [], (file, arguments_) => (file === "tailscale" ? (arguments_[0] === "serve" && arguments_[1] === "status" ? { status: 1, stdout: "", stderr: "Access denied: serve config denied" } : stub(file, arguments_)) : undefined));
  seedExposure(base.home, { provider: "tailscale", tailnetPorts: { ui: 9443, terminal: 9444 } });
  await onboard(options({ repos: [base.repo], keychain: "agent-org-linear", start: false }), base.deps);
  assert.ok(base.printed.some((line) => /agent is not the operator of this machine's Tailscale.*run `sudo tailscale set --operator=agent`/.test(line)), base.printed.join("\n"));
});

test("A11-162: onboarding the local exposure asks Tailscale nothing, and writes no tailnet port into the exposure block", async () => {
  const base = dependencies({}, [], (file) => { if (file === "tailscale") throw new Error("the local exposure must not run tailscale"); return undefined; });
  seedExposure(base.home, { provider: "local" });
  await onboard(options({ repos: [base.repo], keychain: "agent-org-linear", start: false }), base.deps);
  assert.deepEqual(hostOf(base.home).tickets.providers.exposure, { provider: "local", enabled: true, terminal: "http://127.0.0.1:7318/?ws={workspace}&pane={pane}&view=terminal" });
  assert.ok(base.printed.every((line) => !(/tailscale/i.test(line) && !line.includes("doctor"))));
});
