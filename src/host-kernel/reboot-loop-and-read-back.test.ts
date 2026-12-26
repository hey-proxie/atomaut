import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { drainedReboot, kernelFindings, readBack, isReadBackOwed, rebootReport, stillOlderFinding } from "../host-kernel-program.ts";
import { BOOT, HOUR, NOW, ORG, TICKETS, cleanHost, host, sudoCalls } from "./fake-host.test.support.ts";

/** A reboot record that is `hoursAgo` old, from the previous kernel to the newer one unless `to` says otherwise. */
const last = (hoursAgo: number) => ({ at: NOW - hoursAgo * HOUR, from: "7.0.0-34-generic", to: "7.0.0-38-generic" });

/** A record store that answers `record` and takes no writes. */
const store = (record: any) => () => ({ read: () => record, write: () => {} });

/** A read that refuses with a permission error, as an unreadable file does. */
const refused = () => { throw new Error("EACCES: /proc/uptime"); };

/** The reboot-loop test host's read dependencies, with `over` replacing any of them. */
const dependencies = (over: Partial<Parameters<typeof readBack>[0]> = {}) => ({
  host: () => ORG, run: (argv: string[]) => (argv.includes("show") ? "747554924\n" : "active\n"),
  uname: () => "7.0.0-38-generic\n", agents: () => [{ label: "ceo", status: "idle" }], seats: () => ["ceo"],
  proc: (name: string) => ({ softlockup_panic: "1", panic_on_rcu_stall: "1", panic_on_oops: "1", hung_task_panic: "0", panic: "10" })[name] + "\n",
  tracePages: async () => "https://host/ answered 200, 1102 characters", ...over,
});


describe("it cannot loop: a second reboot inside 24 hours is refused and the finding is raised", () => {

  test("a reboot 2 h ago, the note still true: REFUSED, with the finding, and nothing is stopped or run", async () => {
    const rig = host({ record: last(2) });
    const result = await drainedReboot((rig.deps as any));
    assert.equal(result.outcome, "refused-loop");
    assert.equal(result.finding?.problem, "REBOOTED INSIDE 24 H, NEWER KERNEL STILL NOT RUNNING");
    assert.match(String(result.finding?.detail), /the boot loader chose the old kernel again/);
    assert.equal(rig.calls.length, 0);
    assert.match(rebootReport(result), /reboot REFUSED/);
  });

  test("the twin: the same record 25 h old does not refuse, and the host reboots", async () => {
    const rig = host({ record: last(25) });
    const { outcome } = await drainedReboot((rig.deps as any));
    assert.equal(outcome, "rebooted");
    assert.equal(sudoCalls(rig.calls).length, 1);
  });

  test("a still newer kernel that arrived since is named as such, not blamed on the boot loader", () => {
    const finding = stillOlderFinding(last(2), { state: "newer", running: "7.0.0-38-generic", installed: "7.0.0-40-generic" }, NOW);
    assert.match(String(finding?.detail), /a newer kernel \(7\.0\.0-40-generic\) arrived since/);
  });

  test("with the note false the guard is silent whatever the record says; with no record, silent", () => {
    assert.equal(stillOlderFinding(last(2), { state: "current", running: "7.0.0-38-generic", installed: "7.0.0-38-generic" }, NOW), null);
    assert.equal(stillOlderFinding(null, { state: "newer", running: "a", installed: "b" }, NOW), null);
  });

  test("a record that cannot be read refuses the reboot (absence is not proof) and host:check raises it", async () => {
    const rig = host({ unreadableRecord: true });
    const result = await drainedReboot((rig.deps as any));
    assert.equal(result.outcome, "not-read");
    assert.equal(rig.calls.length, 0);
    const [finding] = kernelFindings({ uname: () => "7.0.0-34-generic", bootEntries: () => BOOT, reads: cleanHost(), store: () => ({ read: () => { throw new Error("not JSON"); }, write: () => {} }) });
    assert.equal(finding.problem, "NOT READ");
  });

  test("host:check raises the loop finding as a FINDING (a note would wake nobody), and none on the live-shaped host with no record", () => {
    const base = { uname: () => "7.0.0-34-generic", bootEntries: () => BOOT, reads: cleanHost(), now: () => NOW, bootedAt: () => NOW - 100 * HOUR };
    const [finding] = kernelFindings({ ...base, store: store(last(2)) });
    assert.equal(finding.problem, "REBOOTED INSIDE 24 H, NEWER KERNEL STILL NOT RUNNING");
    assert.deepEqual(kernelFindings({ ...base, store: store(null) }), []);
    assert.deepEqual(kernelFindings({ ...base, uname: () => "7.0.0-38-generic", store: store(null) }), []);
  });
});

