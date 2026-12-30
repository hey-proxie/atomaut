/** The case of `decision-declaration.test.ts` that runs the real command. */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { temporaryDirectory } from "../lib/temporary-fixture.ts";
import { EXIT } from "../prompt-session/exit-codes.ts";
import { attributed } from "../prompt-session/sender-identity.ts";
import { DECISION_FLAG, FYI_FLAG } from "../prompt-session/stance-declaration.ts";
import { readHandoffs } from "../ticket-mode/seat-prompt/handoff-queue.ts";

test("END TO END: the real command records --decision on the queue and strips it from the text", () => {
  const directory = temporaryDirectory("decision-declaration-");
  const run = (...arguments_: string[]) => spawnSync(process.execPath,
    [fileURLToPath(new URL("../sessions/prompt-session.ts", import.meta.url)),
      `--ledger=${join(directory, "wake-ledger")}`, ...arguments_],
    { encoding: "utf8", env: { ...process.env, PATH: directory }, timeout: 30_000 });
  const asked = run("liaison", "Ratify", "64", "KiB?", DECISION_FLAG);
  const fyi = run("liaison", "Completion", "report", "on", "#1");
  assert.equal(asked.status, EXIT.QUEUED, asked.stderr);
  assert.equal(fyi.status, EXIT.QUEUED, fyi.stderr);
  const queued = readHandoffs(join(directory, "prompt-session-handoffs"));
  assert.deepEqual(queued.map((h) => [h.prompt, h.decision]),
    [[attributed("Ratify 64 KiB?", null), true], [attributed("Completion report on #1", null), false]],
    "the flag reached the entry, and the text is what the author typed without it (behind the asker "
    + "line, #2344 -- herdr is absent here, so the sender is unknown)");
  assert.equal(run("ceo", "x", DECISION_FLAG, FYI_FLAG).status, EXIT.REFUSED);
});

test("END TO END: the real command refuses an order to a seat nothing delivers a queue to, prints it back and writes no queue", () => {
  const directory = temporaryDirectory("decision-declaration-refused-");
  const { status, stderr } = spawnSync(process.execPath,
    [fileURLToPath(new URL("../sessions/prompt-session.ts", import.meta.url)),
      `--ledger=${join(directory, "wake-ledger")}`, "ceo", "Ratify", "64", "KiB?", DECISION_FLAG],
    { encoding: "utf8", env: { ...process.env, PATH: directory }, timeout: 30_000 });
  assert.equal(status, EXIT.REFUSED, stderr);
  assert.match(stderr, /^NOT PROMPTED, AND NOT QUEUED: [^\n]*THIS ORDER WAS NOT SENT\.[^\n]*run it again when "ceo" is between tasks/);
  assert.match(stderr, /\nRatify 64 KiB\?\n/);
  assert.equal(existsSync(join(directory, "prompt-session-handoffs")), false);
});
