/**
 * The scheduled reboot's shipped unit pair (#4053): the text the units render, and the drift host:check finds against the installed copies.
 */
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, test } from "node:test";
import { REBOOT_SERVICE } from "../host-kernel.ts";
import { shippedUnitText, shippedUnits } from "../host-units/shipped-unit-texts-and-declarations.ts";
import { unitDrift, unitState } from "../host-units/host-drift-findings-and-notes.ts";
import { homeHostConfig } from "../host-config.ts";
import { trackedTopLevelDirs } from "../region-paths.ts";
import { withoutKeys } from "../lib/without-keys.ts";
import { tmpDirForFile } from "../lib/tmp-fixture.ts";

/** These subtests assert the `a11ign-kernel-reboot` names, which only a11ign's unit prefix ships; the fixture's prefix is `fixture-`, so they are skipped there. */
const SKIP_FIXTURE = trackedTopLevelDirs().includes("packages") ? false
  : "the fixture's units.prefix is fixture-, so the shipped pair is fixture-kernel-reboot.*: these subtests assert the a11ign-kernel-reboot.* names that only a11ign's prefix ships";

/**
 * A checkout that declares a project, for the hosts below. No hook runs in a file whose every test is skipped, so it is made only when one will run.
 * @param dir the scratch directory it is made in
 */
function projectCheckoutUnder(dir: string): string {
  const project = join(dir, "project");
  mkdirSync(join(project, ".agent-org"), { recursive: true });
  writeFileSync(join(project, ".agent-org", "project.json"), JSON.stringify({ schema: 1 }));
  return project;
}

describe("the scheduled reboot: the shipped unit pair (#4053)", () => {
  const SERVICE = "a11ign-kernel-reboot.service";
  const TIMER = "a11ign-kernel-reboot.timer";
  const scratch = SKIP_FIXTURE === false ? tmpDirForFile("host-kernel-units-") : "/not-made-when-skipped";
  const project = SKIP_FIXTURE === false ? projectCheckoutUnder(scratch) : scratch;
  const home = homeHostConfig();
  const untooled = withoutKeys((home as unknown) as Record<string, unknown>, "tool");
  const plainHost = (untooled as any);
  const toolHost = ({ ...untooled, projects: [{ id: home.primary, checkout: project }], tool: "/tool" } as any);
  const text = (unit: string, host: any = toolHost) => String(shippedUnitText(unit, { host }));

  test("both units ship and render, and the service is the name the drain excuses (the positive control for every pin below)", { skip: SKIP_FIXTURE }, () => {
    assert.deepEqual(shippedUnits().filter((u) => u.includes("kernel-reboot")).sort(), [SERVICE, TIMER]);
    assert.equal(SERVICE, REBOOT_SERVICE, "whatHolds excuses this name; a rename that misses one of them makes every scheduled run defer");
    assert.match(text(SERVICE), /^\[Service\]$/m);
    assert.match(text(TIMER), /^\[Timer\]$/m);
  });

  test("the service's ExecStart is exactly `--reboot` -- one ExecStart, the module, and no other flag", { skip: SKIP_FIXTURE }, () => {
    const starts = text(SERVICE).split("\n").filter((line) => /^ExecStart=/.test(line));
    assert.equal(starts.length, 1);
    assert.equal(starts[0], "ExecStart=%h/.local/bin/node src/host-kernel.ts --reboot", "the tool form");
    assert.equal(text(SERVICE, plainHost).split("\n").filter((line) => /^ExecStart=/.test(line)).join(), "ExecStart=%h/.local/bin/node packages/agent-org/src/host-kernel.ts --reboot", "the plain form");
    assert.doesNotMatch(text(SERVICE), /^ExecStart.*--(self|row|read-back)/m);
    assert.match(text(SERVICE), /^Type=oneshot$/m);
    assert.doesNotMatch(text(SERVICE), /^\[Install\]/m, "a boot must not start a reboot");
  });

  test("the timer says exactly `ceo`'s hour, and carries no `Requires=`, so `host:install`'s `enable --now` cannot reboot the host", { skip: SKIP_FIXTURE }, () => {
    assert.match(text(TIMER), /^OnCalendar=\*-\*-\* 05:30:00 Europe\/London$/m);
    assert.equal(text(TIMER).split("\n").filter((line) => /^OnCalendar=/.test(line)).length, 1);
    assert.doesNotMatch(text(TIMER), /^Requires=/m);
    assert.doesNotMatch(text(TIMER), /^Persistent=/m, "a catch-up would fire at boot");
    assert.match(text(TIMER), /^WantedBy=timers\.target$/m);
  });

  test("host:check finds the pair CURRENT once installed; a missing, edited or untouched-but-different copy is reported", { skip: SKIP_FIXTURE }, () => {
    const installedDir = join(scratch, "installed");
    mkdirSync(installedDir, { recursive: true });
    const systemctl = (args: string[]) => (args[0] === "is-enabled" ? "enabled" : "active");
    const states = () => [SERVICE, TIMER].map((unit) => unitState(unit, { installedDir, systemctl, host: toolHost }));
    assert.deepEqual(unitDrift(states()).map((d) => `${d.unit}: ${d.problem}`), [`${SERVICE}: NOT INSTALLED`, `${TIMER}: NOT INSTALLED`], "the control: absent is reported");
    for (const unit of [SERVICE, TIMER]) writeFileSync(join(installedDir, unit), text(unit));
    assert.deepEqual(unitDrift(states()), [], "installed from the shipped text, the pair is current");
    writeFileSync(join(installedDir, TIMER), text(TIMER).replace("05:30", "04:30"));
    assert.deepEqual(unitDrift(states()).map((d) => `${d.unit}: ${d.problem}`), [`${TIMER}: STALE`]);
  });
});

