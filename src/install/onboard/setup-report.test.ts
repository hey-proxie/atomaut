import assert from "node:assert/strict";
import { test } from "node:test";

import type { Check } from "../doctor/rows/check-row.types.ts";
import { onboard } from "../onboard.ts";
import { KEY, onboardWorld, options } from "./onboard-world-fixture.ts";
import { seedProfile } from "./onboard-world-fixture/example-plugin.ts";
import type { ServicesToStart, VerboseOutput } from "./setup-report.types.ts";

test("onboard ends with a clear line that this machine is set up and the commands to run next, whether or not services start", async () => {
  await assertEndsWithNext({ start: true }, ["  open the board        http://127.0.0.1:4748/"]);
  await assertEndsWithNext({ start: false }, []);
});

async function assertEndsWithNext(services: ServicesToStart, boardRows: readonly string[]): Promise<void> {
  const { deps: onboardDependencies, repo, stored, printed } = onboardWorld();
  stored.set("keychain:agent-org-linear", KEY);
  await onboard(options({ repos: [`netbox=${repo}`], keychain: "agent-org-linear", ...services }), onboardDependencies);
  const end = printed.slice(printed.indexOf("atomaut is set up on this machine."));
  assert.deepEqual(end, ["atomaut is set up on this machine.", "\nNext:", ...boardRows,
    "  atomaut ticket:pair   pair a browser with the board (add --terminal for the worker terminal)", "  atomaut doctor        check everything works"], `start ${services.start}`);
  assert.ok(printed.every((line) => !line.includes("to pair a new device")), "the old sentence is replaced by the Next: block");
}

test("a doctor check that only warns is drawn as a ! line with its fix, and does not make the machine incomplete", async () => {
  const warned: Check[] = [{ name: "ui build", ok: true, detail: "no build is installed", fix: "run `pnpm ui:build`", warning: true }];
  const { deps: onboardDependencies, repo, stored, printed } = onboardWorld({ diagnose: async () => warned });
  stored.set("keychain:agent-org-linear", KEY);
  await onboard(options({ repos: [`netbox=${repo}`], keychain: "agent-org-linear" }), onboardDependencies);
  assert.ok(printed.includes("  ! ui build: no build is installed") && printed.includes("    run `pnpm ui:build`"), printed.join("\n"));
  assert.ok(printed.includes("atomaut is set up on this machine."));
});

test("browsers that start but whose install reported a problem are ready, with the problem drawn as a warning", async () => {
  const { deps: onboardDependencies, repo, stored, printed } = onboardWorld({}, [], (file, arguments_) => (file === "node" && arguments_.includes("install") ? { status: 1, stdout: "", stderr: "download interrupted" } : undefined));
  stored.set("keychain:agent-org-linear", KEY);
  await onboard(options({ repos: [`netbox=${repo}`], keychain: "agent-org-linear" }), onboardDependencies);
  assert.ok(printed.includes("  ✓ Browsers for page captures installed"));
  assert.ok(printed.includes("  ! Installing the browsers reported a problem") && printed.includes("    the Chromium browsers did not install: download interrupted"), printed.join("\n"));
  assert.ok(printed.includes("atomaut is set up on this machine."), "a warning does not count");
});

test("an unattended onboard whose profile names a reviewer App with no key says so as a ✗, and does not call the machine set up", async () => {
  const { deps: onboardDependencies, home, repo, stored, printed } = onboardWorld({ platform: "linux" });
  stored.set("keychain:agent-org-linear", KEY);
  seedProfile(home, repo);
  await onboard(options({ profile: "example-laptop", keychain: "agent-org-linear", start: false }), onboardDependencies);
  assert.ok(printed.includes("  ✗ Reviewer App key is not set"), printed.join("\n"));
  assert.ok(printed.some((line) => line.includes("NO reviewer App key is set for example-reviewer")));
  assert.ok(printed.includes("atomaut is not fully set up: 1 step above needs fixing.") || printed.some((line) => line.startsWith("atomaut is not fully set up")));
});

test("a doctor check that fails ends onboard with its ✗ line and fix, and says the machine is not fully set up; the full report is for --verbose", async () => {
  for (const verbose of [false, true]) {
    const printed = await assertFailedCheckSaid({ verbose });
    assert.equal(printed.some((line) => line.includes("instance: running") || line.startsWith("instance")), verbose, "the whole report only with --verbose");
  }
});

/** Onboards a machine with one failing check, printing as `output` says, and asserts how the failure is said. @returns everything printed */
async function assertFailedCheckSaid(output: VerboseOutput): Promise<string[]> {
  const failing: Check[] = [{ name: "instance", ok: true, detail: "running", fix: null }, { name: "board key", ok: false, detail: "no key is set", fix: "run `atomaut ticket:pair`" }];
  const { deps: onboardDependencies, repo, stored, printed } = onboardWorld({ diagnose: async () => failing });
  stored.set("keychain:agent-org-linear", KEY);
  await onboard(options({ repos: [`netbox=${repo}`], keychain: "agent-org-linear", ...output }), onboardDependencies);
  assert.ok(printed.includes("  ✗ board key: no key is set") && printed.includes("    run `atomaut ticket:pair`"), printed.join("\n"));
  assert.ok(printed.includes("atomaut is not fully set up: 1 step above needs fixing."));
  assert.ok(!printed.includes("atomaut is set up on this machine."));
  return printed;
}
