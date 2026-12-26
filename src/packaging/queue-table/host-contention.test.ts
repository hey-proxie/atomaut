import { test } from "node:test";
import assert from "node:assert/strict";
import { loadavg, tmpdir } from "node:os";
import { chmodSync, existsSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import type { HostRead } from "./host-contention.types.ts";
import { renderHost, hostState, hostContention, reliefFor, topConsumers, render, GIT_PROCESS_CEILING, LOAD_CEILING } from "../../queue/queue-table.ts";
import { NOW } from "./queue-table-fixture.ts";
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: git

/**
 * macOS keeps free memory small by design, so a low free figure is never a verdict. The pageout counters are since boot, so only a delta says anything.
 */
const HOST = { compressedMb: 2000, inactiveMb: 3000, freeMb: 180, pageouts: 1000,
  load: 2, gitProcesses: 3, worktrees: 12, topConsumers: null };

test("section 5 reports compressed, inactive AND free -- and never keys on free alone", () => {
  const text = renderHost(HOST).lines.join("\n");
  assert.match(text, /compressed 2000 MB/);
  assert.match(text, /inactive 3000 MB/);
  assert.match(text, /free 180 MB/);
  assert.doesNotMatch(text, /CONTENDED/,
    "free is kept small by design; a low free figure is the working state of a working machine");
});

test("MUTATION TARGET: the threshold is LOAD and the GIT COUNT, the two unambiguous numbers", () => {
  const busy = renderHost({ ...HOST, load: LOAD_CEILING + 1 }).lines.join("\n");
  assert.match(busy, /THE HOST IS CONTENDED/);
  assert.match(busy, /busy machine, NOT an idle owner/);
  assert.match(busy, /do not name people for it/);

  const manyGit = renderHost({ ...HOST, gitProcesses: GIT_PROCESS_CEILING + 1 }).lines.join("\n");
  assert.match(manyGit, /THE HOST IS CONTENDED/, "either one alone is enough");
});

test("pageouts print as a DELTA, and say so when there is no baseline", () => {
  assert.match(renderHost(HOST, null).lines.join("\n"), /no baseline yet/);
  assert.match(renderHost({ ...HOST, pageouts: 1500 }, 1000).lines.join("\n"), /\+500 since the last table/);
});

test("MUTATION TARGET: the compressor is read by LABEL, never by field position", () => {
  const stat = [
    "Mach Virtual Memory Statistics: (page size of 16384 bytes)",
    "Pages free:                                3872.",
    "Pages inactive:                          450645.",
    "Pages occupied by compressor:            790027.",
    "Pageouts:                              10614194.",
  ].join("\n");

  const positional = Number(stat.split("\n").find((line) => line.includes("compressor"))!.split(/\s+/, 3)[2]);
  assert.ok(Number.isNaN(positional) || positional === 0,
    "the third field of that line is the word `by` -- this is the read that reported zero on a host "
    + "holding 12 GB, and the reason the parser must be labelled");

  const labelled = Number(/Pages occupied by compressor:\s+(\d+)/.exec(stat)![1]);
  assert.equal(labelled, 790027);
  assert.equal(Math.round((labelled * 16384) / 1048576), 12344,
    "790,027 pages at 16 KB is 12,344 MB -- the figure the positional read turned into 0");
});

test("the page size comes from vm_stat's own header, never a hard-coded 4096", () => {
  const stat = "Mach Virtual Memory Statistics: (page size of 16384 bytes)\nPages free: 3872.";
  assert.equal(Number((/page size of (\d+)/.exec(stat) ?? [])[1]), 16384);
});

test("an unreadable host is CANNOT-ASK, never a healthy default", () => {
  const rendered = renderHost(null);
  assert.match(rendered.lines[0], /could not read/);
  assert.equal(rendered.incomplete, true);
});

test("section 5 is always present, like the other four", () => {
  const { text } = render({branchCensus: null, budget: null,  trunk: { sha: "a", runId: "1", status: "completed", conclusion: "success" },
    prs: [], merged: [], now: NOW, required: [], host: HOST });
  assert.match(text, /5\. THIS HOST/);
});

test("#681 hostContention: an UNREADABLE load is never a verdict that the host is fine", () => {
  const host = { compressedMb: 1, inactiveMb: 1, freeMb: 1, pageouts: 0, load: null,
    gitProcesses: 3, worktrees: 10, topConsumers: null };
  const { contended, unknown } = hostContention(host);
  assert.equal(contended, false, "it cannot claim contention it did not measure either");
  assert.deepEqual(unknown, ["load"], "but it must SAY the load is missing, not print a bare `no`");
  const rendered = renderHost(host).lines.join("\n");
  assert.match(rendered, /COULD NOT READ: load/);
  assert.match(rendered, /not a reading of zero/);
});

test("#681 MUTATION TARGET: restoring `host.load ?? 0` makes an unreadable load pass the ceiling test silently", () => {
  const host = { compressedMb: 1, inactiveMb: 1, freeMb: 1, pageouts: 0, load: null,
    gitProcesses: null, worktrees: 10, topConsumers: null };
  const isOldVerdict = (host.load ?? 0) > LOAD_CEILING || (host.gitProcesses ?? 0) > GIT_PROCESS_CEILING;
  assert.equal(isOldVerdict, false, "the old expression says `not contended` on two unreadable metrics");
  const { contended, unknown } = hostContention(host);
  assert.equal(contended, false);
  assert.deepEqual(unknown, ["load", "git process count"],
    "the new one says the same `false` and NAMES what it could not ask -- the whole difference");
  assert.match(renderHost(host).lines.join("\n"), /COULD NOT READ: load, git process count/);
});

test("#681 a load genuinely above the ceiling is still reported as contended, with the reading printed", () => {
  const host = { compressedMb: 1, inactiveMb: 1, freeMb: 1, pageouts: 0, load: 15.08,
    gitProcesses: 2, worktrees: 10, topConsumers: null };
  assert.deepEqual(hostContention(host), { contended: true, unknown: [] });
  const rendered = renderHost(host).lines.join("\n");
  assert.match(rendered, /load 15\.08/, "the number is printed, not just its verdict");
  assert.match(rendered, /THE HOST IS CONTENDED/);
  assert.ok(!rendered.includes("COULD NOT READ"), "nothing was missing, so nothing is named missing");
});

test("#681 a NaN load is treated as unreadable, not as a number below the ceiling", () => {
  const host = { compressedMb: 1, inactiveMb: 1, freeMb: 1, pageouts: 0, load: NaN,
    gitProcesses: 1, worktrees: 10, topConsumers: null };
  const { contended, unknown } = hostContention(host);
  assert.equal(contended, false);
  assert.deepEqual(unknown, ["load"]);
});

test("#681 the load reads with no PATH dependency -- os.loadavg(), never a subprocess", () => {
  const [oneMinute] = loadavg();
  assert.equal(typeof oneMinute, "number");
  assert.ok(!Number.isNaN(oneMinute), "os.loadavg() cannot ENOENT the way `sysctl` on a minimal PATH did");
  assert.ok(oneMinute >= 0);
});

/**
 * #1003: THE SECOND HALF OF THAT TEST COMPARED TWO SAMPLES OF A MOVING QUANTITY, AND SO FAILED UNDER LOAD.
 *
 * It read `assert.equal(host.load, oneMinute, "hostState reports that same number, unmediated")`, where
 * `oneMinute` came from this file's own `loadavg()` and `host.load` from `hostState()`'s — two calls, two
 * instants. On a quiet host they agree; on a busy one they do not, and a parallel `npm test` is exactly
 * when the machine is busy. **Measured on one failing run: 20.875 against 19.92.** It cost three sessions a
 * diagnosis in one evening, each on a branch that does not touch this file.
 *
 * A TOLERANCE WOULD BE THE WRONG FIX. #681's subject is a MECHANISM — `hostState` must read `os.loadavg()`
 * rather than shelling out to `sysctl`, which lives in `/usr/sbin` and returned nothing for ninety minutes
 * on a host whose real load was 15.08 against a ceiling of 12, while the table printed `load ?` beside
 * "the host is fine". Equality of two live samples was a way of showing the number came from the same
 * place; it cannot show that, and a tolerance would only make the false failure rarer while proving no
 * more. So the mechanism is asserted directly: put a `sysctl` on `PATH` that SHOUTS if anything runs it,
 * and read the load anyway.
 */
const SYSCTL_MARKER = join(tmpdir(), `a11y-1003-sysctl-ran.${process.pid}`);

/** A `PATH` whose first entry holds a `sysctl` that records being run and fails. */
function pathWithShoutingSysctl(): string {
  const directory = temporaryDirectory("a11y-1003-");
  writeFileSync(join(directory, "sysctl"), `#!/bin/sh
touch ${SYSCTL_MARKER}
echo "sysctl was run" >&2
exit 97
`);
  chmodSync(join(directory, "sysctl"), 0o755);
  return `${directory}:${process.env.PATH ?? ""}`;
}

function readUnderPath<T>(path: string, read: HostRead<T>): T {

  const realPath = process.env.PATH;
  try {
    process.env.PATH = path;
    return read();
  } finally {
    process.env.PATH = realPath;
  }
}

test("#1003: hostState's load survives a PATH whose `sysctl` refuses -- the mechanism, not two samples", () => {
  rmSync(SYSCTL_MARKER, { force: true });
  const host = readUnderPath(pathWithShoutingSysctl(), hostState);
  if (host === null) return;
  assert.equal(typeof host.load, "number");
  assert.ok(!Number.isNaN(host.load) && host.load >= 0,
    `hostState read the load as ${host.load} with a refusing sysctl on PATH -- it is shelling out again`);
  assert.equal(existsSync(SYSCTL_MARKER), false,
    "hostState ran `sysctl` for the load. That is #681's own defect returning: /usr/sbin is not on the "
    + "PATH a node script inherits from a shell with a minimal one, and the failure is silent");
});

test("#1003 REPRODUCED: the assertion this replaced fails on two readings of a number that moved", () => {
  const readings = [20.875, 19.92];
  const sample = () => readings.shift() as number;
  const oneMinute = sample();
  const hostLoad = sample();
  assert.throws(() => assert.equal(hostLoad, oneMinute),
    "if these two ever compare equal the reproduction has stopped reproducing, and the row's evidence "
    + "with it");
});

test("#681 reliefFor: when NONE of the top five is ours, it says so and says throttling will not help", () => {
  const lines = reliefFor([
    { command: "com.apple.Virtualization.VirtualMachine", cpu: 134 },
    { command: "mds_stores", cpu: 61 }, { command: "WindowServer", cpu: 51 },
    { command: "zoom.us", cpu: 39 }, { command: "diagnosticd", cpu: 25 },
  ]).join("\n");
  assert.match(lines, /SOMEBODY IS USING THIS MACHINE \(zoom\.us\)/);
  assert.match(lines, /one push at a time across all/);
  assert.match(lines, /Spotlight is indexing the worktrees/);
  assert.match(lines, /NONE of the top five is ours/);
  assert.ok(!lines.includes("Ours, and stoppable now"),
    "it must not name our own processes as the cause when none of them is in the list");
});

test("#681 reliefFor: when our own suites ARE the cause, it names them with their cost", () => {
  const lines = reliefFor([{ command: "node", cpu: 127 }, { command: "tsc", cpu: 88 }]).join("\n");
  assert.match(lines, /Ours, and stoppable now: node 127%, tsc 88%/);
  assert.ok(!lines.includes("NONE of the top five is ours"));
  assert.ok(!lines.includes("SOMEBODY IS USING THIS MACHINE"),
    "no user application in the list, so no claim that a person is at the keyboard");
});

test("#681 reliefFor: an unreadable consumer list refuses to guess a remedy", () => {
  assert.deepEqual(reliefFor(null), ["     No CPU reading, so no cause -- do not guess at a remedy."]);
});

test("#681 topConsumers reads real percentages -- not the 0.0 a single top sample returns", () => {
  const consumers = topConsumers();
  if (consumers === null) return;
  assert.ok(consumers.length > 0, "something is always using the CPU");
  assert.ok(consumers.some((c) => c.cpu > 0),
    "every process reading 0.0% is the `top -l 1` signature, not a measurement");
  assert.ok(consumers.every((c) => !c.command.includes("/")),
    "the basename is what a reader recognises, not 96 characters of framework path");
  for (let i = 1; i < consumers.length; i += 1) {
    assert.ok(consumers[i - 1].cpu >= consumers[i].cpu, "sorted by cost, so the top one is the cause");
  }
});

test("#681 gitProcessCount: pgrep's exit 1 is a real ZERO, and any other failure is null", () => {
  const host = hostState();
  if (host === null) return;
  assert.ok(host.gitProcesses === null || typeof host.gitProcesses === "number");
  assert.notEqual(host.gitProcesses, null,
    "pgrep exists on this machine, so the count is a number even when it is 0");
});

test("#761 section 5 never recommends the marker, which was measured not to work", () => {
  const consumers = [{ command: "mds_stores", cpu: 80 }, { command: "WindowServer", cpu: 30 }];
  const relief = reliefFor(consumers).join("\n");
  assert.match(relief, /Spotlight is indexing the worktrees/, "the cause is still named");
  assert.match(relief, /does NOT help/, "and the marker is named as not helping");
  assert.ok(!/stops it being indexed at all/.test(relief),
    "the withdrawn claim must not survive anywhere a reader reaches");
});

test("#761 a user application makes the state say THROTTLED, not merely describe it", () => {
  const relief = reliefFor([{ command: "zoom.us", cpu: 49 }, { command: "mds_stores", cpu: 61 }]).join("\n");
  assert.match(relief, /THROTTLED/,
    "a reader must be able to SEE the state rather than infer it from a paragraph");
  assert.match(relief, /zoom\.us/, "and which application, so they can tell when it is gone");
  assert.match(relief, /carries serialise/);
});

test("#761 no user application means no THROTTLED line -- the word must stay meaningful", () => {
  const relief = reliefFor([{ command: "node", cpu: 120 }, { command: "tsc", cpu: 40 }]).join("\n");
  assert.ok(!/THROTTLED/.test(relief),
    "printing it on every contended host is how a state word stops being read");
});
