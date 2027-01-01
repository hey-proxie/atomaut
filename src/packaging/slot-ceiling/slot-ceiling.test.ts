import assert from "node:assert/strict";
import { test } from "node:test";

import { needsProc } from "../../lib/test-runs/needs-proc.ts";
import { procText, untilGone } from "./slot-ceiling.test.support.ts";

test("HEY-665: a wait for a process to be gone that runs out says the process's stat line and command line", { skip: needsProc() }, async () => {
  await assert.rejects(untilGone("this process to be gone", process.pid, 30), (error: Error) => {
    const stat = procText(process.pid, "stat");
    const name = stat.slice(0, stat.lastIndexOf(")") + 1);
    assert.ok(error.message.startsWith("timed out waiting for this process to be gone; "), error.message);
    assert.ok(error.message.includes(`stat: ${name}`), error.message);
    assert.ok(error.message.includes(`command line: ${process.execPath}`), error.message);
    return true;
  });
});
