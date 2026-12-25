/**
 * no-token: none -- every check's reading is injected: no `node`, PATH, Keychain, service manager or port is asked
 */

import type { DoctorDeps as DoctorDependencies } from "../doctor-dependencies.types.ts";
import { byName, dependencies, NOW, HOUR } from "../fake-machine-fixture.ts";
import { diagnose } from "../diagnose.ts";
import { test } from "node:test";
import type { UpdateStatus, StatusFile } from "../../update/update-safety.types.ts";
import type { RunVersion } from "../../../ticket-mode/queue/queue-pins.types.ts";
import assert from "node:assert/strict";

const checksOf = async (over: Partial<DoctorDependencies> = {}) => byName(await diagnose(dependencies(over)));

const RELEASES = ["v0.243.0", "v0.244.0", "v0.245.0", "v0.246.0", "v0.247.0", "v0.248.0"];
const status = (over: Partial<UpdateStatus> = {}): UpdateStatus => ({
  checkedAt: "2026-10-18T09:00:00.000Z", channel: "release", installed: "v0.243.0", latest: "v0.248.0", latestSince: "2026-10-17T08:00:00.000Z", ...over,
});
const present = (over: Partial<UpdateStatus> = {}): StatusFile => ({ kind: "status", status: status(over) });
/**
 * The update-lag row of the diagnosis. A release behind is not a failure while the install is inside the window the update has to move it in.
 * @param over the dependencies to change from the defaults
 */
const lagOf = async (over: Partial<DoctorDependencies>) => {
  const checks = await checksOf({ releaseTags: () => RELEASES, ...over });
  return checks["update lag"];
};

const lagOfEntry = async (key: "ok" | "detail", ...arguments_: Parameters<typeof lagOf>) => {
  const rows = await lagOf(...arguments_);
  return rows[key];
};

const now = () => Date.parse("2026-10-17T10:00:00.000Z");
const checkedAgo = (minutes: number, over: Partial<UpdateStatus> = {}) => ({ updateStatus: () => present({ installed: "v0.248.0", checkedAt: new Date(NOW - minutes * 60e3).toISOString(), ...over }) });
const copy = (commit: string, path = "/p/cache/m/conv/0.1.0") => [{ plugin: "conv@m", path, commit }];

test("A11-90: doctor fails an update status file it cannot read or parse, rather than passing it as no status", async () => {
  const unreadable = await lagOf({ updateStatus: () => ({ kind: "unreadable", why: "EACCES: permission denied" }) });
  assert.equal(unreadable.ok, false);
  assert.equal(unreadable.detail, "the update status file cannot be read: EACCES: permission denied");
  assert.equal(unreadable.fix, "run `atomaut update`, which writes the file again, or check its permissions");
  const corrupt = await lagOf({ updateStatus: () => ({ kind: "unreadable", why: "it is not valid JSON" }) });
  assert.equal(corrupt.ok, false);
  assert.match(corrupt.detail, /it is not valid JSON$/);
});

test("A11-90: doctor says how many releases behind the install is, and since when", async () => {
  const behind = await lagOf({ updateStatus: () => present(), now });
  assert.equal(behind.ok, true);
  assert.equal(behind.detail, "installed v0.243.0, latest v0.248.0: 5 releases behind, since 2026-10-17T08:00:00.000Z");
});

test("A11-169: doctor fails an install behind for longer than tickets.updateMaxDeferHours and an hour's grace, and passes it inside that or while a breaking update drains", async () => {
  const within = await lagOf({ updateStatus: () => present({ latestSince: new Date(NOW - 2.5 * HOUR).toISOString() }) });
  assert.equal(within.ok, true);
  const late = await lagOf({ updateStatus: () => present({ latestSince: new Date(NOW - 3 * HOUR - 60e3).toISOString() }) });
  assert.equal(late.ok, false);
  assert.match(late.detail, /; the update that runs every ten minutes should have moved it by now$/);
  assert.equal(late.fix, "run `atomaut update`, then check `atomaut status auto-update`");
  const draining = await lagOf({ updateStatus: () => present({ latestSince: new Date(NOW - 5 * HOUR).toISOString() }),
    drain: () => ({ kind: "draining", record: { target: "v0.248.0", since: "2026-10-18T07:00:00.000Z", deadline: "2026-10-18T09:00:00.000Z", stopped: [] } }) });
  assert.equal(draining.ok, true, "a breaking update waiting on live runs is not a timer that is not moving it");
  assert.match(draining.detail, /; draining: a breaking update waits on live runs until 2026-10-18T09:00:00.000Z$/);
});

test("HEY-280: doctor fails a last check older than an hour, on either channel, and does not say from it what is newest", async () => {
  const old = await lagOf(checkedAgo(3 * 24 * 60));
  assert.equal(old.ok, false);
  assert.equal(old.detail, "installed v0.248.0 at the last check, 3 d 0 h ago, which saw v0.248.0 as the latest; whether a newer release is out is not known, and the update should check every ten minutes");
  assert.equal(old.fix, "run `atomaut update`, then check `atomaut status auto-update`");
  assert.equal(await lagOfEntry("ok", checkedAgo(61)), false);
  assert.equal(await lagOfEntry("detail", checkedAgo(59)), "installed v0.248.0, which is the latest release");
  assert.equal(await lagOfEntry("ok", checkedAgo(61, { channel: "main", installed: "main-3846c6e", latest: "main" })), false);
  const stale = await lagOf(checkedAgo(0, { checkedAt: "yesterday" }));
  assert.match(stale.detail, /^installed v0\.248\.0 at the last check, at yesterday, /);
});