describe("the read-back after boot", () => {
  const record = { at: NOW - HOUR, from: "7.0.0-34-generic", to: "7.0.0-38-generic", row: 4046 };

  test("it is owed when the host booted after the record and none was posted; not before, not twice, not with no record", () => {
    assert.equal(isReadBackOwed(record, NOW - 30 * 60_000), true);
    assert.equal(isReadBackOwed(record, NOW - 2 * HOUR), false, "this boot predates the record");
    assert.equal(isReadBackOwed({ ...record, readBackAt: NOW }, NOW - 30 * 60_000), false);
    assert.equal(isReadBackOwed(null, NOW), false);
  });

  test("host:check raises an owed read-back as a finding naming the command", () => {
    const [finding] = kernelFindings({ uname: () => "7.0.0-38-generic", bootEntries: () => BOOT, reads: cleanHost(), now: () => NOW, bootedAt: () => NOW - 30 * 60_000,
      store: () => ({ read: () => record, write: () => {} }) });
    assert.equal(finding.problem, "REBOOT NOT READ BACK");
    assert.match(finding.detail, /--read-back/);
  });

  test("a boot time that cannot be read is a NOT READ finding, not an exception that crashes host:check (#367 review)", () => {
    const base = { uname: () => "7.0.0-38-generic", bootEntries: () => BOOT, reads: cleanHost(), now: () => NOW, bootedAt: refused };
    const [finding, ...rest] = kernelFindings({ ...base, store: () => ({ read: () => record, write: () => {} }) });
    assert.equal(finding.problem, "NOT READ");
    assert.match(finding.detail, /boot time could not be read/);
    assert.deepEqual(rest, []);
    assert.deepEqual(kernelFindings({ ...base, store: () => ({ read: () => null, write: () => {} }) }), []);
    assert.deepEqual(kernelFindings({ ...base, store: () => ({ read: () => ({ ...record, readBackAt: NOW }), write: () => {} }) }), []);
    const looped = kernelFindings({ ...base, uname: () => "7.0.0-34-generic", store: () => ({ read: () => ({ ...record, at: NOW - 2 * HOUR }), write: () => {} }) });
    assert.deepEqual(looped.map((f) => f.problem), ["NOT READ", "REBOOTED INSIDE 24 H, NEWER KERNEL STILL NOT RUNNING"]);
  });


  test("it reads the kernel, the five sysctls, the tick, the seats and the trace pages", async () => {
    const lines = await readBack(dependencies());
    assert.deepEqual(lines, ["- uname -r: 7.0.0-38-generic", "- kernel.softlockup_panic: 1", "- kernel.panic_on_rcu_stall: 1", "- kernel.panic_on_oops: 1",
      "- kernel.hung_task_panic: 0", "- kernel.panic: 10", "- work tick: fired since boot; timer active", "- standing seats: every persistent seat is listed",
      "- trace pages: https://host/ answered 200, 1102 characters"]);
  });

  test("each refused read is NOT READ on its own line, and a tick that has not fired, a missing seat are said", async () => {
    const lines = await readBack(dependencies({
      run: (argv) => (argv.includes("show") ? "0\n" : "active\n"), seats: () => ["ceo", "liaison"],
      proc: (name) => { if (name === "panic") throw new Error("EACCES"); return "1"; },
      tracePages: async () => { throw new Error("tailscale serve publishes no web handler"); } }));
    assert.ok(lines.includes("- kernel.panic: NOT READ (EACCES)"));
    assert.ok(lines.includes("- work tick: has NOT fired since boot; timer active"));
    assert.ok(lines.includes("- standing seats: ABSENT: liaison"));
    assert.ok(lines.includes("- trace pages: NOT READ (tailscale serve publishes no web handler)"));
    assert.equal(lines.length, 9);
  });
  test("HEY-344: a tickets-mode host is read back with a `board` line and none of the org's three", async () => {
    const asked: string[][] = [];
    const lines = await readBack(dependencies({ host: () => TICKETS, run: (argv) => { asked.push(argv); return "active\n"; }, tracePages: async () => { throw new Error("not asked"); } }));
    assert.equal(lines.at(-1), "- board: active");
    assert.deepEqual(lines.filter((line) => /work tick|standing seats|trace pages/.test(line)), []);
    assert.deepEqual(asked, [["systemctl", "--user", "is-active", "atomaut-instance.service"]]);
  });

  test("HEY-344: a board that is not active is said by its state, not as NOT READ; facts that cannot be read are NOT READ", async () => {
    const down = await readBack(dependencies({ host: () => TICKETS, run: () => { throw Object.assign(new Error("exit 3"), { stdout: "failed\n" }); } }));
    assert.equal(down.at(-1), "- board: failed");
    const blind = await readBack(dependencies({ host: () => { throw new Error("no declaration"); } }));
    assert.equal(blind.at(-1), "- what the host runs: NOT READ (no declaration)");
  });

  test("HEY-344: an org host's read-back asks about its own prefix's tick", async () => {
    const asked: string[] = [];
    await readBack(dependencies({ host: () => ({ ...ORG, prefix: "atomaut-" }), run: (argv) => { asked.push(argv.join(" ")); return "1\n"; } }));
    assert.ok(asked.some((line) => line.includes("atomaut-work-tick.service")) && asked.some((line) => line.endsWith("is-active atomaut-work-tick.timer")), asked.join("; "));
  });
});
