/** The `node` binaries that a unit's `Exec*` lines name, which `missing-program-findings.ts` checks are installed. */
import assert from "node:assert/strict";
import { test } from "node:test";

import { unitNodeBinaries } from "./node-strips-types.ts";

test("unitNodeBinaries reads node from any Exec line, expands %h, and leaves bash and pnpm to the PATH node", () => {
  const found = unitNodeBinaries([{ name: "x.service", text: [
    "[Service]", "ExecStartPre=-%h/.local/bin/node src/update.ts", "ExecStart=/usr/bin/bash host/run.sh", "ExecStart=%h/.local/bin/pnpm run messaging:listen", "ExecStart=/usr/bin/node --import tsx src/x.ts"].join("\n") }], "/home/agent");
  assert.deepEqual(found.map((f) => f.binary).toSorted((a, b) => (a < b ? -1 : Number(a > b))), ["/home/agent/.local/bin/node", "/usr/bin/node"]);
});
