/**
 * HEY-478: the pair that runs the private temporary folder's age-out rule. Every directory is a temp one this file builds, and `systemctl` is a function that remembers what it was told.
 */
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// requires: history
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { PROJECT_ROOT } from "../packaging/host-units-project.ts";
import { hostUnitsInstall, hostUnitsUpkeep } from "../host-units.ts";
import { parseHostConfig } from "../host/host-config.ts";
import { temporaryDirectory } from "../lib/temporary-fixture.ts";
import { unitDrift, unitState } from "./host-drift-findings-and-notes.ts";
import { shippedUnitText, SHIPPED_DIR } from "./shipped-unit-texts-and-declarations.ts";
import { installTmpfiles, USER_TMPFILES_DIR } from "./unit-writes.ts";

const UNITS = { prefix: "a11ign-", boardReportWorkflow: "board-report.yml", own: [] as string[] };
const SERVICE = "a11ign-tmp-ageout.service";
const TIMER = "a11ign-tmp-ageout.timer";

const host = parseHostConfig(readFileSync(join(PROJECT_ROOT, ".agent-org/host.json"), "utf8"), "tmp-ageout test host.json");
const release = (unit: string) => shippedUnitText(unit, { shippedDir: SHIPPED_DIR, host, units: UNITS, projectUnitsDir: "" }) ?? "";

/**
 * Runs one of the two installs on a host that lacks the pair, and checks which timers it turned on.
 * @param install the install under test
 */
function assertEnablesBackstop(install: typeof hostUnitsInstall | typeof hostUnitsUpkeep) {
  const rig = hostWithoutThePair();
  install(rig.dependencies as never);
  assert.ok(rig.calls.includes(`enable --now ${TIMER}`), rig.calls.join("\n"));
  assert.deepEqual(rig.calls.filter((call) => call.includes("systemd-tmpfiles-clean")), [], "the user manager's own timer, which runs every rule, is never touched");
}

function hostWithoutThePair() {
  const installedDirectory = join(temporaryDirectory("tmp-ageout-"), "systemd/user");
  mkdirSync(installedDirectory, { recursive: true });
  const calls: string[] = [];
  const dependencies = { installedDir: installedDirectory, host, units: UNITS, projectUnitsDir: "", declaredKeys: new Set<string>(), git: () => "", out: () => undefined,
    write: () => undefined, mkdir: () => undefined, systemctl: (arguments_: string[]) => { calls.push(arguments_.join(" ")); return ""; } };
  return { calls, dependencies };
}

test("HEY-478: an install on a host with the backstop off ends with its timer enabled, by hand and after an update", () => {
  const installs = [hostUnitsInstall, hostUnitsUpkeep];
  for (const install of installs) assertEnablesBackstop(install);
});

test("HEY-478: host:check names the backstop when it is off", () => {
  const state = unitState(TIMER, { host, units: UNITS, projectUnitsDir: "", installedDir: "/installed", read: ((path: string) => (path.startsWith("/installed") ? release(TIMER) : readFileSync(path, "utf8"))) as never,
    exists: (() => true) as never, systemctl: ((arguments_: string[]) => (arguments_[0] === "is-enabled" ? "disabled" : "inactive")) as never });
  assert.deepEqual(unitDrift([state]).map(({ unit, problem }) => [unit, problem]), [[TIMER, "NOT ENABLED"]]);
});

test("HEY-478: the service cleans by atomaut's own rule file and no other", () => {
  const [installed, ...others] = installTmpfiles({ write: () => undefined, mkdir: (() => undefined) as never, out: () => undefined });
  assert.deepEqual(others, [], "one shipped rule");
  const commands = release(SERVICE).split("\n").filter((line) => line.startsWith("Exec"));
  const cleaned = join(USER_TMPFILES_DIR, installed!).replace(process.env.HOME!, () => "%h");
  assert.deepEqual(commands, [`ExecStart=/usr/bin/systemd-tmpfiles --user --clean ${cleaned}`]);
});
