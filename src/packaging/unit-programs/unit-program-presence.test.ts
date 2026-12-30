/**
 * Nothing here spawns `gh` or reaches the network: every reader is injected, and the real reads are of the tool's own `host/` directory, a fixture project and a two-commit repository built in a temp directory. A checkout that changes under the test, or whose history depth someone else chose, is never read.
 */

import "../host-units-project.ts";

import assert from "node:assert/strict";
import { join } from "node:path";
import { after, test } from "node:test";

import { COMMANDS } from "../../commands.ts";
import { driftReport } from "../../host-units/host-check/host-check-report.ts";
import { entriesFromCommand, programCandidates, shippedUnits } from "../../host-units/shipped-unit-texts-and-declarations.ts";
import { commandModules } from "../../host-units/unit-drift/command-modules.ts";
import { hostUnitDrift } from "../../host-units/unit-drift/installed-unit-drift.ts";
import { missingUnitPrograms } from "../../host-units/unit-drift/missing-program-findings.ts";
import { workingDirectoryOf } from "../../host-units/unit-drift/unit-host-variable.ts";
import { hostProbes } from "../../lib/stand-ins/host-probes.test.support.ts";
import { standInForFile } from "../../lib/stand-ins/stand-in-programs.test.support.ts";
import { hostWithOneUnit, NO_SYSTEMD, shippedText } from "../host-units/host-units-fixture.ts";
import { shippedStarts } from "../started-programs/started-files.test.support.ts";

after(standInForFile(hostProbes));

/**
 * An installed-directory stub whose `read` answers from the table by file name, and throws for a name it does not hold.
 *
 * @param units the text of each installed unit, keyed by its file name
 */
const installedStub = (units: Record<string, string>) => ({
  installedDir: "/installed",
  readDir: (() => Object.keys(units)) as never,
  read: ((path: string) => {
    const hit = units[path.split("/").pop() as string];
    if (hit === undefined) throw new Error(`ENOENT: ${path}`);
    return hit;
  }) as never,
});
const UNIT_WITH = (program: string) =>
  `[Service]\nWorkingDirectory=/repo\nExecStart=/usr/bin/bash ${program}\n`;

test("#2174 POSITIVE CONTROL: a unit naming a program that is not there is REPORTED", () => {
  const found = missingUnitPrograms({
    ...installedStub({ "a11ign-board-report.service": UNIT_WITH("host/gone.sh") }),
    exists: () => false,
  });
  assert.equal(found.length, 1);
  assert.equal(found[0].unit, "a11ign-board-report.service");
  assert.equal(found[0].problem, "PROGRAM MISSING");
  assert.equal(found[0].missingProgram, "/repo/host/gone.sh",
    "resolved against the unit's OWN WorkingDirectory, which is the whole point");
  assert.match(found[0].detail, /WorkingDirectory=\/repo/,
    "the finding names the directory it resolved against, so a reader can check the right tree");
});

test("#2174: a unit whose program IS there is not reported -- the matched pair", () => {
  const unit = UNIT_WITH("host/there.sh");
  assert.deepEqual(missingUnitPrograms({
    ...installedStub({ "a11ign-board-report.service": unit }),
    exists: () => true,
  }), []);
});

test("#2174: it is a SEPARATE finding from STALE, and the shared remedy says it cannot fix it", () => {
  const [finding] = missingUnitPrograms({
    ...installedStub({ "a11ign-work-tick.service": UNIT_WITH("src/work-tick.ts") }),
    exists: () => false,
  });
  const report = driftReport([finding]);
  assert.match(report, /NOT fixed by the remedy below either/,
    "a reader who runs host:install on this and sees no change must have been told why beforehand");
  assert.match(report, /re-installing an already-correct unit will not create it/);
  assert.match(report, /\/repo\/src\/work-tick\.ts/, "and it names the file that is missing");
});

