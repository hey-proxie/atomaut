// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- a temporary home, with a stand-in service manager; no unit of this machine is asked about or changed
/** HEY-280: how the board tells an auto-update that runs, was turned off, was cut short in its rename or is missing, and that it starts the one of 2026-12-19 again */
import assert from "node:assert/strict";
import { test } from "node:test";
import { COMMANDS } from "../../commands.ts";
import { oldUnitNames, UPDATER_NAMES, UPDATER } from "../../install/service.ts";
import type { RunResult, ServiceDependencies } from "../../install/service.ts";
import { isUpdateRunning } from "../../install/tool-copy/tool-install.ts";
import { testEach } from "../../lib/test-each.ts";
import { oldEnvironmentOf, updaterState } from "./reads.ts";
import type { ReadCase, Said } from "./reads.types.ts";

const HOME = "/home/me";
const OLD = oldUnitNames(UPDATER);

/**
 * A machine that has the files named and no others.
 * @param platform the service manager it runs
 * @param files the names of its files
 */
function machine(platform: "linux" | "darwin", files: readonly string[]): ServiceDependencies {
  return {
    platform, env: {}, home: HOME, uid: 501, node: "/node", toolRoot: "/tool", commands: COMMANDS, user: "me", read: () => null,
    exists: (path) => files.some((name) => path.endsWith(`/${name}`)), write: refused, run: refused,
  };
}

const refused = (): never => { throw new Error("the board's thread runs and writes nothing here"); };

const answer = (stdout: string, status = 0): RunResult => ({ status, stdout, stderr: "" });

/** What the stand-in managers say: the units that run or are loaded, and those that are disabled. */

/**
 * A systemd that answers for its units.
 * @param said the units that run or are disabled; every other one is stopped and enabled
 */
const systemd = (said: Said) => async (_file: string, [, verb, unit]: readonly string[]): Promise<RunResult> => {
  if (verb === "is-enabled") return answer(said.disabled?.includes(unit) ? "disabled\n" : "enabled\n");
  if (said.activating?.includes(unit)) return answer("activating\n", 3);
  return said.active?.includes(unit) ? answer("active\n") : answer("inactive\n", 3);
};

/**
 * A launchd that answers for its jobs.
 * @param said the jobs that are loaded or disabled
 */
const launchd = (said: Said) => async (_file: string, [verb, target]: readonly string[]): Promise<RunResult> => {
  if (verb === "print-disabled") return answer((said.disabled ?? []).map((label) => `\t\t"${label}" => disabled\n`).join(""));
  return said.active?.some((label) => target.endsWith(`/${label}`)) ? answer("state = not running\n") : answer("", 113);
};

testEach("HEY-280: how the auto-update stands on systemd", [
  { name: "its timer runs", files: [UPDATER_NAMES.timer], said: { active: [UPDATER_NAMES.timer] }, state: "running" },
  { name: "there is no unit", files: [], said: {}, state: "not-registered" },
  { name: "its timer is stopped and still enabled", files: [UPDATER_NAMES.timer], said: {}, state: "stopped" },
  { name: "a person disabled its timer", files: [UPDATER_NAMES.timer], said: { disabled: [UPDATER_NAMES.timer] }, state: "off" },
  { name: "it is marked as off, with no unit", files: ["auto-update-off"], said: {}, state: "off" },
  { name: "it is marked as off and its timer still runs", files: ["auto-update-off", UPDATER_NAMES.timer], said: { active: [UPDATER_NAMES.timer] }, state: "running" },
  { name: "it is marked as off and its old timer still runs", files: ["auto-update-off", OLD.timer], said: { active: [OLD.timer] }, state: "running" },
  { name: "it is marked as off beside an old unit", files: ["auto-update-off", OLD.systemd], said: {}, state: "off" },
  { name: "only its old service is left, as on 2026-12-19", files: [OLD.systemd], said: {}, state: "cut-short" },
  { name: "its old timer still runs", files: [OLD.systemd, OLD.timer], said: { active: [OLD.timer] }, state: "running" },
  { name: "an update runs in its old service", files: [OLD.systemd], said: { activating: [OLD.systemd] }, state: "running" },
  { name: "a person disabled its old timer", files: [OLD.systemd, OLD.timer], said: { disabled: [OLD.timer] }, state: "off" },
  { name: "the rename disabled its old timer and died before the new one ran", files: [OLD.systemd, OLD.timer, UPDATER_NAMES.timer], said: { disabled: [OLD.timer] }, state: "cut-short" },
  { name: "the rename died before it enabled the new timer", files: [OLD.systemd, UPDATER_NAMES.timer], said: { disabled: [UPDATER_NAMES.timer] }, state: "cut-short" },
] satisfies ReadCase[], async ({ files, said, state }) => {
  assert.equal(await updaterState(machine("linux", files), systemd(said)), state);
});

