// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- `gh` and `journalctl` are stubs on PATH under a scratch HOME; nothing here reaches the real one
/**
 * `repeatingLinesTick` IS WIRED INTO THE GATE: the one case of `repeating-lines.test.ts` that needs the real process.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { gateWithJournal, journal, NOT_RELEASED, run, UNDELIVERED } from "./repeating-lines.test.support.ts";

test("#2848: THE GATE AS A PROCESS wakes `orchestrator` with the two measured lines in the prompt, and stays silent about them at 29 ticks", () => {
  const live = gateWithJournal(journal(run(31, (i) => [NOT_RELEASED(2600 + i), UNDELIVERED(2600 + i)])));
  const offered = live.orders.filter((o) => o.cause === "repeating-log-line");
  assert.equal(offered.length, 1, live.ran.stderr);
  assert.equal(offered[0].session, "orchestrator");
  assert.match(offered[0].prompt, /NOT RELEASED decline of #2630/);
  assert.match(live.ran.stderr, /repeating-lines: >=31 ticks since/);
  const short = gateWithJournal(journal(run(29, (i) => [NOT_RELEASED(2600 + i), UNDELIVERED(2600 + i)])));
  assert.deepEqual(short.orders.filter((o) => o.cause === "repeating-log-line"), [], "the control: 29 ticks, same gate, same stubs");
});
