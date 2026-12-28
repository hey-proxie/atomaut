/**
 * agent-org#1187: `holds.recheck` IS WIRED TO ITS FLAG, AND THE FLAG HAS A SWITCH.
 *
 * THE DEFECT (agent-org#1165, shipped OFF): `sharedFileOrders` takes `{ recheck }`, defaulting to OFF, and nothing passed it. `perPullRequestOrders` called
 * `sharedFileOrders(prs)` and `decide` called `perPullRequestOrders` with a clock, so the re-check could not be turned on by anyone, and the flag was in no
 * registry, so `machinery:flag on holds.recheck` was refused as "not a flag any module reads" and the digest listed it as `flag-without-a-switch`.
 *
 * THE FIXTURE is #1165's own hold (#149 held behind #148 on a file #148 has since dropped), because it is the one case where the flag changes the output: every
 * "off" below is read against the same call that, with the flag on, says something.
 *
 * WHAT EACH TEST SEES, because "the option is passed" proved nothing in #1165 (the option existed and nothing passed it):
 *   (1) `perPullRequestOrders` passes `recheck` to `sharedFileOrders`: ON orders the release, OFF and every older way of calling it (a bare clock, no clock) do not;
 *   (2) `decide` passes the flag's reading to it, and the reading ITSELF comes from the state directory when the caller passes none -- through a child process,
 *       because `decide` has no state-directory parameter and a child with `A11IGN_SHADOW_STATE_DIR` is how the shadow runner gives it one;
 *   (3) `machinery:flag on|off holds.recheck` is what writes that state, so the switch and the reader are one record.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { main as machineryFlag } from "../flags/machinery-flag.ts";
import { temporaryDirectory } from "../lib/temporary-fixture.ts";
import { RECHECK_FLAG } from "./shared-file-orders.ts";

const NOW = Date.parse("2026-10-12T12:00:00Z");
const SESSION = "worker-agent-org-1187";
const quiet = () => undefined;
test("(3) `machinery:flag on holds.recheck` is accepted: the flag is in the registry the command checks, and `list` names it", () => {
  const directory = temporaryDirectory("recheck-flag-switch-");
  const out: string[] = [];
  const error: string[] = [];
  const code = machineryFlag(["list"], { dir: directory, now: NOW, out: (text) => { out.push(text); }, err: (text) => { error.push(text); } });
  assert.equal(code, 0, error.join(""));
  assert.match(out.join(""), new RegExp(`^${RECHECK_FLAG.replace(".", String.raw`\.`)}  OFF$`, "m"), "listed as a flag a module reads (no `(no module reads it)`), and OFF");
  assert.equal(machineryFlag(["on", RECHECK_FLAG, `--session=${SESSION}`], { dir: directory, now: NOW, out: quiet, err: (text) => { error.push(text); } }), 0, error.join(""));
});
