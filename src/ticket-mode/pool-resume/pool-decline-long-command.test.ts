/** HEY-471: HEY-469's dialog, whose command was too long to keep its heading on the pane, is declined with advice and its agent kept. */
import assert from "node:assert/strict";
import { test } from "node:test";

import { boardLogOf } from "../board-log/board-log-capture.ts";
import { paneFixture } from "../fixtures/pane/pane-fixtures.ts";
import { herdrName } from "../pool/pool.ts";
import { poolFixture } from "../pool/pool-fixture.ts";
import { logOf } from "../queue/run-log.ts";

const KEY = "NBF-1";

async function blockedOnLongCommand() {
  const made = poolFixture({ keys: [KEY] });
  await made.pool.tick();
  made.status.set(herdrName(KEY), "blocked");
  made.herdr.screens.set("w1:p1", paneFixture("safety-parse-long-command"));
  const calls = (word: string): string[][] => made.herdr.calls.filter((arguments_) => arguments_.includes(word));
  return { ...made, run: () => made.entry(KEY), keys: () => calls("send-keys").map((arguments_) => arguments_.slice(-2)), prompts: () => calls("prompt") };
}

test("HEY-471: the dialog is answered esc alone, the agent is told why once, and it is kept with no card", async () => {
  const made = await blockedOnLongCommand();
  await made.pool.tick();
  assert.deepEqual(made.keys(), [["w1:p1", "esc"]]);
  assert.equal(made.prompts().length, 1);
  assert.ok(made.prompts()[0].join(" ").includes("write them with the Write or Edit tool or in a call of their own, then run the tests in another."));
  made.herdr.screens.set("w1:p1", "");
  made.status.set(herdrName(KEY), "working");
  for (let pass = 0; pass < 3; pass += 1) await made.pool.tick();
  assert.deepEqual(made.keys(), [["w1:p1", "esc"]]);
  assert.deepEqual([made.run().workspace, made.run().fallbacks, made.run().waiting], ["w1", undefined, false]);
  assert.equal(logOf(made.store.get(), KEY).some((event) => event.kind === "needs-you"), false);
});

test("HEY-471: a refused Esc is logged without an empty command", async () => {
  const made = await blockedOnLongCommand();
  const pool = made.restart({ herdrAsync: async (arguments_: string[]): Promise<string> => {
    if (arguments_.includes("send-keys")) throw Object.assign(new Error("herdr exited 1"), { stderr: "no such pane\n" });
    return made.herdr.run(arguments_);
  } });
  const lines = await boardLogOf(() => pool.tick());
  assert.ok(lines.some((line) => line.includes("its safety prompt on a command too long to show could not be declined")), lines.join("\n"));
});
