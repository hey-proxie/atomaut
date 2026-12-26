// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: declaredGhAccount -- every host read and act is a stand-in and no case posts a read-back; nothing here asks which gh account acts
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, test } from "node:test";

import { DRAIN_BOUND_MS, DRAIN_POLL_MS, REBOOT_ARGV, drainedReboot, rebootReport, rebootUnits, runPrivileged, type RebootHost } from "../host-kernel-program.ts";
import { readUnitsDeclaration } from "../host/host-config.ts";
import { shippedUnits } from "../host-units/shipped-unit-texts-and-declarations.ts";
import { emptyQueue } from "../ticket-mode/queue-store/queue.ts";
import { HOUR, NOW, ORG, REBOOT_SERVICE, TICK_TIMER, TICKETS, host, hostKernelSource, idleReads, liveQueue, sudoCalls, timerCalls } from "./fake-host.test.support.ts";

/**
 * The outcome of one drained reboot try, as the try reports it.
 * @param dependencies the host the try runs on
 */
const outcomeOf = async (dependencies: Parameters<typeof drainedReboot>[0]) => {
  const reading = await drainedReboot(dependencies);
  return reading.outcome;
};

/**
 * The jobs a drained reboot try holds the reboot for, as the try reports them.
 * @param dependencies the host the try runs on
 */
