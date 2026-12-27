/** The case of `decision-declaration.test.ts` that runs the real command. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { temporaryDirectory } from "../lib/temporary-fixture.ts";
import { DECISION_FLAG, FYI_FLAG, EXIT, attributed } from "../sessions/prompt-session-program.ts";
import { readHandoffs } from "../ticket-mode/seat-prompt/handoff-queue.ts";

test("END TO END: the real command records --decision on the queue and strips it from the text", () => {
  const directory = temporaryDirectory("decision-declaration-");
  const run = (...arguments_: string[]) => spawnSync(process.execPath,
    [fileURLToPath(new URL("../sessions/prompt-session.ts", import.meta.url)),
      `--ledger=${join(directory, "wake-ledger")}`, ...arguments_],
    { encoding: "utf8", env: { ...process.env, PATH: directory }, timeout: 30_000 });
  const asked = run("ceo", "Ratify", "64", "KiB?", DECISION_FLAG);
  const fyi = run("ceo", "Completion", "report", "on", "#1");
  assert.equal(asked.status, EXIT.QUEUED, asked.stderr);
  assert.equal(fyi.status, EXIT.QUEUED, fyi.stderr);
  const queued = readHandoffs(join(directory, "prompt-session-handoffs"));
  assert.deepEqual(queued.map((h) => [h.prompt, h.decision]),
    [[attributed("Ratify 64 KiB?", null), true], [attributed("Completion report on #1", null), false]],
    "the flag reached the entry, and the text is what the author typed without it (behind the asker "
    + "line, #2344 -- herdr is absent here, so the sender is unknown)");
  assert.equal(run("ceo", "x", DECISION_FLAG, FYI_FLAG).status, EXIT.REFUSED);
});
