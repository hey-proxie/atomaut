// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh
/**
 * Nothing here spawns `gh` or reaches the network: every reader is injected, and the real reads are of the tool's own `host/` directory, a fixture project and a two-commit repository built in a temp directory. A checkout that changes under the test, or whose history depth someone else chose, is never read.
 */

import { after, test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { PROJECT_ROOT, TOOL_ROOT } from "../host-units-project.ts";
import { hostWith, hasLine, shippedText, WITHOUT_MESSAGING } from "../host-units/host-units-fixture.ts";
import { shippedUnits, SHIPPED_DIR, shippedUnitText } from "../../host-units/shipped-unit-texts-and-declarations.ts";
import { ghSpawnReachedFrom, unitsSpendingGh } from "../../host-units/host-drift-findings-and-notes.ts";
import { hostUnitsInstall } from "../../host-units.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { compareCodeUnits } from "../../lib/code-unit-order.ts";
import { standInForFile } from "../../lib/stand-ins/stand-in-programs.test.support.ts";
import { hostProbes } from "../../lib/stand-ins/host-probes.test.support.ts";
after(standInForFile(hostProbes));

/**
 * The `ExecStart=` lines of a unit text. The prune unit runs one pass over each checkout, each named by the host declaration: `tool` is the working directory of the first, and the argument of the last names the project.
 *
 * @param text the text of the unit
 */
const execLines = (text: string) => text.split("\n").filter((line) => line.startsWith("ExecStart="));

/** The tool's checkout without its trailing slash, since the host declaration refuses one and `TOOL_ROOT` carries one. */
const TOOL_DIR = TOOL_ROOT.replace(/\/+$/, "");

/**
 * Checks the two passes of a prune unit text: the tool's is bounded and `-`-prefixed, and the project's is the last line and is not `-`-prefixed.
 *
 * @param text the text of the unit
 */
const assertPassesAreBounded = (text: string) => {
  const [first, last] = execLines(text);
  assert.ok(first && last, `POSITIVE CONTROL: two passes are found: ${execLines(text).join(" | ")}`);
  assert.match(first, /^ExecStart=-/, "the tool's pass is `-`-prefixed, so a failure there does not fail the start phase before the project's line runs");
  assert.doesNotMatch(last, /^ExecStart=-/, "the project's pass is not `-`-prefixed: it is the last line, so its failure is the unit's failure, as it was before");
  const bound = Number(/\/timeout --kill-after=\d+ (\d+) /.exec(first)?.[1]);
  const startTimeout = Number(/^TimeoutStartSec=(\d+)$/m.exec(text)?.[1]);
  assert.ok(bound > 0, "the tool's pass is bounded by timeout(1), so a hung `git` there ends the pass and not the unit");
  assert.ok(startTimeout > bound, `TimeoutStartSec (${startTimeout}) must outlive the tool's bound (${bound}), or systemd kills the unit before the project's line runs`);
};

/**
 * The account a unit text declares through its `GH_CONFIG_DIR`, or undefined when it declares none.
 *
 * @param text the text of the unit
 */
const accountOf = (text: string) => /^Environment=GH_CONFIG_DIR=(\S+)$/m.exec(text)?.[1];

test("#1067: installed with a `tool`, the prune makes one pass over the tool's checkout AND one over the project's, both named by the host declaration", () => {
  const installed = shippedUnitText("a11ign-worktree-prune.service", { host: hostWith({ tool: TOOL_DIR }) }) ?? "";
  assert.ok(hasLine(installed, `WorkingDirectory=${TOOL_DIR}`), "POSITIVE CONTROL: the tool form is what this test renders");
  assert.deepEqual(execLines(installed), [
    "ExecStart=-/usr/bin/timeout --kill-after=30 600 %h/.local/bin/node src/prune-worktrees.ts --apply",
    `ExecStart=%h/.local/bin/node src/prune-worktrees.ts --apply ${PROJECT_ROOT}`,
  ], "two passes, the tool's first, and the project's last and unwrapped");
});

test("#1067: one pass failing does not stop the other: the tool's is bounded and `-`-prefixed, the project's is the last line, and the start phase outlives the bound", () => {
  for (const text of [shippedText("a11ign-worktree-prune.service"), shippedUnitText("a11ign-worktree-prune.service", { host: hostWith({ tool: TOOL_DIR }) }) ?? ""]) assertPassesAreBounded(text);
});

test("#1067: `--force` is in neither pass, in either form", () => {
  for (const text of [shippedText("a11ign-worktree-prune.service"), shippedUnitText("a11ign-worktree-prune.service", { host: hostWith({ tool: TOOL_DIR }) }) ?? ""]) {
    assert.ok(execLines(text).length > 0, "POSITIVE CONTROL: the ExecStart lines are found, so the check below is over something");
    for (const line of execLines(text)) assert.doesNotMatch(line, /--force\b/, `the prune never passes --force: ${line}`);
  }
});

test("#2782: the prune's API spend is ONE claim read per removable tree, declared under the workers' account, and READ rather than assumed", () => {
  const entry = join(TOOL_ROOT, "src/prune-worktrees.ts");
  assert.equal(ghSpawnReachedFrom(join(TOOL_ROOT, "src/worktree/worktree-owner.ts")), null,
    "control: the import walk answers null for a closure that is clean, so the answer below is a reading");
  assert.match(String(ghSpawnReachedFrom(entry)), /(?:worktree-removal|ticket-port\/open-pull-heads)\.ts$/,
    "the spend is in the files the prune asks the code host in, so it is a single, nameable read rather than a scatter of `gh` calls");
  const spending = unitsSpendingGh().find((u) => u.unit === "a11ign-worktree-prune.service");
  assert.ok(spending, "the unit is charged for an identity, so it cannot quietly spend the person's pool");
  assert.equal(spending.declared, true, "and it declares which account");
  const service = shippedText("a11ign-worktree-prune.service");
  assert.ok(accountOf(service), "control: the line is found in the prune unit at all, so the comparison below is not undefined === undefined");
  assert.equal(accountOf(service), accountOf(shippedText("a11ign-work-tick.service")));
});

test("#2000: the prune timer is a CALENDAR timer, so `Persistent=` is not inert", () => {
  const timer = shippedText("a11ign-worktree-prune.timer");
  assert.match(timer, /^OnCalendar=\*-\*-\* \*:07:00$/m,
    "hourly: ~15 trees a day accumulate, one per claim, and a full pass measured 88s over 143 of them -- "
    + "and a tree cannot become removable for the 10 minutes ACTIVITY_WINDOW_MS makes it wait anyway, so "
    + "anything finer buys nothing. :07 rather than :00 for #965's reason -- the top of the hour is where "
    + "every other clock fires");
  assert.doesNotMatch(timer, /^OnBootSec=/m,
    "and NOT a boot-relative delay. The first version paired OnBootSec=15min with a comment promising the "
    + "box would settle first; measured on this host (up 9 days), a monotonic boot delay is long expired, "
    + "so the timer fired the instant `enable --now` ran. A settling claim that cannot hold is worse than "
    + "no claim");
  assert.match(timer, /^Persistent=true$/m,
    "and the catch-up the comment claims, which only a calendar timer can actually perform");
});

test("#2000: no shipped timer pairs `Persistent=` with monotonic-only triggers", () => {
  const timers = shippedUnits().filter((u) => u.endsWith(".timer"));
  assert.ok(timers.length >= 5,
    `the population must not be empty or this passes vacuously; found ${JSON.stringify(timers)}`);
  const offenders = timers
    .map((unit) => ({ unit, text: shippedText(unit) }))
    .filter(({ text }) => /^Persistent=/m.test(text) && !/^OnCalendar=/m.test(text))
    .map(({ unit }) => unit);
  assert.deepEqual(offenders, [],
    "`Persistent=` has effect only on a timer configured with `OnCalendar=` (systemd.timer(5)). On a "
    + "monotonic-only timer the line is inert, and it is worse than absent: it states a catch-up the unit "
    + "does not perform, which is exactly what a reader checking whether a missed window is covered will "
    + "believe. Either give the timer an OnCalendar= expression or drop the line");
  const monotonicWithPersistent = "[Timer]\nOnBootSec=2min\nOnUnitActiveSec=2min\nPersistent=true\n";
  assert.equal(/^Persistent=/m.test(monotonicWithPersistent)
    && !/^OnCalendar=/m.test(monotonicWithPersistent), true,
    "NEGATIVE CONTROL: the predicate flags the exact shape a11ign-work-tick.timer carried before #2000");
  const calendarWithPersistent = "[Timer]\nOnCalendar=*-*-* 03:00:00\nPersistent=true\n";
  assert.equal(/^Persistent=/m.test(calendarWithPersistent)
    && !/^OnCalendar=/m.test(calendarWithPersistent), false,
    "and does NOT flag a calendar timer, or every nightly in this directory would be a finding");
});

test("#2000: which shipped timers run their service at `host:install`, and which do not", () => {
  const timers = shippedUnits({ directory: SHIPPED_DIR, declaredKeys: WITHOUT_MESSAGING }).filter((u) => u.endsWith(".timer"));
  const requiring = timers
    .filter((unit) => /^Requires=/m.test(shippedText(unit))).toSorted(compareCodeUnits);
  assert.deepEqual(requiring, [
    "a11ign-corpus-release-nightly.timer",
    "a11ign-shadow-window.timer",
    "a11ign-tmp-prune.timer",
    "a11ign-trace-ingest.timer",
    "a11ign-trace-publish.timer",
    "a11ign-work-tick.timer",
    "a11ign-worktree-prune.timer",
  ], "`Requires=` in a timer's [Unit] is an ordinary start dependency, so `enable --now` on the timer "
    + "starts the service too -- once, at install time, whether or not the timer was already running. "
    + "Adding another entry here means that service now runs during `host:install`: say so in the unit, "
    + "and check it is a run you want unattended at an operator's keystroke");
  assert.deepEqual(timers.filter((u) => !requiring.includes(u)), [
    "a11ign-board-report.timer",
    "a11ign-compile-cache-prune.timer",
    "a11ign-confidence-post.timer",
    "a11ign-kernel-reboot.timer",
    "a11ign-manager-spend-post.timer",
    "a11ign-trace-weekly.timer",
  ], "THE CONTROL, and a measured one rather than a fixture: at the 2026-09-22 21:03Z `host:install` the "
    + "four above each started their service in that second and board-report did not, though the same run "
    + "reinstalled it. It activates its service by name alone, ON PURPOSE: it dispatches a board edition, "
    + "and a firing at every `host:install` would publish one at an operator's keystroke rather than on the clock. "
    + "The weekly report's timer is the second member: its service comments on the record issue. The kernel reboot's is the third: its service reboots the host. The confidence reading's is the fourth: its service posts the day's reading");
  const calls: string[][] = [];
  hostUnitsInstall({
    installedDir: temporaryDirectory("host-units-prune-timers-"),
    systemctl: ((commandArguments: string[]) => { calls.push(commandArguments); return ""; }) as never,
    write: (() => undefined) as never,
    mkdir: (() => undefined) as never,
    out: () => undefined,
  });
  const enabled = new Set(calls.filter((c) => c[0] === "enable").map((c) => c[2]));
  for (const unit of requiring) {
    assert.ok(enabled.has(unit),
      `${unit} declares Requires= but the installer never starts it, so the partition above means nothing`);
  }
});
