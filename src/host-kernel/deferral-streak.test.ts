// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: declaredGhAccount -- every host read and act is a stand-in and no case posts a read-back; nothing here asks which gh account acts
import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, test } from "node:test";
import { rebootAndReport } from "../host-kernel-program.ts";
import { lastLineOf } from "../ticket-mode/units-down/items.ts";
import { followStreak, rebootExitCode } from "./deferral-streak.ts";
import { HOUR, NOW, host, scratchDirectory } from "./fake-host.test.support.ts";
import type { StreakSeams } from "./deferral-streak.types.ts";


const root = scratchDirectory();
const fileCounter = { files: 0 };

function assertStartsAgain(text: string): void {
  const { deferAt, path } = streakRig();
  writeFileSync(path, text);
  assert.match(String(deferAt(0).fault), /could not be read .*, so the count starts again/, text);
  assert.equal(deferAt(48).overdueSince, NOW, text);
}

/** A streak file at `path`, by default one of its own in the scratch directory, with a clock the test moves and a boot it can change. */
function streakRig(path: string = join(root, `deferrals-${++fileCounter.files}.json`)) {
  const at = { hours: 0, boot: "boot-1" };
  const seams: StreakSeams = { path, now: () => NOW + at.hours * HOUR, bootId: () => at.boot };
  return { at, path, seams, deferAt: (hours: number) => { at.hours = hours; return followStreak("deferred", seams); } };
}

/** A path nothing can be written at: its folder is a file. */
function unwritablePath(): string {
  const file = join(root, "a-file");
  writeFileSync(file, "");
  return join(file, "kernel-reboot-deferrals.json");
}

const busy = () => host({ agents: [{ label: "worker-9", status: "working" }] }).deps as any;

describe("HEY-378: a deferral that lasts", () => {
  test("the third night is overdue, the first two are not", () => {
    const { deferAt } = streakRig();
    assert.deepEqual([0, 24, 48, 72].map((hours) => deferAt(hours).overdueSince), [undefined, undefined, NOW, NOW]);
  });

  test("tries by hand do not add up", () => {
    const { deferAt } = streakRig();
    assert.deepEqual([0, 2, 4, 6].map(deferAt), [{}, {}, {}, {}]);
  });

  test("36 hours is the line", () => {
    const { deferAt } = streakRig();
    deferAt(0);
    assert.deepEqual([deferAt(35.9).overdueSince, deferAt(36).overdueSince], [undefined, NOW]);
  });

  test("`not-needed` ends the run, so the next deferral starts from its own time", () => {
    const { deferAt, seams, path } = streakRig();
    deferAt(0);
    followStreak("not-needed", seams);
    assert.equal(existsSync(path), false);
    assert.deepEqual([deferAt(48).overdueSince, deferAt(96).overdueSince], [undefined, NOW + 48 * HOUR]);
  });

  test("another boot's run does not stand", () => {
    const { deferAt, at } = streakRig();
    deferAt(0);
    at.boot = "boot-2";
    assert.deepEqual([deferAt(48).overdueSince, deferAt(96).overdueSince], [undefined, NOW + 48 * HOUR]);
  });

  test("a failed reboot leaves the old start standing", () => {
    const { deferAt, seams } = streakRig();
    deferAt(0);
    for (const outcome of ["reboot-failed", "not-read", "starts-not-held", "timer-not-stopped", "refused-loop"] as const) followStreak(outcome, seams);
    assert.equal(deferAt(48).overdueSince, NOW);
  });

  test("a start the clock has since been set back behind is replaced, so it still comes due", () => {
    const { deferAt } = streakRig();
    deferAt(500);
    deferAt(0);
    assert.equal(deferAt(48).overdueSince, NOW);
  });

  test("a corrupt file starts a new run and says so", () => {
    for (const text of ["not json", "null", "{\"since\":\"yesterday\"}"]) assertStartsAgain(text);
  });

  test("the exit status is 1 for an overdue or uncounted deferral and for every failure", () => {
    assert.deepEqual((["not-needed", "rebooted", "deferred"] as const).map((outcome) => rebootExitCode(outcome, {})), [0, 0, 0]);
    assert.equal(rebootExitCode("deferred", { overdueSince: NOW }), 1);
    assert.equal(rebootExitCode("deferred", { unrecorded: true }), 1);
    assert.equal(rebootExitCode("not-needed", { fault: "x" }), 0);
    for (const outcome of ["reboot-failed", "not-read", "starts-not-held", "timer-not-stopped", "refused-loop"] as const) assert.equal(rebootExitCode(outcome, {}), 1, outcome);
  });
});

describe("HEY-378: what `--reboot` says and exits with", () => {
  test("the first night exits 0, and the third exits 1 with a line the board's item can quote", async () => {
    const { at, seams, path } = streakRig();
    const first = await rebootAndReport(busy(), seams);
    assert.deepEqual([first.exitCode, first.line], [0, "kernel: reboot DEFERRED, the timer is started again. Held by: seat worker-9 is mid-turn."]);
    assert.deepEqual(JSON.parse(readFileSync(path, "utf8")), { since: NOW, bootId: "boot-1" });
    at.hours = 48;
    const third = await rebootAndReport(busy(), seams);
    assert.deepEqual([third.exitCode, third.line], [1, "kernel: reboot to 7.0.0-38-generic DEFERRED since 2026-10-08, held by: seat worker-9 is mid-turn, the timer is started again."]);
    assert.deepEqual(lastLineOf(third.line), { text: third.line });
  });

  test("a deferral that cannot be recorded exits 1 and says why before anything else", async () => {
    const { line, exitCode } = await rebootAndReport(busy(), streakRig(unwritablePath()).seams);
    assert.equal(exitCode, 1);
    assert.match(line, /^kernel: reboot DEFERRED and NOT RECORDED: the deferral could not be recorded \(.*Held by: seat worker-9 is mid-turn/);
  });

  test("a run that cannot be cleared is said, and the exit stays 0", async () => {
    const { line, exitCode } = await rebootAndReport(host({ running: "7.0.0-38-generic" }).deps as any, streakRig(root).seams);
    assert.equal(exitCode, 0);
    assert.match(line, /no reboot\. !! the old deferrals could not be cleared/);
  });

  test("a throw is one line and exits 1, after its stack is told", async () => {
    const dependencies = busy();
    dependencies.sleep = async () => { throw new Error("Command failed:\nsystemctl\n"); };
    const traced: string[] = [];
    const said = await rebootAndReport(dependencies, streakRig().seams, (text) => { traced.push(text); });
    assert.deepEqual(said, { line: "kernel: reboot FAILED: Command failed: systemctl", exitCode: 1 });
    assert.match(traced.join(""), /Command failed:[^]*\n\s+at /);
  });
});
