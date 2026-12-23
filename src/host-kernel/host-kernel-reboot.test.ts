/**
 * The drained reboot, the one privileged command, the loop guard and the record store of host-kernel.ts (#4053): what each one runs and what it refuses.
 */
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, test } from "node:test";
import { DRAIN_BOUND_MS, DRAIN_POLL_MS, REBOOT_ARGV, REBOOT_SERVICE, TICK_TIMER, drainedReboot, kernelFindings, rebootReport, recordStore, runPrivileged, stillOlderFinding } from "../host-kernel.ts";
import { BOOT, HOUR, NOW, cleanHost, hostKernelSource, scratch } from "./host-kernel-fixture.ts";

async function recordedCalls(over: Parameters<typeof host>[0]): Promise<string[][]> {
  const rig = host(over);
  await drainedReboot((rig.deps as any));
  return rig.calls;
}

/**
 * A host to reboot: `run` RECORDS every argv (and answers the host-job listing from `jobs`), `agents` is the seat listing, the clock moves only when `sleep` is called.
 * @param [over] the host's settings, each one optional
 * @param over.running the kernel release the host runs
 * @param over.boot the file names in /boot
 * @param over.agents the seat listing, or a function that returns it
 * @param over.jobs the host-job listing `systemctl list-units` answers
 * @param over.record the stored record of the last reboot
 * @param over.failReboot whether the privileged reboot is refused
 * @param over.failStop whether stopping the timer is refused
 * @param over.unreadableRecord whether the stored record cannot be read
 * @param over.ignoreSeats the seats the drain does not wait for
 */
function host(over: {
    running?: string; boot?: string[]; agents?: ReturnType<typeof import("../herdr-agents.ts").readAgents> | (() => ReturnType<typeof import("../herdr-agents.ts").readAgents>);
    jobs?: string; record?: any; failReboot?: boolean; failStop?: boolean; unreadableRecord?: boolean; ignoreSeats?: string[];
} = {}) {
  const calls = ([] as string[][]);
  const clock = { t: NOW };
  const idle = [{ label: "ceo", status: "idle" }, { label: "worker-1", status: "done" }, { label: "pm", status: "blocked" }];
  const stored = { record: over.record ?? null, writes: ([] as any[]) };
  const agents = "agents" in over ? over.agents : idle;
  return {
    calls, clock, stored,
    deps: {
      run: (argv: string[]) => {
        calls.push(argv);
        if (argv.join(" ") === `systemctl --user stop ${TICK_TIMER}` && over.failStop) throw new Error("stop refused");
        if (argv[0] === "sudo" && over.failReboot) throw new Error("a password is required");
        return argv[2] === "list-units" ? (over.jobs ?? "") : "";
      },
      uname: () => over.running ?? "7.0.0-34-generic",
      bootEntries: () => over.boot ?? BOOT,
      agents: typeof agents === "function" ? agents : () => agents,
      store: { read: () => { if (over.unreadableRecord) throw new Error("kernel-reboot.json is not JSON"); return stored.record; },
        write: (r: any) => { stored.writes.push(r); stored.record = r; } },
      now: () => clock.t,
      sleep: async (ms: number) => { clock.t += ms; },
      ...over.ignoreSeats === undefined ? {} : { ignoreSeats: over.ignoreSeats },
    },
  };
}
const sudoCalls = (calls: string[][]) => calls.filter((argv) => argv[0] === "sudo");
const timerCalls = (calls: string[][], verb: any) => calls.filter((argv) => argv[2] === verb && argv[3] === TICK_TIMER);
describe("the drained reboot: defer when busy, reboot once when idle", () => {
  test("an idle host with the note true stops the timer, calls the reboot EXACTLY ONCE, and does not start the timer again", async () => {
    const rig = host();
    const result = await drainedReboot((rig.deps as any));
    assert.equal(result.outcome, "rebooted");
    assert.deepEqual(sudoCalls(rig.calls), [[...REBOOT_ARGV]]);
    assert.equal(timerCalls(rig.calls, "stop").length, 1);
    assert.equal(timerCalls(rig.calls, "start").length, 0, "boot starts the timer; a tick during shutdown is what the stop was for");
    const order = rig.calls.map((argv) => argv.join(" "));
    assert.ok(order.indexOf(`systemctl --user stop ${TICK_TIMER}`) < order.indexOf(REBOOT_ARGV.join(" ")), "stopped BEFORE it reboots");
    assert.equal(rig.stored.writes.length, 1, "the record is written before the reboot, because the process does not outlive it");
    assert.deepEqual(rig.stored.record, { at: NOW, from: "7.0.0-34-generic", to: "7.0.0-38-generic" });
  });

  test("a seat mid-turn defers: the timer is started again, the deferral is said, and no reboot is called", async () => {
    const rig = host({ agents: [{ label: "ceo", status: "idle" }, { label: "worker-9", status: "working" }] });
    const result = await drainedReboot((rig.deps as any));
    assert.equal(result.outcome, "deferred");
    assert.deepEqual(result.held, ["seat worker-9 is mid-turn"]);
    assert.equal(sudoCalls(rig.calls).length, 0);
    assert.equal(timerCalls(rig.calls, "stop").length, 1);
    assert.equal(timerCalls(rig.calls, "start").length, 1);
    assert.ok(rig.clock.t - NOW >= DRAIN_BOUND_MS, "it waited the whole bound before deferring");
    assert.match(rebootReport(result), /reboot DEFERRED, the timer is started again\. Held by: seat worker-9 is mid-turn/);
    assert.equal(rig.stored.writes.length, 0);
  });

  test("a running host job defers the same way", async () => {
    const rig = host({ jobs: "a11ign-tmp-prune.service loaded activating start start a11ign: remove old test fixtures\n" });
    const { outcome, held } = await drainedReboot((rig.deps as any));
    assert.equal(outcome, "deferred");
    assert.deepEqual(held, ["host job a11ign-tmp-prune.service is running"]);
    assert.equal(sudoCalls(rig.calls).length, 0);
    assert.equal(timerCalls(rig.calls, "start").length, 1);
  });

  test("the scheduled reboot's OWN service, which shows as `activating` while it runs, does not hold its own reboot (#4053); another job still does", async () => {
    const own = `${REBOOT_SERVICE} loaded activating start start a11ign: reboot onto a newer installed kernel\n`;
    const rig = host({ jobs: own });
    assert.equal((await drainedReboot((rig.deps as any))).outcome, "rebooted");
    const other = host({ jobs: `${own}a11ign-tmp-prune.service loaded activating start start x\n` });
    assert.deepEqual((await drainedReboot((other.deps as any))).held, ["host job a11ign-tmp-prune.service is running"]);
  });

  test("HEY-320: the compile cache janitor's run, which is safe to stop, holds no reboot", async () => {
    const rig = host({ jobs: "a11ign-compile-cache-prune.service loaded activating start start a11ign: keep Node's compile cache within its limit\n" });
    assert.equal((await drainedReboot((rig.deps as any))).outcome, "rebooted");
  });

  test("a herdr that cannot be asked HOLDS the reboot: unknown is not idle", async () => {
    const rig = host({ agents: null });
    const result = await drainedReboot((rig.deps as any));
    assert.equal(result.outcome, "deferred");
    assert.match(String(result.held?.[0]), /^NOT READ: herdr/);
    assert.equal(sudoCalls(rig.calls).length, 0);
  });

});

