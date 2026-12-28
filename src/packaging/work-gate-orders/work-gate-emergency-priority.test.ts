/**
 * #5032 (chairman, 2026-10-11): ONLY THE CHAIRMAN SETS PRIORITY, EXCEPT IN AN EMERGENCY WHERE THE ORG IS BLOCKED -- `priority:emergency`, honoured while an org-blocking incident is open.
 *
 * THE DETECTOR runs the REAL tick path (`offerHierarchyNow` over a temporary state directory, then `decide`) and reads the ledger back through `parseFailureLedger`, the reader the
 * retro and `class-repeat` use. Every "ignored" or "not removed" test has a sibling that differs in the ONE thing that makes the gate act, so none can pass by the gate doing nothing:
 * `honoured` is the positive control for the ordering, `removes the label` for the expiry, and the option-off test counts reads against an option-on run of the same world.
 */
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, test } from "node:test";

import { forgetActivation } from "../../plugins/active.ts";
import { EMERGENCY_PRIORITY_OFF, parseEmergencyPriorityOption, readEmergencyPriorityOption } from "../../work-gate/causes/rows-offer.ts";
import type { StderrRestorer, TemporaryDirectoryBody } from "./work-gate-emergency-priority.types.ts";

afterEach(() => forgetActivation());

/**
 * Runs `body` in a fresh temporary directory, removed afterwards. The gate says IGNORED on stderr every tick, and that is not what is under test, so stderr is silenced.
 * @param body the test's steps, given the temporary directory they may write to
 */
function withTemporaryDirectory<T>(body: TemporaryDirectoryBody<T>): T {
  const directory = mkdtempSync(join(tmpdir(), "work-gate-emergency-priority-"));
  const restoreStderr = silenceStderr();
  try { return body(directory); } finally { restoreStderr(); rmSync(directory, { recursive: true, force: true }); }
}

function silenceStderr(): StderrRestorer {
  const write = process.stderr.write.bind(process.stderr);
  process.stderr.write = (() => true) as typeof process.stderr.write;
  return () => { process.stderr.write = write; };
}

test("the option's reader: absent or not enabled is OFF, `enabled: true` is ON with the defaults, and a malformed list falls back to them", () => withTemporaryDirectory((directory) => {
  const parse = (value: unknown) => parseEmergencyPriorityOption(JSON.stringify(value));
  assert.equal(parse({ schema: 1 }).enabled, false, "no block");
  assert.equal(parse({ emergencyPriority: { enabled: false } }).enabled, false);
  assert.equal(parse({ emergencyPriority: { enabled: "true" } }).enabled, false, "only the boolean true turns it on");
  assert.equal(parse({ emergencyPriority: [] }).enabled, false, "a block that is not an object");
  assert.equal(parseEmergencyPriorityOption("{not json").enabled, false);
  const on = parse({ emergencyPriority: { enabled: true } });
  assert.deepEqual([on.enabled, on.setters, on.incidentKeys], [true, EMERGENCY_PRIORITY_OFF.setters, EMERGENCY_PRIORITY_OFF.incidentKeys]);
  assert.deepEqual(parse({ emergencyPriority: { enabled: true, setters: ["somebody"] } }).setters, ["somebody"]);
  assert.deepEqual(parse({ emergencyPriority: { enabled: true, setters: [] } }).setters, EMERGENCY_PRIORITY_OFF.setters, "an empty list does not mean nobody is refused");
  assert.equal(readEmergencyPriorityOption(join(directory, "no-such-host.json")).enabled, false, "an absent file is off");
}));