test("HEY-280: doctor passes an old check when a person turned updates off, and says so", async () => {
  const off = await lagOf({ updatesOff: () => true, updateStatus: () => present({ checkedAt: new Date(NOW - 2 * HOUR).toISOString() }) });
  assert.equal(off.ok, true);
  assert.equal(off.detail, "updates are off on purpose; installed v0.243.0 at the last check, 2 h 0 min ago, which saw v0.248.0 as the latest");
});

test("A11-90: doctor passes an install at the newest release, one no update has checked, and one that follows main, and fails one not at a release", async () => {
  assert.equal(await lagOfEntry("detail", { updateStatus: () => present({ installed: "v0.248.0" }) }), "installed v0.248.0, which is the latest release");
  assert.equal(await lagOfEntry("detail", {}), "no update has checked this install yet, so how far behind the latest release it is not known");
  assert.equal(await lagOfEntry("ok", { updateStatus: () => present({ channel: "main", installed: "3846c6e", latest: "main" }) }), true);
  const detached = await lagOf({ updateStatus: () => present({ installed: "3846c6e" }) });
  assert.equal(detached.ok, false);
  assert.equal(detached.detail, "installed at 3846c6e, which is not a release");
});

const run = (key: string, toolVersion: string | null, pluginCopy: RunVersion["pluginCopy"] = []): RunVersion => ({ key, toolVersion, toolRoot: toolVersion === null ? null : `/t/versions/${toolVersion}`, pluginCopy });

test("A11-169: doctor lists each live run's version beside the instance's, and one line when every run is on the instance's", async () => {
  const mixed = await checksOf({ runs: () => [run("A11-170", "v0.273.0"), run("A11-171", "v0.280.0"), run("A11-172", null)] });
  assert.equal(mixed["run A11-170"].detail, "v0.273.0 (instance v0.280.0)");
  assert.equal(mixed["run A11-171"].detail, "v0.280.0 (instance v0.280.0)");
  assert.equal(mixed["run A11-172"].detail, "a version not recorded (instance v0.280.0)");
  assert.equal(mixed["run versions"], undefined);
  const same = await checksOf({ runs: () => [run("A11-170", "v0.280.0"), run("A11-171", "v0.280.0")] });
  assert.equal(same["run versions"].detail, "all 2 runs are on v0.280.0");
  assert.equal(same["run A11-170"], undefined);
  const none = await checksOf();
  assert.equal(none["run versions"], undefined, "no live or parked run: nothing to list");
});

test("A11-169: a refresh that rewrote a plugin folder in place under a live run fails the plugin copy row, and a refresh into a new folder does not", async () => {
  const started = [run("A11-170", "v0.280.0", copy("aaa"))];
  const rewritten = await checksOf({ runs: () => started, pluginCopies: () => copy("bbb") });
  assert.equal(rewritten["plugin copy"].ok, false);
  assert.match(rewritten["plugin copy"].detail, /\/p\/cache\/m\/conv\/0\.1\.0 under A11-170 in place/);
  assert.equal(rewritten["plugin copy"].fix, "bump the plugin's version so a refresh lands in a new folder");
  const newFolder = await checksOf({ runs: () => started, pluginCopies: () => copy("bbb", "/p/cache/m/conv/0.2.0") });
  assert.equal(newFolder["plugin copy"].ok, true, "the run keeps reading the folder it started with");
  const same = await checksOf({ runs: () => started, pluginCopies: () => copy("aaa") });
  assert.equal(same["plugin copy"].ok, true);
});

test("A11-169: doctor says a breaking update that is draining, and fails a drain record it cannot read, since the instance starts no run while it stands", async () => {
  const record = { target: "v0.280.0", since: "2026-10-18T08:00:00.000Z", deadline: "2026-10-18T10:00:00.000Z", stopped: [] as string[] };
  const updateDrainChecks = await checksOf({ drain: () => ({ kind: "draining", record }) });
  const draining = updateDrainChecks["update drain"];
  assert.equal(draining.ok, true);
  assert.equal(draining.detail, "draining to v0.280.0 since 2026-10-18T08:00:00.000Z: no new run starts, the live runs finish, and any still live at 2026-10-18T10:00:00.000Z are stopped and re-queued");
  const forcedDrainChecks = await checksOf({ drain: () => ({ kind: "draining", record: { ...record, forcedAt: "2026-10-18T10:00:00.000Z", stopped: ["A11-170"] } }) });
  const forced = forcedDrainChecks["update drain"];
  assert.match(forced.detail, /the live runs were stopped and re-queued at 2026-10-18T10:00:00\.000Z, and the update applies next$/);
  const unreadableDrainChecks = await checksOf({ drain: () => ({ kind: "unreadable", why: "/h/update-drain.json cannot be read: Unexpected token" }) });
  const unreadable = unreadableDrainChecks["update drain"];
  assert.equal(unreadable.ok, false);
  const noDrainChecks = await checksOf();
  assert.equal(noDrainChecks["update drain"], undefined);
});