describe("the drained reboot: defer when busy, reboot once when idle", () => {
  test("a busy seat that goes idle inside the bound lets the reboot through (the wait waits)", async () => {
    let polls = 0;
    const rig = host({ agents: () => [{ label: "worker-9", status: ++polls < 3 ? "working" : "idle" }] });
    const result = await drainedReboot((rig.deps as any));
    assert.equal(result.outcome, "rebooted");
    assert.equal(rig.clock.t - NOW, 2 * DRAIN_POLL_MS);
    assert.equal(sudoCalls(rig.calls).length, 1);
  });

  test("the seat that runs the reboot is ignored when it names itself, and only then", async () => {
    const working = [{ label: "worker-4046", status: "working" }];
    assert.equal((await drainedReboot((host({ agents: working, ignoreSeats: ["worker-4046"] }).deps as any))).outcome, "rebooted");
    assert.equal((await drainedReboot((host({ agents: working }).deps as any))).outcome, "deferred");
  });

  test("no note, no reboot, no timer touched; an unreadable kernel is `not-read` and reboots nothing", async () => {
    const rig = host({ running: "7.0.0-38-generic" });
    assert.equal((await drainedReboot((rig.deps as any))).outcome, "not-needed");
    assert.equal(rig.calls.length, 0);
    const blind = host({ boot: [] });
    assert.equal((await drainedReboot((blind.deps as any))).outcome, "not-read");
    assert.equal(blind.calls.length, 0);
  });

  test("a timer that will not stop means nothing was drained: no reboot, and it says so", async () => {
    const rig = host({ failStop: true });
    const result = await drainedReboot((rig.deps as any));
    assert.equal(result.outcome, "timer-not-stopped");
    assert.equal(sudoCalls(rig.calls).length, 0);
  });

  test("a reboot command that fails puts the record back and starts the timer again", async () => {
    const before = { at: NOW - 3 * 24 * HOUR, from: "7.0.0-30-generic", to: "7.0.0-34-generic", readBackAt: NOW - 2 * 24 * HOUR };
    const rig = host({ failReboot: true, record: before });
    const result = await drainedReboot((rig.deps as any));
    assert.equal(result.outcome, "reboot-failed");
    assert.deepEqual(rig.stored.record, before);
    assert.equal(timerCalls(rig.calls, "start").length, 1);
  });
});
describe("the ONE privileged command", () => {
  test("every process the whole flow spawns is recorded, and the privileged one is `sudo systemctl reboot` and nothing else", async () => {
    const all = [];
    for (const over of [{}, { jobs: "a11ign-x.service loaded activating start" }, { agents: [{ label: "a", status: "working" }] }, { failReboot: true }]) all.push(...(await recordedCalls(over)));
    assert.ok(sudoCalls(all).length >= 2, "the control: the recorded flows DID reach the privileged command");
    for (const argv of sudoCalls(all)) assert.deepEqual(argv, ["sudo", "systemctl", "reboot"]);
    for (const argv of all.filter((a) => a[0] !== "sudo")) assert.equal(argv[0], "systemctl", `an unprivileged spawn is a systemctl: ${argv.join(" ")}`);
    for (const argv of all.filter((a) => a[0] === "systemctl")) assert.equal(argv[1], "--user", `and a USER-manager one: ${argv.join(" ")}`);
  });

  test("runPrivileged refuses any other argv, however close; the granted one passes (the positive control)", () => {
    const ran = ([] as string[][]);
    const run = (argv: string[]) => { ran.push(argv); return ""; };
    for (const argv of [["sudo", "systemctl", "poweroff"], ["sudo", "systemctl", "reboot", "--force"], ["sudo", "rm", "-rf", "/"], ["sudo", "-n", "systemctl", "reboot"], ["systemctl", "reboot"], []]) {
      assert.throws(() => runPrivileged(argv, run), /refusing to run/, argv.join(" "));
    }
    assert.equal(ran.length, 0);
    runPrivileged([...REBOOT_ARGV], run);
    assert.deepEqual(ran, [["sudo", "systemctl", "reboot"]]);
  });

  test("every other use of the word in the code is inside a command the chairman is TOLD to run (a *_APPLY text), which nothing passes to `run`", () => {
    const source = hostKernelSource();
    const code = source.split("\n").filter((line) => !/^\s*(\/\/|\*|\/\*)/.test(line));
    const told = code.filter((line) => /\bsudo\b/.test(line));
    assert.ok(told.length >= 3, "the control: the texts are found");
    for (const line of told) assert.match(line, /^(export )?const (HANG_APPLY|KDUMP_APPLY|PSTORE_APPLY|REBOOT_ARGV)\b|runs `sudo systemctl reboot` \(the one granted command\)/, line);
    assert.doesNotMatch(code.join("\n"), /\b(?:run|deps\.run|runPrivileged)\([^)]*(?:HANG_APPLY|KDUMP_APPLY|PSTORE_APPLY)/);
  });

  test("the SOURCE names `sudo` once: a second privileged command would be a second literal, and a new sudoers line", () => {
    const source = hostKernelSource();
    const code = source.split("\n").filter((line) => !/^\s*(\/\/|\*|\/\*)/.test(line)).join("\n");
    assert.equal((code.match(/["']sudo["']/g) ?? []).length, 1);
  });
});
describe("it cannot loop: a second reboot inside 24 hours is refused and the finding is raised", () => {
  const last = (hoursAgo: number, to: string = "7.0.0-38-generic") => ({ at: NOW - hoursAgo * HOUR, from: "7.0.0-34-generic", to });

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
    assert.equal((await drainedReboot((rig.deps as any))).outcome, "rebooted");
    assert.equal(sudoCalls(rig.calls).length, 1);
  });

  test("a still newer kernel that arrived since is named as such, not blamed on the boot loader", () => {
    const finding = stillOlderFinding(last(2, "7.0.0-38-generic"), { state: "newer", running: "7.0.0-38-generic", installed: "7.0.0-40-generic" }, NOW);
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
    const store = (record: any) => () => ({ read: () => record, write: () => {} });
    const base = { uname: () => "7.0.0-34-generic", bootEntries: () => BOOT, reads: cleanHost(), now: () => NOW, bootedAt: () => NOW - 100 * HOUR };
    assert.equal(kernelFindings({ ...base, store: store(last(2)) })[0].problem, "REBOOTED INSIDE 24 H, NEWER KERNEL STILL NOT RUNNING");
    assert.deepEqual(kernelFindings({ ...base, store: store(null) }), []);
    assert.deepEqual(kernelFindings({ ...base, uname: () => "7.0.0-38-generic", store: store(null) }), []);
  });
});
describe("the record store", () => {
  test("round-trips, answers null for an absent record, and THROWS for a corrupt one", () => {
    const path = join(scratch, "state", "kernel-reboot.json");
    const store = recordStore(path);
    assert.equal(store.read(), null);
    store.write({ at: NOW, from: "a", to: "b" });
    assert.deepEqual(store.read(), { at: NOW, from: "a", to: "b" });
    writeFileSync(path, "{not json");
    assert.throws(() => store.read(), /is not JSON/);
    store.write(null);
    assert.equal(store.read(), null);
  });
});