const PLIST = `${UPDATER_NAMES.launchd}.plist`;
const OLD_PLIST = `${OLD.launchd}.plist`;

testEach("HEY-280: how the auto-update stands on launchd", [
  { name: "its job is loaded, beside the old plist its own update kept", files: [PLIST, OLD_PLIST], said: { active: [UPDATER_NAMES.launchd], disabled: [OLD.launchd] }, state: "running" },
  { name: "its job is not loaded", files: [PLIST], said: {}, state: "stopped" },
  { name: "a person disabled its job", files: [PLIST], said: { disabled: [UPDATER_NAMES.launchd] }, state: "off" },
  { name: "its old job is loaded", files: [OLD_PLIST], said: { active: [OLD.launchd] }, state: "running" },
  { name: "its old job is not loaded", files: [OLD_PLIST], said: {}, state: "cut-short" },
  { name: "a person disabled its old job", files: [OLD_PLIST], said: { disabled: [OLD.launchd] }, state: "off" },
] satisfies ReadCase[], async ({ files, said, state }) => {
  assert.equal(await updaterState(machine("darwin", files), launchd(said)), state);
});

test("HEY-280: an update that is at work is left to finish the rename", async () => {
  const dependencies = machine("linux", [OLD.systemd]);
  assert.equal(await updaterState(dependencies, systemd({}), () => true), "running");
  assert.equal(await updaterState(dependencies, systemd({}), () => false), "cut-short");
});

/**
 * The lock file of a running update: held by process 4242 when its path is the tool's.
 * @param path the file read
 */
const lock = (path: string): string | null => (path === "/tool/update.lock" ? "4242\n" : null);

test("HEY-280: an update is running while its lock names a live process", () => {
  assert.equal(isUpdateRunning("/tool", lock, (pid) => pid === 4242), true);
  assert.equal(isUpdateRunning("/tool", lock, () => false), false);
  assert.equal(isUpdateRunning("/tool", () => null, () => true), false);
});

test("HEY-280: the start keeps the PATH and GH_CONFIG_DIR of the old unit", () => {
  const read = (path: string) => (path.endsWith(OLD.systemd) ? "[Service]\nEnvironment=\"PATH=/old/bin\"\nEnvironment=\"GH_CONFIG_DIR=/old/gh\"\nEnvironment=\"ATOMAUT_HOST=/old/host.json\"\n" : null);
  assert.deepEqual(oldEnvironmentOf({ ...machine("linux", [OLD.systemd]), read }), { PATH: "/old/bin", GH_CONFIG_DIR: "/old/gh" });
  assert.deepEqual(oldEnvironmentOf(machine("linux", [])), {});
});

test("HEY-280: a service manager that gives no answer is an unknown state, not a missing timer", async () => {
  const dependencies = machine("linux", [UPDATER_NAMES.timer]);
  assert.equal(await updaterState(dependencies, async () => ({ status: 1, stdout: "", stderr: "Failed to connect to bus" })), "unknown");
  assert.equal(await updaterState(machine("linux", [UPDATER_NAMES.timer, "auto-update-off"]), async () => ({ status: 1, stdout: "", stderr: "" })), "off");
  assert.equal(await updaterState(dependencies, async () => { throw new Error("did not answer within 5 s"); }), "unknown");
});
