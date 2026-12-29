import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, test } from "node:test";

import { homeHostConfig } from "../host/host-config.ts";
import type { HostConfig } from "../host/host-config.types.ts";
import { unitDrift, unitState } from "../host-units/host-drift-findings-and-notes/systemd-unit-state.ts";
import { shippedUnits, shippedUnitText } from "../host-units/shipped-unit-texts-and-declarations.ts";
import { withoutKeys } from "../lib/values/without-keys.ts";
import { trackedTopLevelDirectories } from "../specs/region-paths.ts";
import { REBOOT_SERVICE, scratchDirectory } from "./fake-host.test.support.ts";


/** These subtests assert the `a11ign-kernel-reboot` names, which only a11ign's unit prefix ships; the fixture's prefix is `fixture-`, so they are skipped there. */
const SKIP_FIXTURE = trackedTopLevelDirectories().includes("packages") ? false
  : "the fixture's units.prefix is fixture-, so the shipped pair is fixture-kernel-reboot.*: these subtests assert the a11ign-kernel-reboot.* names that only a11ign's prefix ships";

/** The tests' folder. None is made when they are skipped: a file that runs no test runs no `after` either, so nothing would remove it. */
const scratch = SKIP_FIXTURE ? "" : scratchDirectory();

/**
 * The systemctl a fixture host answers with: enabled for `is-enabled`, active for anything else.
 * @param arguments_ the systemctl arguments
 */
const systemctl = (arguments_: string[]) => (arguments_[0] === "is-enabled" ? "enabled" : "active");

describe("the scheduled reboot: the shipped unit pair (#4053)", () => {
  const SERVICE = "a11ign-kernel-reboot.service";
  const TIMER = "a11ign-kernel-reboot.timer";
  const project = join(scratch, "project");
  if (!SKIP_FIXTURE) {
    mkdirSync(join(project, ".agent-org"), { recursive: true });
    writeFileSync(join(project, ".agent-org", "project.json"), JSON.stringify({ schema: 1 }));
  }
  const home = homeHostConfig();
  const untooled = withoutKeys(home, "tool");
  const plainHost: HostConfig = untooled;
  const toolHost: HostConfig = { ...untooled, projects: [{ id: home.primary, checkout: project }], tool: "/tool" };
  const text = (unit: string, host: HostConfig = toolHost) => String(shippedUnitText(unit, { host }));

  test("both units ship and render, and the service is the name the drain excuses (the positive control for every pin below)", { skip: SKIP_FIXTURE }, () => {
    assert.deepEqual(shippedUnits().filter((u) => u.includes("kernel-reboot")).toSorted((a, b) => (a < b ? -1 : Number(a > b))), [SERVICE, TIMER]);
    assert.equal(SERVICE, REBOOT_SERVICE, "whatHolds excuses this name; a rename that misses one of them makes every scheduled run defer");
    assert.match(text(SERVICE), /^\[Service\]$/m);
    assert.match(text(TIMER), /^\[Timer\]$/m);
  });

  test("the service's ExecStart is exactly `--reboot` -- one ExecStart, the module, and no other flag", { skip: SKIP_FIXTURE }, () => {
    const starts = text(SERVICE).split("\n").filter((line) => line.startsWith("ExecStart="));
    assert.equal(starts.length, 1);
    assert.equal(starts[0], "ExecStart=%h/.local/bin/node src/host-kernel.ts --reboot", "the tool form");
    assert.equal(text(SERVICE, plainHost).split("\n").filter((line) => line.startsWith("ExecStart=")).join(','), "ExecStart=%h/.local/bin/node packages/agent-org/src/host-kernel.ts --reboot", "the plain form");
    assert.doesNotMatch(text(SERVICE), /^ExecStart.*--(self|row|read-back)/m);
    assert.match(text(SERVICE), /^Type=oneshot$/m);
    assert.doesNotMatch(text(SERVICE), /^\[Install\]/m, "a boot must not start a reboot");
  });

  test("the timer says exactly `ceo`'s hour, and carries no `Requires=`, so `host:install`'s `enable --now` cannot reboot the host", { skip: SKIP_FIXTURE }, () => {
    assert.match(text(TIMER), /^OnCalendar=\*-\*-\* 05:30:00 Europe\/London$/m);
    assert.equal(text(TIMER).split("\n").filter((line) => line.startsWith("OnCalendar=")).length, 1);
    assert.doesNotMatch(text(TIMER), /^Requires=/m);
    assert.doesNotMatch(text(TIMER), /^Persistent=/m, "a catch-up would fire at boot");
    assert.match(text(TIMER), /^WantedBy=timers\.target$/m);
  });

  test("host:check finds the pair CURRENT once installed; a missing, edited or untouched-but-different copy is reported", { skip: SKIP_FIXTURE }, () => {
    const installedDirectory = join(scratch, "installed");
    mkdirSync(installedDirectory, { recursive: true });
    const states = () => [SERVICE, TIMER].map((unit) => unitState(unit, { installedDir: installedDirectory, systemctl, host: toolHost }));
    assert.deepEqual(unitDrift(states()).map((d) => `${d.unit}: ${d.problem}`), [`${SERVICE}: NOT INSTALLED`, `${TIMER}: NOT INSTALLED`], "the control: absent is reported");
    for (const unit of [SERVICE, TIMER]) writeFileSync(join(installedDirectory, unit), text(unit));
    assert.deepEqual(unitDrift(states()), [], "installed from the shipped text, the pair is current");
    writeFileSync(join(installedDirectory, TIMER), text(TIMER).replace("05:30", "04:30"));
    assert.deepEqual(unitDrift(states()).map((d) => `${d.unit}: ${d.problem}`), [`${TIMER}: STALE`]);
  });
});