test("#2184 INTEGRATED CONTROL: a STALE unit whose program is missing gets BOTH findings, and the "
  + "second does not claim the unit matches the repository", () => {
  const host = hostWithOneUnit("# installed by hand, never merged\n");
  const drift = hostUnitDrift(host);
  assert.deepEqual(drift.map((d) => d.problem), ["STALE", "PROGRAM MISSING"],
    "two findings, because there are two faults -- neither one is folded into the other");
  const missing = drift.find((d) => d.missingProgram);
  assert.ok(missing, "one of the two findings is the missing program");
  assert.equal(missing.installedCopy, "stale",
    "the comparison is MEASURED and carried, rather than assumed by the sentence that prints it");
  assert.equal(missing.missingProgram, host.program);
  assert.doesNotMatch(missing.detail, /matches the repository/,
    "it does not match the repository -- `unitDrift` says so in the finding directly above this one");
  assert.doesNotMatch(missing.detail, /THE SHARED REMEDY DOES NOT FIX THIS/,
    "and the remedy it cannot promise is the one this stale unit most likely needs");
  assert.match(missing.detail, /MAY be fixed by\s+the shared remedy/,
    "re-installing REPLACES this text, and the repository's copy can name a program that is there");
  const report = driftReport(drift);
  assert.doesNotMatch(report, /NOT fixed by the remedy below either/,
    "`uncovered` must not warn a reader off `host:install` on the one shape where it may work");
  assert.match(report, /Remedy for all of them: pnpm run host:install/,
    "and the remedy is still offered, which is what the paragraph above would have withdrawn");
});

test("#2896: a host with no `pnpm` on its PATH gets the finding through `hostUnitDrift`, and the matched host does not", () => {
  const host = hostWithOneUnit("");
  assert.equal(hostUnitDrift(host).some((d) => d.unit === "pnpm"), false, "the matched fixture has pnpm at the declared version: no finding");
  const missing = hostUnitDrift({ ...host, pnpm: { ...host.pnpm, path: join(host.pnpm.repoRoot, "nowhere") } }).filter((d) => d.unit === "pnpm");
  assert.deepEqual(missing.map((d) => d.problem), ["NOT ON THE PATH"], "the same host with the PATH moved is the one change that produces it");
  assert.match(driftReport(missing), /pnpm is NOT fixed by the remedy below -- it is a program the host must have/,
    "and the report says `host:install` does not fix it, as it says for the dotfile it also cannot write");
});

test("#2184 THE MATCHED PAIR: the same unit CURRENT keeps both the claim and the remedy warning", () => {
  const drift = hostUnitDrift(hostWithOneUnit(""));
  assert.deepEqual(drift.map((d) => d.problem), ["PROGRAM MISSING"],
    "no STALE now: the unit is byte-identical to the one this repository ships");
  assert.equal(drift[0].installedCopy, "current");
  assert.match(drift[0].detail, /the unit is installed and matches the repository/);
  assert.match(drift[0].detail, /THE SHARED REMEDY DOES NOT FIX THIS/);
  assert.match(driftReport(drift), /NOT fixed by the remedy below either/,
    "#2174's whole point, unchanged: on a CURRENT unit the remedy looks like it should work and does "
    + "nothing, so the reader has to be told beforehand");
});

test("#2184: an installed unit this repository does not ship gets NEITHER sentence", () => {
  const [finding] = missingUnitPrograms({
    shippedDir: "/shipped",
    ...installedStub({ "a11ign-hand-placed.service": UNIT_WITH("host/gone.sh") }),
    read: ((path: string) => {
      if (path.startsWith("/shipped")) throw new Error(`ENOENT: ${path}`);
      return UNIT_WITH("host/gone.sh");
    }) as never,
    exists: () => false,
  });
  assert.equal(finding.installedCopy, "unshipped");
  assert.doesNotMatch(finding.detail, /matches the repository/);
  assert.doesNotMatch(finding.detail, /MAY be fixed by the shared remedy/,
    "the remedy DELETES an a11ign-* unit the repository does not ship; it does not repair this path");
  assert.match(finding.detail, /does not ship\s+this unit at all/);
  assert.doesNotMatch(driftReport([finding]), /NOT fixed by the remedy below either/,
    "and `orphanedUnits` owns what to do about it");
});

