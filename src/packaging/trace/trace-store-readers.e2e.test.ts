// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- a store this file writes; nothing reaches the network
/** `trace.ts` starts as a program; what its store commands answer is `trace-store-readers.test.ts`'s. */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";

test("run as a program, `trace.ts duplicates` exits 1 above zero", () => {
  const store = join(temporaryDirectory("trace-program-"), "events.ndjson");
  writeFileSync(store, `${JSON.stringify({ id: "a" })}\n${JSON.stringify({ id: "a" })}\n`);
  const ran = spawnSync(process.execPath, [fileURLToPath(new URL("../../commands/trace/trace-cli.ts", import.meta.url)), "duplicates", "--store", store], { encoding: "utf8" });
  assert.equal(ran.status, 1, ran.stderr);
  assert.match(ran.stdout, /^duplicate ids: 1 \(1 extra lines\)$/m);
});
