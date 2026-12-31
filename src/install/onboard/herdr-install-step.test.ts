import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { HerdrInstallRefusalError } from "../herdr/herdr-install.ts";
import { onboard, type OnboardDependencies, OnboardRefusalError } from "../onboard.ts";
import type { InstallHerdr } from "./herdr-install-step.types.ts";
import { onboardWorld, options } from "./onboard-world-fixture.ts";

/**
 * A machine with no herdr until `installHerdr` has run; then it is found, as a PATH that holds its directory finds it.
 * @param over replaces the fake onboard's deps, field by field
 * @param install installs herdr and returns the path and version it lands at
 */
function noHerdr(over: Partial<OnboardDependencies> = {}, install: InstallHerdr = async () => ({ path: "/h/.local/bin/herdr", version: "0.9.3" })) {
  let isPresent = false;
  const calls: string[] = [];
  const harness = onboardWorld({
    which: (name) => (name === "herdr" ? (isPresent ? "/h/.local/bin/herdr" : null) : "/usr/local/bin/tool"),
    installHerdr: async () => { calls.push("install"); const done = await install(); isPresent = true; return done; },
    putOnPath: (directory) => { calls.push(`path ${directory}`); },
    ...over,
  });
  return { ...harness, calls };
}

test("A11-223: with no herdr on PATH, onboard installs the pinned herdr, says one line for it, and then starts the services", async () => {
  const harness = noHerdr();
  await onboard(options({ repos: [harness.repo] }), harness.deps);
  assert.deepEqual(harness.calls, ["install", "path /h/.local/bin"]);
  assert.equal(harness.printed.filter((line) => line.includes("herdr v")).length, 1);
  assert.ok(harness.printed.includes("  ✓ Installed herdr v0.9.3"), harness.printed.join("\n"));
  assert.deepEqual(harness.started, ["herdr", "instance", "ui", "terminal", "auto-update", "watchdog"], "herdr is the first service, started after it was installed");
  assert.ok(harness.printed.indexOf("  ✓ Installed herdr v0.9.3") < harness.printed.findIndex((line) => line.includes("Worker terminal")), "before the steps that call herdr");
});

test("A11-223: a herdr directory that is not on PATH is put on it for the run, and the person is told the line that keeps it there", async () => {
  const harness = noHerdr();
  await onboard(options({ repos: [harness.repo] }), harness.deps);
  assert.ok(harness.calls.includes("path /h/.local/bin"));
  assert.ok(harness.printed.includes('/h/.local/bin is not on your PATH. Add this line to your shell\'s rc file (~/.zshrc or ~/.bashrc), then open a new terminal:\n  export PATH="/h/.local/bin:$PATH"'), harness.printed.join("\n"));
  const onPath = noHerdr({ env: { PATH: "/usr/bin:/h/.local/bin" } });
  await onboard(options({ repos: [onPath.repo] }), onPath.deps);
  assert.deepEqual(onPath.calls, ["install"], "a directory already on PATH is left alone");
  assert.ok(onPath.printed.every((line) => !line.includes("is not on your PATH")));
});

test("A11-223: a herdr that is already on PATH is not installed again, at any version, and nothing is said of it", async () => {
  const harness = onboardWorld();
  await onboard(options({ repos: [harness.repo] }), harness.deps);
  assert.ok(harness.printed.every((line) => !line.includes("Installed herdr")));
  assert.deepEqual(harness.started, ["herdr", "instance", "ui", "terminal", "auto-update", "watchdog"]);
});

test("A11-223: a failed install stops onboard at that step with ✗ and the command to run by hand, and writes, runs and starts nothing", async () => {
  const harness = noHerdr({}, async () => { throw new HerdrInstallRefusalError("https://herdr.dev/latest.json could not be read: getaddrinfo ENOTFOUND herdr.dev"); });
  await assert.rejects(onboard(options({ repos: [harness.repo] }), harness.deps), (error: unknown) => error instanceof OnboardRefusalError && error.message === "stopped at herdr, before anything was written or started");
  assert.deepEqual(harness.printed, [
    "  ✗ herdr was not installed: https://herdr.dev/latest.json could not be read: getaddrinfo ENOTFOUND herdr.dev",
    "    Run this, then run `atomaut onboard` again:",
    "    mkdir -p ~/.local/bin && curl -fsSL https://github.com/herdrdev/herdr/releases/download/v0.9.3/herdr-macos-aarch64 -o ~/.local/bin/herdr.download && chmod +x ~/.local/bin/herdr.download && mv ~/.local/bin/herdr.download ~/.local/bin/herdr",
  ]);
  assert.deepEqual(harness.started, [], "no service is started: not herdr, the instance, the ui or the terminal");
  assert.deepEqual(harness.written, [], "no file is written");
  assert.deepEqual(harness.ran, [], "no program is run: no plugin, no integration");
  assert.deepEqual(harness.calls, ["install"], "and the PATH is not touched");
  assert.ok(!existsSync(join(harness.home, ".atomaut", "host.json")));
});