test("#2174: a unit with NO WorkingDirectory is SKIPPED, never guessed at", () => {
  assert.deepEqual(missingUnitPrograms({
    ...installedStub({ "a11ign-x.service": "[Service]\nExecStart=/usr/bin/bash host/gone.sh\n" }),
    exists: () => false,
  }), []);
});

test("#2174: only this repository's units are examined", () => {
  const unit = UNIT_WITH("host/gone.sh");
  assert.deepEqual(missingUnitPrograms({
    ...installedStub({ "someone-elses.service": unit }),
    exists: () => false,
  }), [], "the host runs others; those are not ours to have an opinion about");
});

test("#2174: an unreadable installed directory reports nothing rather than inventing findings", () => {
  assert.deepEqual(missingUnitPrograms({
    installedDir: "/nope",
    readDir: (() => { throw new Error("ENOENT"); }) as never,
    read: (() => "") as never,
    exists: () => false,
  }), [], "a reader that never got to look must not report a clean host OR a drifting one");
});

test("#2174: workingDirectoryOf follows systemd's own last-wins rule, and an empty value RESETS", () => {
  assert.equal(workingDirectoryOf("WorkingDirectory=/a\n"), "/a");
  assert.equal(workingDirectoryOf("WorkingDirectory=/a\nWorkingDirectory=/b\n"), "/b",
    "systemd takes the last of a repeated directive; a first-match read would check against a "
    + "directory the service manager has already discarded");
  assert.equal(workingDirectoryOf("WorkingDirectory=/a\nWorkingDirectory=\n"), null,
    "an empty assignment resets it to the default, which is a unit that declares no base directory");
  assert.equal(workingDirectoryOf("[Service]\nExecStart=/usr/bin/true\n"), null);
  assert.equal(workingDirectoryOf(""), null);
  assert.equal(workingDirectoryOf(null as unknown as string), null);
});

test("#2174: the split preserves entriesFromCommand's behaviour and exposes what it filtered away", () => {
  const dependencies = { repoRoot: "/repo", scripts: {} };
  assert.deepEqual(programCandidates("/usr/bin/bash host/gone.sh", dependencies), ["/repo/host/gone.sh"],
    "the candidate is resolved whether or not it exists");
  assert.deepEqual(entriesFromCommand("/usr/bin/bash host/gone.sh", { ...dependencies, exists: () => false }), [],
    "while entriesFromCommand still answers its own question -- files that are really there");
  assert.deepEqual(entriesFromCommand("/usr/bin/bash host/gone.sh", { ...dependencies, exists: () => true }),
    ["/repo/host/gone.sh"], "and is unchanged when they are");
  assert.deepEqual(programCandidates("/usr/bin/npm run snap",
    { repoRoot: "/repo", scripts: { snap: "node packages/lab/scripts/snap.mjs" } }),
  ["/repo/packages/lab/scripts/snap.mjs"]);
  assert.deepEqual(programCandidates("/usr/bin/bash -c 'something opaque'", dependencies), [],
    "an opaque command yields no candidate and is correctly not charged as missing");
});

test("#2174: hostUnitDrift asks the new question too, and stays silent where it always did", () => {
  assert.deepEqual(hostUnitDrift({ systemctl: NO_SYSTEMD }), [],
    "no user systemd manager is still NOT CHECKED -- the gate that keeps this whole file honest");
});

