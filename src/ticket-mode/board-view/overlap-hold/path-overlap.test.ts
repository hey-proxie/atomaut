import assert from "node:assert/strict";
import { test } from "node:test";

import { doesPathsOverlap } from "./path-overlap.ts";

test("A11-82: paths overlap only in one repository: equal, or a directory that holds the other; sibling directories and other repositories do not", () => {
  assert.equal(doesPathsOverlap("agent-org:src/ticket-mode/pool/pool.ts", "agent-org:src/ticket-mode/pool/pool.ts"), true);
  const cases: [string, string, boolean, string?][] = [
    ["agent-org:src/ticket-mode/", "agent-org:src/ticket-mode/pool/pool.ts", true, "a directory holds its file"],
    ["agent-org:src/ticket-mode/pool/pool.ts", "agent-org:src/", true, "the directory holds the file on either side"],
    ["agent-org:src/", "agent-org:src/ticket-mode/", true, "one directory inside another"],
    ["agent-org:src/ticket-mode/", "agent-org:src/ticket-port/", false, "sibling directories"],
    ["agent-org:src/ticket-mode/pool", "agent-org:src/ticket-mode/pool/pool.ts", false, "a name is not a prefix of another"],
    ["agent-org:src/ticket-mode/pool/pool.ts", "agent-org:src/ticket-mode/pool/pool.ts/", false, "a file is not a directory"],
    ["agent-org:src/a.ts", "nbl-ui-netbox:src/a.ts", false, "different repositories never overlap"],
    ["agent-org:src/ticket-mode/pool/pool.ts", "nbl-ui-netbox:src/ticket-mode/pool/pool.ts", false, "and only that repository"],
  ];
  for (const [a, b, overlap, why] of cases) assert.equal(doesPathsOverlap(a, b), overlap, why);
});
