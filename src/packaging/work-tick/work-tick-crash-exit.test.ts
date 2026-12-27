/**
 * #3038: A TICK THAT CRASHES EXITS WITH A CODE NOTHING READS AS SUCCESS, AT ANY LAYER.
 *
 * On 2026-10-02 the work-tick unit ran 63 ticks that each died on `ENOENT: open '.../project.json'` at import time, and each was journalled
 * `Finished`: node exits `1` on any uncaught exception, and `1` is the contract's ATTENTION, which the unit declares a success
 * (`SuccessExitStatus=0 1 2`). The same collision lives in the gate child (`GATE.WORK` is `1`) and in the `ExecStartPre=-` update step.
 * Nothing here reaches the network or a real `gh`. What only real processes show is in the end-to-end file.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { programCandidates } from "../../host-units/shipped-unit-texts-and-declarations.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { EXIT, GATE, afterGate } from "../../work-tick-program.ts";
import { answeringProgramsSync } from "../../lib/stand-ins/stand-in-programs.test.support.ts";
import type { StandIn } from "../../lib/stand-ins/stand-in-programs.test.support.types.ts";
import { toolVersionLine } from "../../lib/versions/tool-version.ts";
import { tickHere } from "../../work-tick-cost/tick-in-process.test.support.ts";

test("#3038: a unit's script is still found behind node's own leading options, and `bash -c` is still read as nothing", () => {
  const found = programCandidates("/usr/bin/node --import=./src/lib/crash-exit.ts src/work-tick.ts", { repoRoot: "/r", scripts: {} });
  assert.deepEqual(found, ["/r/src/work-tick.ts"], "without this the unit leaves `unitsSpendingGh`'s population, silently");
  assert.deepEqual(programCandidates("/usr/bin/bash -c 'echo hi'", { repoRoot: "/r", scripts: {} }), []);
  assert.deepEqual(programCandidates("/usr/bin/node src/update-tool.ts", { repoRoot: "/r", scripts: {} }), ["/r/src/update-tool.ts"]);
});

test("#3038 layer 2 (positive controls): a gate that found work reaches wake, and a tick whose orders had nowhere to go is still 1", () => {
  const ran = tickHere(temporaryDirectory("tick-crash-"), { gate: () => ({ status: GATE.WORK }), wake: () => ({ status: EXIT.ATTENTION }) });
  assert.equal(ran.delivered.length, 1, "POSITIVE CONTROL: the WORK branch is still taken for a gate that really exited 1, so the crash case can tell the two apart");
  assert.equal(ran.status, EXIT.ATTENTION, "the ATTENTION contract is unchanged, and is still a success to the unit");
});

/**
 * Answers `git` as a checkout with no release tag, and answers no other program.
 * @param request the program that is run
 */
const noTag: StandIn = (request) => (request.file === "git" ? { status: 128, stderr: "fatal: no names found\n" } : undefined);

test("#3038 (positive control): a quiet tick still exits 0 and wakes nobody", () => {
  const ran = answeringProgramsSync(noTag, () => tickHere(temporaryDirectory("tick-crash-"), { gate: () => ({ status: GATE.QUIET }), hands: { versionLine: toolVersionLine } }));
  assert.equal(ran.status, EXIT.QUIET, ran.stderr);
  assert.deepEqual(ran.delivered, [], ran.stderr);
  assert.match(ran.stdout.split("\n", 1)[0]!, /^atomaut (v\d+\.\d+\.\d+|\(at no release tag: \w+\)|\(version unreadable: .+\))$/, ran.stdout);
});

test("#3038: `afterGate` reads the crash code before the WORK branch, and every other code as it did", () => {
  assert.deepEqual(afterGate(EXIT.CRASH).deliver, false);
  assert.equal(afterGate(EXIT.CRASH).exit, EXIT.CRASH);
  assert.equal(afterGate(GATE.WORK).deliver, true);
  assert.equal(afterGate(GATE.QUIET).exit, EXIT.QUIET);
  assert.equal(afterGate(GATE.CANNOT_ASK).exit, EXIT.CANNOT_ASK);
  assert.equal(afterGate(GATE.PARTIAL).deliver, true);
});