test("A11-223: an install that is not a refusal (a bug, not a network) is not hidden as one", async () => {
  const harness = noHerdr({}, async () => { throw new TypeError("deps.writeExecutable is not a function"); });
  await assert.rejects(onboard(options({ repos: [harness.repo] }), harness.deps), TypeError);
  assert.deepEqual(harness.started, []);
});

test("A11-223: an install that wrote herdr where PATH still cannot find it stops the same way", async () => {
  const harness = onboardWorld({ which: (name) => (name === "herdr" ? null : "/usr/local/bin/tool"), installHerdr: async () => ({ path: "/h/.local/bin/herdr", version: "0.9.3" }), putOnPath: () => undefined });
  await assert.rejects(onboard(options({ repos: [harness.repo] }), harness.deps), OnboardRefusalError);
  assert.ok(harness.printed.includes("  ✗ herdr was not installed: /h/.local/bin/herdr is there, but `herdr` is still not found on PATH"), harness.printed.join("\n"));
  assert.deepEqual([harness.started, harness.written, harness.ran], [[], [], []]);
});

test("A11-223: herdr gone by the time the services would start keeps all of them from starting, and says so with the hand command", async () => {
  let asked = 0;
  const harness = onboardWorld({ which: (name) => (name === "herdr" ? (asked++ < 3 ? "/usr/local/bin/herdr" : null) : "/usr/local/bin/tool") });
  await assert.rejects(onboard(options({ repos: [harness.repo], terminal: false }), harness.deps), (error: unknown) => error instanceof OnboardRefusalError && error.message.startsWith("stopped at herdr, after the host file was written"));
  assert.deepEqual(harness.started, []);
  assert.ok(harness.printed.includes("  ✗ herdr was not installed: `herdr` is no longer on PATH"), harness.printed.join("\n"));
  assert.ok(harness.printed.some((line) => line.startsWith("    mkdir -p ~/.local/bin && curl -fsSL https://github.com/herdrdev/herdr/releases/download/v0.9.3/")));
});

test("A11-223: with --no-start, nothing is started, so a herdr that is missing at the end is not a stop", async () => {
  let asked = 0;
  const harness = onboardWorld({ which: (name) => (name === "herdr" ? (asked++ < 3 ? "/usr/local/bin/herdr" : null) : "/usr/local/bin/tool") });
  await onboard(options({ repos: [harness.repo], terminal: false, start: false }), harness.deps);
  assert.deepEqual(harness.started, []);
});

test("A11-223: a herdr in the install dir that PATH does not reach is not replaced: its directory is put on PATH and nothing is downloaded", async () => {
  const harness = noHerdr({ exists: (path) => path.endsWith("/.local/bin/herdr") });
  const directory = join(harness.home, ".local", "bin");
  let isPresent = false;
  const found = { ...harness.deps, which: (name: string) => (name === "herdr" ? (isPresent ? `${directory}/herdr` : null) : "/usr/local/bin/tool"), putOnPath: (added: string) => { harness.calls.push(`path ${added}`); isPresent = true; } };
  await onboard(options({ repos: [harness.repo], start: false }), found);
  assert.deepEqual(harness.calls, [`path ${directory}`], "installHerdr is never called");
  assert.ok(harness.printed.every((line) => !line.includes("Installed herdr")));
  assert.ok(harness.printed.some((line) => line.includes(`${directory} is not on your PATH`)));
});

test("A11-223: an install that fails to write is a refusal with the hand command, not a bare error", async () => {
  const harness = noHerdr({}, async () => { throw new HerdrInstallRefusalError("/h/.local/bin/herdr could not be written: EACCES"); });
  await assert.rejects(onboard(options({ repos: [harness.repo] }), harness.deps), OnboardRefusalError);
  assert.ok(harness.printed.includes("  ✗ herdr was not installed: /h/.local/bin/herdr could not be written: EACCES"));
});