const heldOf = async (dependencies: Parameters<typeof drainedReboot>[0]) => {
  const reading = await drainedReboot(dependencies);
  return reading.held;
};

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
    assert.equal((await outcomeOf((rig.deps as any))), "rebooted");
    const other = host({ jobs: `${own}a11ign-tmp-prune.service loaded activating start start x\n` });
    assert.deepEqual((await heldOf((other.deps as any))), ["host job a11ign-tmp-prune.service is running"]);
  });

  test("HEY-320: the compile cache janitor's run, which is safe to stop, holds no reboot", async () => {
    const rig = host({ jobs: "a11ign-compile-cache-prune.service loaded activating start start a11ign: keep Node's compile cache within its limit\n" });
    assert.equal((await outcomeOf((rig.deps as any))), "rebooted");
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
    assert.equal((await outcomeOf((host({ agents: working, ignoreSeats: ["worker-4046"] }).deps as any))), "rebooted");
    assert.equal((await outcomeOf((host({ agents: working }).deps as any))), "deferred");
  });

  test("no note, no reboot, no timer touched; an unreadable kernel is `not-read` and reboots nothing", async () => {
    const rig = host({ running: "7.0.0-38-generic" });
    assert.equal((await outcomeOf((rig.deps as any))), "not-needed");
    assert.equal(rig.calls.length, 0);
    const blind = host({ boot: [] });
    assert.equal((await outcomeOf((blind.deps as any))), "not-read");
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

const unitCalls = (calls: string[][]) => calls.filter((argv) => argv.some((word) => word.includes("work-tick")));
const listed = (calls: string[][]) => calls.find((argv) => argv[2] === "list-units")!.slice(3, 5);

describe("HEY-344: the units carry the host's own prefix", () => {
  for (const prefix of ["atomaut-", "a11ign-"]) {
    test(`under ${prefix} the timer stopped and started, the job listing and the excused services are that prefix's`, async () => {
      const facts: RebootHost = { prefix, mode: "org", servesTickets: false };
      const own = `${prefix}kernel-reboot.service loaded activating start start x\n${prefix}compile-cache-prune.service loaded activating start start x\n`;
      const rig = host({ facts, jobs: own, failReboot: true });
      assert.equal((await outcomeOf(rig.deps as any)), "reboot-failed", "its own reboot service and the janitor held nothing");
      assert.deepEqual(rig.calls.filter((argv) => argv[2] === "stop" || argv[2] === "start").map((argv) => argv.slice(2)), [["stop", `${prefix}work-tick.timer`], ["start", `${prefix}work-tick.timer`]]);
      assert.deepEqual(listed(rig.calls), [`${prefix}*.service`, "atomaut-auto-update.service"], "the tool's updater holds whatever the prefix");
      const other = host({ facts, jobs: `${own}${prefix}tmp-prune.service loaded activating start start x\n` });
      assert.deepEqual((await heldOf(other.deps as any)), [`host job ${prefix}tmp-prune.service is running`]);
    });
  }

  test("a unit systemd is about to restart does not hold; one that is starting does", async () => {
    const failing = host({ jobs: "a11ign-x.service loaded activating auto-restart x\n" });
    assert.equal((await outcomeOf(failing.deps as any)), "rebooted");
    const starting = host({ jobs: "a11ign-x.service loaded activating start x\n" });
    assert.deepEqual((await heldOf(starting.deps as any)), ["host job a11ign-x.service is running"]);
  });

  test("facts that cannot be read are `not-read`: nothing is stopped, held or rebooted", async () => {
    const rig = host({ facts: () => { throw new Error("units.prefix is missing"); } });
    const result = await drainedReboot(rig.deps as any);
    assert.equal(result.outcome, "not-read");
    assert.match(rebootReport(result), /unit prefix and mode: units\.prefix is missing/);
    assert.deepEqual([rig.calls, rig.holds], [[], []]);
  });

  test("the names the drain uses are names of shipped units, whatever this checkout's prefix is", () => {
    const { tickTimer, tickService, rebootService, interruptibleService } = rebootUnits(readUnitsDeclaration().prefix);
    const shipped = shippedUnits();
    assert.deepEqual([tickTimer, tickService, rebootService, interruptibleService].filter((unit) => !shipped.includes(unit)), []);
  });

  test("the code of the reboot spells no `a11ign-` unit name, comments excluded", () => {
    const sources = ["../host-kernel-program.ts", "./reboot-record.ts", "./deferral-streak.ts", "../install/update/reboot-drain.ts", "../install/update/reboot-read-back.ts"].map((file) => readFileSync(new URL(file, import.meta.url), "utf8"));
    const code = sources.join("\n").split("\n").filter((line) => !/^\s*(\/\/|\*|\/\*)/.test(line));
    assert.ok(code.some((line) => line.includes("work-tick.timer")), "the control: the code is read");
    assert.deepEqual(code.filter((line) => /["'`]a11ign-/.test(line)), []);
  });
});

describe("HEY-344: a host that serves tickets", () => {
  test("in tickets mode an idle board reboots once, after two clear readings, and no call names the tick", async () => {
    const rig = host({ facts: TICKETS, agents: null });
    const result = await drainedReboot(rig.deps as any);
    assert.equal(result.outcome, "rebooted", "the org session, which this host does not have, was not asked");
    assert.equal(sudoCalls(rig.calls).length, 1);
    assert.deepEqual(unitCalls(rig.calls), []);
    assert.equal(rig.clock.t - NOW, DRAIN_POLL_MS);
    assert.deepEqual(rig.holds, [`held 0..${DRAIN_BOUND_MS + 5 * 60_000}`], "the hold stands until the boot ends it");
    assert.match(rebootReport(result), /the board starts nothing until the boot/);
    assert.doesNotMatch(rebootReport(result), /tick/);
  });

  test("a live run defers, is named by its key, and the board's starts are released", async () => {
    const rig = host({ facts: TICKETS, tickets: idleReads({ queue: () => liveQueue("HEY-9") }) });
    const result = await drainedReboot(rig.deps as any);
    assert.equal(result.outcome, "deferred");
    assert.deepEqual(result.held, ["live run HEY-9 (running)"]);
    assert.equal(sudoCalls(rig.calls).length, 0);
    assert.equal(rig.holds.at(-1), "released");
    assert.match(rebootReport(result), /reboot DEFERRED, the board's starts are released\. Held by: live run HEY-9/);
    assert.deepEqual(unitCalls(rig.calls), []);
  });

  for (const [what, over, held] of [
    ["a working agent in the tickets session", { agents: () => [{ label: "review-1", status: "working" }] }, "ticket agent review-1 is mid-turn"],
    ["an unreadable queue", { queue: () => null }, "NOT READ: the board's queue"],
    ["an unreadable listing", { agents: () => null }, "NOT READ: herdr's listing of the tickets session"],
  ] as const) {
    test(`${what} defers`, async () => {
      const rig = host({ facts: TICKETS, tickets: idleReads(over) });
      const result = await drainedReboot(rig.deps as any);
      assert.deepEqual([result.outcome, result.held], ["deferred", [held]]);
    });
  }

  test("a run that appears between the first and the second clear reading prevents the reboot", async () => {
    let reads = 0;
    const rig = host({ facts: TICKETS, tickets: idleReads({ queue: () => (++reads === 1 ? emptyQueue(3) : liveQueue("HEY-9")) }) });
    assert.equal((await outcomeOf(rig.deps as any)), "deferred");
    assert.equal(sudoCalls(rig.calls).length, 0);
  });

  test("one clear reading when the bound ends is not enough", async () => {
    const rig = host({ facts: TICKETS });
    const busy = rig.deps.ticketHolds;
    rig.deps.ticketHolds = (ignored) => (rig.clock.t - NOW < DRAIN_BOUND_MS ? ["live run HEY-9 (running)"] : busy(ignored));
    const result = await drainedReboot(rig.deps as any);
    assert.deepEqual([result.outcome, result.held], ["deferred", ["idle for one reading only when the drain bound ended"]]);
  });

  test("an org host that serves tickets is held by a seat and by a run, and both are put back", async () => {
    const facts: RebootHost = { ...ORG, servesTickets: true };
    const rig = host({ facts, agents: [{ label: "worker-9", status: "working" }], tickets: idleReads({ queue: () => liveQueue("HEY-9") }) });
    const result = await drainedReboot(rig.deps as any);
    assert.deepEqual(result.held, ["seat worker-9 is mid-turn", "live run HEY-9 (running)"]);
    assert.equal(timerCalls(rig.calls, "start").length, 1);
    assert.equal(rig.holds.at(-1), "released");
    assert.match(rebootReport(result), /DEFERRED, the timer is started again, the board's starts are released\./);
  });

  test("a hold that cannot be written gives `starts-not-held`, with no reboot and the timer started again", async () => {
    const rig = host({ facts: { ...ORG, servesTickets: true }, failHold: true });
    const result = await drainedReboot(rig.deps as any);
    assert.equal(result.outcome, "starts-not-held");
    assert.equal(sudoCalls(rig.calls).length, 0);
    assert.equal(timerCalls(rig.calls, "start").length, 1);
    assert.match(rebootReport(result), /starts could not be held \(EROFS\)/);
  });

  test("a failed reboot command releases the board's starts, and so does a drain that throws", async () => {
    const failed = host({ facts: TICKETS, failReboot: true });
    assert.equal((await outcomeOf(failed.deps as any)), "reboot-failed");
    assert.equal(failed.holds.at(-1), "released");
    const thrown = host({ facts: TICKETS });
    thrown.deps.sleep = async () => { throw new Error("interrupted"); };
    await assert.rejects(drainedReboot(thrown.deps as any), /interrupted/);
    assert.equal(thrown.holds.at(-1), "released");
  });

  test("a drain that throws says what it could not put back", async () => {
    const rig = host({ facts: TICKETS });
    rig.deps.sleep = async () => { throw new Error("interrupted"); };
    rig.deps.hold.clear = () => { throw new Error("EACCES"); };
    await assert.rejects(drainedReboot(rig.deps as any), /interrupted.*THE BOARD'S STARTS ARE STILL HELD/);
  });

  test("a hold that cannot be removed is said, and not claimed as released", async () => {
    const rig = host({ facts: TICKETS, failReboot: true });
    rig.deps.hold.clear = () => { throw new Error("EACCES"); };
    const report = rebootReport(await drainedReboot(rig.deps as any));
    assert.match(report, /THE BOARD'S STARTS ARE STILL HELD/);
    assert.doesNotMatch(report, /are released/);
  });
});

describe("HEY-378: the words", () => {
  test("an overdue report is one line, and its first 200 characters hold the release, the date and the first holder", async () => {
    const busy = Array.from({ length: 20 }, (_, i) => ({ label: `worker-${i}`, status: "working" }));
    const result = await drainedReboot(host({ agents: busy }).deps as any);
    const report = rebootReport(result, { overdueSince: NOW });
    assert.doesNotMatch(report, /\n/);
    assert.match(report.slice(0, 200), /^kernel: reboot to 7\.0\.0-38-generic DEFERRED since 2026-10-08, held by: seat worker-0 is mid-turn/);
  });

  test("a `starts-not-held` report whose error has line breaks is one line", () => {
    const report = rebootReport({ outcome: "starts-not-held", error: "Command failed:\n  EROFS\n)" });
    assert.match(report, /starts could not be held \(Command failed: EROFS \)\), so nothing was drained\./);
    assert.doesNotMatch(report, /\n/);
  });
});

async function recordedFlowCalls(over: Parameters<typeof host>[0]) {
  const rig = host(over);
  await drainedReboot((rig.deps as any));
  return rig.calls;
}

describe("the ONE privileged command", () => {
  test("every process the whole flow spawns is recorded, and the privileged one is `sudo systemctl reboot` and nothing else", async () => {
    const all = [];
    for (const over of [{}, { jobs: "a11ign-x.service loaded activating start" }, { agents: [{ label: "a", status: "working" }] }, { failReboot: true }]) {
      all.push(...(await recordedFlowCalls(over)));
    }
    assert.ok(sudoCalls(all).length >= 2, "the control: the recorded flows DID reach the privileged command");
    for (const argv of sudoCalls(all)) assert.deepEqual(argv, ["sudo", "systemctl", "reboot"]);
    for (const argv of all) {
      if (argv[0] !== "sudo") assert.equal(argv[0], "systemctl", `an unprivileged spawn is a systemctl: ${argv.join(" ")}`);
      if (argv[0] === "systemctl") assert.equal(argv[1], "--user", `and a USER-manager one: ${argv.join(" ")}`);
    }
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
