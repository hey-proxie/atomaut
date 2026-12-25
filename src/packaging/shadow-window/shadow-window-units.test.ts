// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh
/**
 * The shadow pair's shipped units, as the host would read and install them: the two templates, the live work-tick unit whose bytes must not move, the two services' coupling, and the caps the shadow service carries.
 * Nothing here reaches the network or installs a unit: the install writes to a temp directory this file deletes.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SHIPPED_DIR, TOOL_ENTRIES, shippedUnitText as real_shippedUnitText, shippedUnits } from "../../host-units/shipped-unit-texts-and-declarations.ts";
import { hostUnitsInstall } from "../../host-units.ts";
import { homeHostConfig } from "../../host/host-config.ts";
import { trackedTopLevelDirectories } from "../../specs/region-paths.ts";

const TIMER = "a11ign-shadow-window.timer";
const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");
/** The digest of the work-tick unit the host runs today, restated from `host-tool-install.test.ts` so this file's claim is checkable alone. */
const TODAYS_WORK_TICK_SHA = "1b1e446961eda27b22f54163c9c52370119a722b5093d3aebb396661551be6f9";
/** a11ign's host with no `tool`, so the digest above is of the template whether or not the cut has set the key. */
const plainHost = (() => {
  const plain: Record<string, unknown> = { ...homeHostConfig() };
  delete plain.tool;
  return Object.freeze(plain);
})() as never;

/**
 * `shippedUnitText` on the plain host by default, since with `tool` set it reads the host's absolute `checkout`, which no CI runner has.
 * @param unit the unit's file name
 * @param dependencies the inputs that override the plain host's defaults
 */
const shippedUnitText = (unit: string, dependencies: Record<string, unknown> = {}): string | null =>
  real_shippedUnitText(unit, { host: plainHost, ...dependencies });

/**
 * What systemd reads out of a unit's non-comment lines.
 * @param unit the unit's full text
 */
const directives = (unit: string) => unit.split("\n").filter((line) => line.trim() !== "" && !line.trimStart().startsWith("#"));

/** #1650: these subtests assert the shadow pair and the live work-tick pair under a11ign's `a11ign-` unit prefix (docs/project-tree-dependency.md, row 1650). The fixture's `units.prefix` is `fixture-`, so the shipped units are `fixture-*` and no `a11ign-*` unit exists to read or install. */
const SKIP_FIXTURE = trackedTopLevelDirectories().includes("packages") ? false
  : "the fixture's units.prefix is fixture-, so the shipped units are fixture-* and no a11ign-* unit exists: these subtests assert the a11ign-shadow-window and a11ign-work-tick units that only a11ign's prefix ships";

test("the shadow pair is shipped as two templates, classified as the tool's, and renders beside the work-tick pair", { skip: SKIP_FIXTURE }, () => {
  assert.ok(TOOL_ENTRIES.includes("shadow-window.service.in") && TOOL_ENTRIES.includes("shadow-window.timer.in"));
  const names = shippedUnits();
  for (const name of ["a11ign-shadow-window.service", "a11ign-shadow-window.timer", "a11ign-work-tick.service", "a11ign-work-tick.timer"]) {
    assert.ok(names.includes(name), `${name} is shipped: ${names.join(", ")}`);
  }
  const service = shippedUnitText("a11ign-shadow-window.service") ?? "";
  const timer = shippedUnitText(TIMER) ?? "";
  assert.ok(service !== "" && timer !== "", "both render");
  assert.doesNotMatch(service + timer, /@@/, "no placeholder is left unfilled");
  assert.match(service, /^Type=oneshot$/m);
  assert.match(timer, /^OnUnitActiveSec=2min$/m, "the live timer's own cadence");
  assert.match(shippedUnitText("a11ign-work-tick.timer") ?? "", /^OnUnitActiveSec=2min$/m, "POSITIVE CONTROL: the live timer says the same line, so the equality above is of two real lines");
});

test("installing the pair changes no byte of the work-tick unit: it matches today's digest AND a rendering of the host directory without the pair", { skip: SKIP_FIXTURE }, () => {
  assertCopyWithoutPairRendersSame();
  assertInstallKeepsTodaysBytes();
});

function assertCopyWithoutPairRendersSame(): void {
  const withoutPair = mkdtempSync(join(tmpdir(), "a11y-shadow-arm-without-"));
  try {
    copyShippedWithoutPair(withoutPair);
    assertWorkTickUnchangedBy(withoutPair);
  } finally {
    rmSync(withoutPair, { recursive: true, force: true });
  }
}

function copyShippedWithoutPair(withoutPair: string): void {
  for (const name of readdirSync(SHIPPED_DIR)) {
    if (!name.startsWith("shadow-window.")) cpSync(join(SHIPPED_DIR, name), join(withoutPair, name));
  }
}

function assertWorkTickUnchangedBy(withoutPair: string): void {
  assert.equal(readdirSync(withoutPair).length, readdirSync(SHIPPED_DIR).length - 2, "POSITIVE CONTROL: the copy lacks exactly the two shadow templates");
  for (const unit of ["a11ign-work-tick.service", "a11ign-work-tick.timer"]) {
    assert.equal(shippedUnitText(unit), shippedUnitText(unit, { shippedDir: withoutPair, projectUnitsDir: null }), `${unit}: the same text with and without the pair`);
  }
}

