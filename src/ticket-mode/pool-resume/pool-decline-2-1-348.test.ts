// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- herdr, git, the tracker and the clock are injected fakes; nothing is spawned
/** HEY-139: a run blocked on the dangerous-rm prompt Claude Code 2.1.348 draws is declined and told to rewrite the command, and no card is raised until the board's declines are used up. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { boardLogOf } from "../board-log/board-log-capture.ts";
import { promptNote } from "../board-view/run-reason.ts";
import { paneFixture, type PaneFixture } from "../fixtures/pane/pane-fixtures.ts";
import { MAX_SAFETY_DECLINES } from "./pool-decline.ts";
import { poolFixture } from "../pool/pool-fixture.ts";
import { herdrName } from "../pool/pool.ts";
import { logOf } from "../queue/run-log.ts";

const KEY = "NBF-1";

/** NBF-1 started in workspace w1, its agent blocked on the captured pane `name`. */
async function blockedOn(name: PaneFixture) {
  const made = poolFixture({ keys: [KEY] });
  await made.pool.tick();
  made.status.set(herdrName(KEY), "blocked");
  made.herdr.screens.set("w1:p1", paneFixture(name));
  const calls = (word: string): string[][] => made.herdr.calls.filter((arguments_) => arguments_.includes(word));
  return { ...made, run: () => made.entry(KEY), keys: () => calls("send-keys"), prompts: () => calls("prompt") };
}

/** Each captured pane, with who the board's line says raised its prompt. */
const PANES = [
  { pane: "safety-rm-2-1-348", raisedBy: "A safety prompt was declined automatically: " },
  { pane: "safety-rm-2-1-348-subagent", raisedBy: "A safety prompt from the general-purpose subagent was declined automatically: " },
] as const;

for (const { pane, raisedBy } of PANES) {
  test(`HEY-139: ${pane} is answered esc and told to rewrite the command, with no card`, async () => {
    const made = await blockedOn(pane);
    await made.pool.tick();
    assert.deepEqual(made.keys().map((arguments_) => arguments_.slice(-2)), [["w1:p1", "esc"]]);
    assert.equal(made.prompts().length, 1, "one message");
    const message = made.prompts()[0].join(" ");
    for (const part of ["${VAR:?}", "possibly-empty variable path"]) assert.ok(message.includes(part), part);
    assert.deepEqual([made.run().declined?.count, made.run().waiting], [1, false]);
    assert.ok(promptNote(made.run())?.startsWith(raisedBy), promptNote(made.run()) ?? "no line");
    assert.equal(logOf(made.store.get(), KEY).some((event) => event.kind === "needs-you"), false, "no card");
  });
}

test("HEY-139: a background subagent's prompt still on screen on the next pass is not taken for an unknown dialog, and the agent is not replaced", async () => {
  const made = await blockedOn("safety-rm-2-1-348-subagent");
  const lines = await boardLogOf(async () => {
    await made.pool.tick();
    await made.pool.tick();
  });
  assert.equal(lines.some((line) => line.includes("cannot classify")), false);
  assert.deepEqual([made.run().workspace, made.run().fallbacks, made.run().declined?.count], ["w1", undefined, 2]);
});

test("HEY-139: the prompt is declined three times on a run, and the fourth raises the card with its first line", async () => {
  const made = await blockedOn("safety-rm-2-1-348-subagent");
  for (let pass = 0; pass < MAX_SAFETY_DECLINES; pass += 1) await made.pool.tick();
  assert.deepEqual([made.keys().length, made.run().waiting], [3, false]);
  await made.pool.tick();
  assert.deepEqual([made.keys().length, made.run().waiting, made.run().prompt], [3, true, "Do you want to proceed?"]);
});
