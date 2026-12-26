// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh

/**
 * #3038: A TICK THAT CRASHES EXITS WITH A CODE NOTHING READS AS SUCCESS, AT ALL THREE LAYERS.
 *
 * On 2026-10-02 the work-tick unit ran 63 ticks that each died on `ENOENT: open '.../project.json'` at import time, and each was journalled
 * `Finished`: node exits `1` on any uncaught exception, and `1` is the contract's ATTENTION, which the unit declares a success
 * (`SuccessExitStatus=0 1 2`). The same collision lives in the gate child (`GATE.WORK` is `1`) and in the `ExecStartPre=-` update step.
 * Nothing here reaches the network or a real `gh`. What only real processes show is in the end-to-end file.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { SHIPPED_DIR, TOOL_UPDATE_EXEC, programCandidates, toolForm } from "../../host-units/shipped-unit-texts-and-declarations.ts";
import { renderTemplate, templateValues, parseHostConfig } from "../../host/host-config.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { EXIT, GATE, afterGate } from "../../work-tick-program.ts";
import { answeringProgramsSync } from "../../lib/stand-ins/stand-in-programs.test.support.ts";
import type { StandIn } from "../../lib/stand-ins/stand-in-programs.test.support.types.ts";
import { toolVersionLine } from "../../lib/versions/tool-version.ts";
import { tickHere } from "../../work-tick-cost/tick-in-process.test.support.ts";

/** The shipped unit as it renders for a host with no `tool`, and as it renders in tool form. */
function renderedUnits() {
  const host = parseHostConfig(JSON.stringify({
    schema: 1, home: "/srv/acme", binDir: "/srv/acme/bin", primary: "widgets",
    projects: [{ id: "widgets", checkout: "/srv/acme/repos/widgets" }],
    gh: { workers: "/srv/acme/workers", leads: "/srv/acme/leads", leadsHeader: ["acme leads"], leadsWorkspaces: [{ id: "w1", role: "lead" }] },
  }), "acme host.json");
  const template = readFileSync(join(SHIPPED_DIR, "work-tick.service.in"), "utf8");
  const shipped = renderTemplate(template, templateValues(host, { prefix: "acme-", boardReportWorkflow: "board.yml", own: [] as string[] }), "work-tick");
  const tool = toolForm("work-tick.service.in", shipped,
    { tool: "/srv/acme/tools/agent-org", checkout: "/srv/acme/repos/widgets", beforeTicks: [] });
  return { shipped, tool };
}

const directive = (unit: string, name: string) => unit.split("\n").filter((line) => line.startsWith(`${name}=`));

function assertCrashIsNotSuccess(form: string, unit: string) {
  const [line] = directive(unit, "SuccessExitStatus");
  const codes = line.slice("SuccessExitStatus=".length).split(/\s+/).map(Number);
  assert.deepEqual(codes, [EXIT.QUIET, EXIT.ATTENTION, EXIT.CANNOT_ASK], `${form}: the ATTENTION contract is unchanged`);
  assert.ok(!codes.includes(EXIT.CRASH), `${form}: a crash must end the unit failed`);
}

test("#3038 layer 1: the crash code is in NEITHER form's SuccessExitStatus, and the contract's 0 1 2 still are", () => {
  const { shipped, tool } = renderedUnits();
  const units = { shipped, tool };
  for (const [form, unit] of Object.entries(units)) {
    assertCrashIsNotSuccess(form, unit);
  }
});

test("#3038 layers 1 and 3: the tick and the update step both run under the preload, in both forms, and the update's `-` stays", () => {
  const { shipped, tool } = renderedUnits();
  assert.deepEqual(directive(shipped, "ExecStart"),
    ["ExecStart=%h/.local/bin/node --import=./packages/agent-org/src/lib/crash-exit.ts packages/agent-org/src/work-tick.ts"]);
  assert.deepEqual(directive(tool, "ExecStart"), ["ExecStart=%h/.local/bin/node --import=./src/lib/crash-exit.ts src/work-tick.ts"]);
  assert.deepEqual(directive(tool, "ExecStartPre")[0], `ExecStartPre=-${TOOL_UPDATE_EXEC}`,
    "the `-` stays: a failed update is still not a reason to stop the org");
  assert.match(TOOL_UPDATE_EXEC, /--import=\.\/src\/lib\/crash-exit\.ts src\/update-tool\.ts$/);
  assert.match(shipped, /^# `1` HERE IS THE CONTRACT'S ATTENTION AND NOT node's CRASH/m, "the template's header says which `1` this is");
});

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
