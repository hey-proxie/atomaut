/**
 * `claimStallsWithFacts` runs the stall tick over the open rows, and `withClosedClaims` adds a closed row's release beside them.
 * Both say on stderr, which the test captures to count the once-line.
 */
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";

import type { RefFact } from "../holds/wait-condition.types.ts";
import { SHADOW_COPY_MARKER, SHADOW_STATE_DIR_ENV } from "../host/host-config.ts";

/**
 * The gate's modules bind the state directory when they are first imported, so they are imported below, after it is set.
 * A static import would bind the real directory first, because imports are hoisted above this code.
 */
const STATE = mkdtempSync(join(tmpdir(), "claim-stall-1463-"));
after(() => rmSync(STATE, { recursive: true, force: true }));
writeFileSync(join(STATE, SHADOW_COPY_MARKER), "");
process.env[SHADOW_STATE_DIR_ENV] = STATE;
const { unmetWaitingFor } = await import("../claim-stall/stall-causes-and-claim-readings.ts");

const fact = (state: RefFact["state"]): RefFact => ({ state, labels: [], resolvedAt: null, changedAt: null });
const body = (line: string) => `## What\n\nx\n\n${line}\n`;

test("an open referenced item makes the line unmet, and the same line is met once it merged or closed", () => {
  assert.equal(unmetWaitingFor(body("Waiting-for: merged #1055"), "a11ign/agent-org", () => fact("open")), "merged #1055");
  assert.equal(unmetWaitingFor(body("Waiting-for: merged #1055"), "a11ign/agent-org", () => fact("merged")), null);
  assert.equal(unmetWaitingFor(body("Waiting-for: closed #1055"), "a11ign/agent-org", () => fact("closed")), null);
});

test("an unknown condition is not unmet: an unread reference, `manual`, a line outside the grammar and no line at all", () => {
  assert.equal(unmetWaitingFor(body("Waiting-for: merged #1055"), "a11ign/agent-org", () => null), null);
  assert.equal(unmetWaitingFor(body("Waiting-for: manual"), "a11ign/agent-org", () => fact("open")), null);
  assert.equal(unmetWaitingFor(body("Waiting-for: soon"), "a11ign/agent-org", () => fact("open")), null);
  assert.equal(unmetWaitingFor(body("nothing here"), "a11ign/agent-org", () => fact("open")), null);
  assert.equal(unmetWaitingFor(null, "a11ign/agent-org", () => fact("open")), null);
});

test("a bare `#n` is read in the row's tracker and a qualified one in its own repository", () => {
  const seen: string[] = [];
  unmetWaitingFor(body("Waiting-for: merged #1055\nWaiting-for: closed a11ign/a11ign#5156"), "a11ign/agent-org", (ref) => { seen.push(`${ref.repo}#${ref.number}`); return fact("merged"); });
  assert.deepEqual(seen, ["a11ign/agent-org#1055", "a11ign/a11ign#5156"]);
});