test("#2174: no shipped unit is falsely charged, and every one of them is charged when it should be", () => {
  const units = Object.fromEntries(shippedUnits().map((u) =>
    [u, shippedText(u)]));
  const stub = {
    installedDir: "/installed",
    readDir: (() => Object.keys(units)) as never,
    read: ((path: string) => units[path.split("/").pop() as string]) as never,
  };
  assert.deepEqual(missingUnitPrograms({ ...stub, exists: () => true }), [],
    "with every program present, the real shipped set is clean -- if this fails, something resolves an "
    + "option or a flag as a path");
  const charged = missingUnitPrograms({ ...stub, exists: () => false });
  assert.ok(charged.length > 0,
    "the real shipped units DO name programs, so a reader that finds none is broken rather than lucky");
  for (const finding of charged) {
    assert.ok(!finding.missingProgram?.split("/").pop()?.startsWith("-"),
      `an option was resolved as a path: ${finding.missingProgram}`);
  }
});

test("#2174: a unit that is listed but cannot be READ yields no finding and does not throw", () => {
  const found = missingUnitPrograms({
    installedDir: "/installed",
    readDir: (() => ["a11ign-vanished.service"]) as never,
    read: (() => { throw new Error("ENOENT: it went away between the listing and the read"); }) as never,
    exists: () => false,
  });
  assert.deepEqual(found, [],
    "an unreadable unit is `unitDrift`'s finding -- guessing at what it starts would report a second "
    + "fault for one cause");
});

/**
 * What `host:check` finds in a unit whose one command is `command`, on a host where every file is there.
 * @param command what follows `ExecStart=`
 */
const foundFor = (command: string) => missingUnitPrograms({
  ...installedStub({ "a11ign-thing.service": `[Service]\nWorkingDirectory=/repo\nExecStart=${command}\n` }), exists: () => true, home: "/home/agent",
});

test("a unit that starts a command's module, which does nothing and exits 0, is reported with the script to start", () => {
  const starts = {
    "/usr/bin/node src/ticket-mode/watchdog.ts --timer": "/repo/src/ticket-mode/watchdog.ts",
    "/usr/bin/node packages/agent-org/src/close-rows-sweep.ts": "/repo/packages/agent-org/src/close-rows-sweep.ts",
    "%h/.local/bin/node %h/repos/agent-org/plugins/github/stack-live-check-command.ts": "/home/agent/repos/agent-org/plugins/github/stack-live-check-command.ts",
    "/bin/sh -c 'cd /x; for n in 1 2; do %h/.local/bin/node --no-warnings %h/tool/src/row-file.ts --board=$$n || rc=1; done'": "/home/agent/tool/src/row-file.ts",
    "/usr/bin/bash -c \"node src/close-rows-sweep.ts\"": "/repo/src/close-rows-sweep.ts",
  };
  for (const [command, idle] of Object.entries(starts)) {
    assert.deepEqual(foundFor(command).map(({ problem, idleProgram }) => [problem, idleProgram]), [["PROGRAM DOES NOTHING", idle]], command);
  }
  const [finding] = foundFor("/usr/bin/node src/ticket-mode/watchdog.ts");
  assert.match(finding.detail, /Start `src\/commands\/ticket-mode\/watchdog-cli\.ts` in its place, or `atomaut ticket:watchdog`/);
  assert.match(driftReport([finding]), /a11ign-thing\.service is NOT fixed by the remedy below -- no newer copy of it is shipped/);
});

test("a unit that starts a program, of the tool or of the project, is not reported", () => {
  for (const command of ["/usr/bin/node src/row-claim.ts", "/usr/bin/node src/work-tick.ts", "/usr/bin/node src/event-tunnel.ts up", "/bin/sh -c 'node src/bin.ts row-file'", "/usr/bin/node scripts/close-rows-sweep.ts"]) {
    assert.deepEqual(foundFor(command), [], command);
  }
});

test("no program of the tool is taken for a module: neither a command's, nor a file that a shipped start line names", () => {
  const modules = commandModules();
  assert.ok(modules.size > 80, `the modules are found: ${modules.size}`);
  const programs = [...Object.values(COMMANDS).map((file) => join("src", file)), ...shippedStarts()];
  assert.deepEqual(programs.filter((program) => modules.has(program)), []);
});
