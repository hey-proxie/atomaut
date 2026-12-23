/**
 * no-token: none -- the ledger's text is written here and read back: no `gh` starts and nothing reaches the network or any account's config.
 * A baseline is a floor, so another window's baseline between a line and its own window's next reading does not take the line.
 */

import { test } from "node:test";
import { parseLedger } from "./parse-ledger.ts";
import { settle } from "./settle-points.ts";
import assert from "node:assert/strict";

test("#1482: a counter-less line between two readings of ONE reset window is shared out between them, with another window's readings in between", () => {
  const COUNTED = (time: string, used: number, reset: number) => [time, "app:scheduler", "graphql", "", "0", "api graphql", "-", "/usr/bin/node /x/src/work-gate.ts", "-", "-", String(used), String(reset)].join("\t");
  const PR_LIST = (time: string) => [time, "app:scheduler", "graphql?", "", "0", "pr list", "-", "/usr/bin/node /x/src/work-gate.ts", "-", "-", "-", "-"].join("\t");
  const entries = parseLedger([
    COUNTED("2026-10-13T20:00:00Z", 100, 1791925000),
    COUNTED("2026-10-13T20:00:30Z", 500, 1791928600),
    PR_LIST("2026-10-13T20:01:00Z"),
    COUNTED("2026-10-13T20:01:30Z", 104, 1791925000),
    COUNTED("2026-10-13T20:02:00Z", 530, 1791928600),
  ].join("\n"));
  const settled = settle(entries);
  assert.deepEqual(settled.map((e) => e.cost), [null, null, 2, 2, 30],
    "A's 4 points are shared between the `pr list` and the reading that closed the gap; B's 30 are its own reading's, the only call in its gap; the two baselines stay floors");
  assert.deepEqual(settled.map((e) => e.settled), [undefined, undefined, "shared", "shared", "read"]);
});

test("#1482: another window's BASELINE between a counter-less line and the next reading of its own window does not clear the line's share (agent-org#1500 review)", () => {
  const COUNTED = (time: string, used: number, reset: number) => [time, "app:scheduler", "graphql", "", "0", "api graphql", "-", "/usr/bin/node /x/src/work-gate.ts", "-", "-", String(used), String(reset)].join("\t");
  const PR_LIST = (time: string) => [time, "app:scheduler", "graphql?", "", "0", "pr list", "-", "/usr/bin/node /x/src/work-gate.ts", "-", "-", "-", "-"].join("\t");
  const entries = parseLedger([
    COUNTED("2026-10-13T20:00:00Z", 100, 1791925000),
    PR_LIST("2026-10-13T20:00:30Z"),
    COUNTED("2026-10-13T20:00:45Z", 500, 1791928600),
    COUNTED("2026-10-13T20:01:00Z", 104, 1791925000),
    COUNTED("2026-10-13T20:02:00Z", 530, 1791928600),
  ].join("\n"));
  const settled = settle(entries);
  assert.deepEqual(settled.map((e) => e.cost), [null, 2, null, 2, 30]);
  assert.deepEqual(settled.map((e) => e.settled), [undefined, "shared", undefined, "shared", "read"]);
});