function assertInstallKeepsTodaysBytes(): void {
  const installed = mkdtempSync(join(tmpdir(), "a11y-shadow-arm-installed-"));
  try {
    const calls = installPlainHostUnits(installed);
    assertInstalledUnits(installed, calls);
  } finally {
    rmSync(installed, { recursive: true, force: true });
  }
}

function installPlainHostUnits(installed: string): string[] {
  const calls: string[] = [];
  hostUnitsInstall({ host: plainHost, installedDir: installed, systemctl: (arguments_: string[]) => (calls.push(arguments_.join(" ")), ""), out: () => undefined });
  return calls;
}

function assertInstalledUnits(installed: string, calls: string[]): void {
  const installedService = readFileSync(join(installed, "a11ign-work-tick.service"), "utf8");
  assert.equal(sha256(installedService), TODAYS_WORK_TICK_SHA, "the installed live service is today's bytes");
  for (const unit of ["a11ign-shadow-window.service", TIMER]) assert.ok(existsSync(join(installed, unit)), `${unit} was installed`);
  assert.ok(calls.includes(`enable --now ${TIMER}`), `the timer is enabled with --now, as every timer is: ${calls.join(" | ")}`);
}

/**
 * Whether systemd counts exit status 2 as a success for a unit: it does only when the unit's `SuccessExitStatus` line lists 2.
 * @param unit the unit's full text, read for its `SuccessExitStatus` line
 */
function succeedsOnExitTwo(unit: string): boolean {
  const listed = /^SuccessExitStatus=(.*)$/m.exec(unit)?.[1].split(/\s+/).map(Number) ?? [];
  return listed.includes(2);
}

test("a failing shadow run fails the SHADOW service and not the live tick: no coupling, and the same exit 2 is a success only for the live unit", { skip: SKIP_FIXTURE }, () => {
  const shadow = shippedUnitText("a11ign-shadow-window.service") ?? "";
  const live = shippedUnitText("a11ign-work-tick.service") ?? "";
  const isLiveExit2Succeeds = succeedsOnExitTwo(live), isShadowExit2Succeeds = succeedsOnExitTwo(shadow);
  assert.equal(isLiveExit2Succeeds, true, "POSITIVE CONTROL: the live tick treats 2 as an ordinary state");
  assert.equal(isShadowExit2Succeeds, false, "the shadow service treats 2 as a failed run");
  const coupled = directives(shadow).filter((line) => /work-tick|^(After|Before|Requires|Wants|BindsTo|PartOf|OnFailure|Upholds|Conflicts)=.*work-tick/.test(line));
  assert.deepEqual(coupled, [], "nothing in the shadow service names the live tick");
  assert.notEqual(directives(live).length, 0, "POSITIVE CONTROL: the filter reads real directives");
  assert.deepEqual(directives(shadow).filter((line) => /^(After|Before|Requires|BindsTo|PartOf|OnFailure)=/.test(line)), ["After=herdr.service"],
    "the shadow service's only ordering is the one the live unit also has");
  assert.deepEqual(directives(shippedUnitText(TIMER) ?? "").filter((line) => /work-tick/.test(line)), [], "nor does its timer");
});

test("the rendered service carries memory and CPU caps, the swap cap that makes the memory cap hold, and the host declaration", { skip: SKIP_FIXTURE }, () => {
  const service = shippedUnitText("a11ign-shadow-window.service") ?? "";
  for (const key of ["MemoryHigh", "MemoryMax", "CPUQuota", "TasksMax"]) assert.match(service, new RegExp(String.raw`^${key}=\S+$`, "m"),`${key} is present`);
  assert.match(service, /^MemorySwapMax=0$/m, "MemoryMax alone let a runaway put 7.9 GB into swap for 19 s (measured 2026-10-01)");
  assert.match(service, /^Environment=NODE_OPTIONS=--max-old-space-size=\d+$/m, "the heap cap, which the candidate child inherits");
  assert.match(service, /^Environment=ATOMAUT_HOST=\/\S+\/\.agent-org\/host\.json$/m, "the candidate resolves a11ign's project from the host declaration (#2873)");
  assert.match(service, /^Environment=NODE_COMPILE_CACHE=%h\/\.cache\/node-compile-cache$/m);
  const exec = /^ExecStart=(.*)$/m.exec(service)?.[1] ?? "";
  assert.match(exec, /--window-timer=a11ign-shadow-window\.timer\b/, "the runner is told which timer to disable");
  assert.match(exec, /--candidate=\S+\/repos\/agent-org\/src\/work-gate\.ts\b/, "the candidate is the #2866 clone's gate");
  const scratch = [/--copy-dir=(\S+)/, /--record=(\S+)/].map((flag) => flag.exec(exec)?.[1] ?? "");
  for (const path of scratch) {
    assert.match(path, /\.local\/state\/a11ign-shadow-window\//, `${path} is in the scratch area the runner owns`);
    assert.doesNotMatch(path, /\.cache\/a11ign\//, `${path} is not inside the live state directory`);
  }
  const without = service.replace(/^MemoryMax=.*$/m, "");
  assert.doesNotMatch(without, /^MemoryMax=/m, "POSITIVE CONTROL: removing the line is noticed by the same reader");
});
