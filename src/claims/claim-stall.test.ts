// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- no `gh` is reached; the referenced item's state is a fixture
/**
 * `claimStallsWithFacts` runs the stall tick over the open rows, and `withClosedClaims` adds a closed row's release beside them.
 * Both say on stderr, which the test captures to count the once-line.
 */
import { after, test } from "node:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SHADOW_COPY_MARKER, SHADOW_STATE_DIR_ENV } from "../host/host-config.ts";
import type { Restore } from "./claim-stall.types.ts";
import type { RefFact } from "../holds/wait-condition.types.ts";
import assert from "node:assert/strict";

/**
 * The gate's modules bind the state directory when they are first imported, so they are imported below, after it is set.
 * A static import would bind the real directory first, because imports are hoisted above this code.
 */
const STATE = mkdtempSync(join(tmpdir(), "claim-stall-1463-"));
after(() => rmSync(STATE, { recursive: true, force: true }));
writeFileSync(join(STATE, SHADOW_COPY_MARKER), "");
process.env[SHADOW_STATE_DIR_ENV] = STATE;
const { unmetWaitingFor } = await import("../claim-stall/stall-causes-and-claim-readings.ts");
const { closedClaimsNow } = await import("../work-gate/claim-stall-tick.ts");
const { claimStallsWithFacts, withClosedClaims } = await import("../work-gate/tick.ts");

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

function releasesOnThreeTicks(closed: object, said: string[]): (string | undefined)[][] {
  const restore = captureStderrInto(said);
  try {
    return [1, 2, 3].map(() => withClosedClaims(claimStallsWithFacts([], [], { prs: [], otherScopes: [] as never }), closed as never).claimStalls.map((order) => order.release?.why));
  } finally {
    restore();
  }
}

function captureStderrInto(said: string[]): Restore {
  const write = process.stderr.write;
  process.stderr.write = ((chunk: string) => { said.push(chunk); return true; }) as typeof process.stderr.write;
  return () => { process.stderr.write = write; };
}

test("#1463 POSITIVE CONTROL, through the gate's own tick: a closed row whose OWN pull request closed it is released on each of three ticks, and said ONCE", () => {
  const row = { number: 1325, labels: ["in-progress", "started", "session:worker-agent-org-1325"].map((name) => ({ name })), comments: [],
    closedByPullRequestsReferences: [{ number: 1378, headRefName: "agent/pr-follow-ups-go-agent-org-1325", title: "x" }] };
  const closed = { rows: [row], agents: [{ label: "worker-agent-org-1325", status: "unknown" }] };
  const said: string[] = [];
  const releases = releasesOnThreeTicks(closed, said);
  assert.deepEqual(releases, [["closed"], ["closed"], ["closed"]], "the claim is released on every tick it is still on the row");
  assert.equal(said.filter((line) => /closed by its own pull request \(#1378\)/.test(line)).length, 1, "the own-pull-request line is said once, not once per tick");
});

test("#1463 the once-memory alone: a closed row whose OWN pull request closed it is released, and the line is said ONCE per stand: three ticks with the same memory", () => {
  const memory = new Map<string, Record<string, string>>();
  const read = (path: string): Record<string, string> => memory.get(path) ?? {};
  const write = (path: string, lines: Record<string, string>) => { memory.set(path, lines); };
  const lines: string[] = [];
  const row = { number: 1325, labels: ["in-progress", "started", "session:worker-agent-org-1325"].map((name) => ({ name })), comments: [],
    closedByPullRequestsReferences: [{ number: 1378, headRefName: "agent/pr-follow-ups-go-agent-org-1325", title: "x" }] };
  const tick = () => closedClaimsNow({ rows: [row], agents: [{ label: "worker-agent-org-1325", status: "unknown" }] },
    { repo: "/repo", trackerRepo: "a11ign/agent-org", isInstance: (session) => session.startsWith("worker-"), log: (line) => { lines.push(line); },
      stateDir: "/state", read, write });
  const orders = [tick(), tick(), tick()];
  assert.deepEqual(orders.map((o) => o.map((order) => order.release?.why)), [["closed"], ["closed"], ["closed"]], "the claim is released on every tick it is still on the row");
  const said = lines.filter((line) => /closed by its own pull request \(#1378\)/.test(line));
  assert.equal(said.length, 1, "the own-pull-request line is said once, not once per tick");
});
