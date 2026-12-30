import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { isRepeatCrash } from "./boot-detection.ts";
import { recover } from "./recovery.ts";
import { agent, fixture, ports } from "./recovery-fixture.test.support.ts";

test("recover on an unclean boot restores, resumes with role flags, closes reviewers, resets failed units and announces once", async () => {
  const { clone } = fixture();
  writeFileSync(join(clone, "project.json"), "");
  const { deps, calls, said } = ports({ checkouts: [clone], unclean: true, agents: [agent("ceo"), agent("worker-7"), agent("reviewer-3", { agent_session: { agent: "codex", value: "z" } })] });
  const report = await recover(deps);
  assert.deepEqual(report.restored, ["clone:project.json"]);
  assert.deepEqual(calls.map((c) => c.slice(0, 2).join(" ")), ["pane run", "pane run", "pane close", "reset-failed"]);
  assert.match(calls[0][3], /--seat-flags$/);
  assert.match(calls[1][3], /--worker-flags$/);
  assert.match(calls[0][3], /^ATOMAUT_HOST=\/fixture\/host\.json claude --resume /);
  assert.equal(said.length, 1);
  assert.match(said[0], /Restored 1 truncated/);
});

test("recover on a clean boot does nothing, even with a truncated file and a dead pane present (the twin of the case above)", async () => {
  const { clone } = fixture();
  writeFileSync(join(clone, "project.json"), "");
  const { deps, calls, said } = ports({ checkouts: [clone], unclean: false, agents: [agent("ceo")] });
  const report = await recover(deps);
  assert.deepEqual(calls, []);
  assert.deepEqual(said, []);
  assert.equal(report.detection.unclean, false);
  assert.equal(readFileSync(join(clone, "project.json"), "utf8"), "");
});

test("a second hard crash inside seven days wakes ceo; a first one, or two a month apart, does not", async () => {
  const DAY = 86_400_000;
  assert.equal(isRepeatCrash([0, 3 * DAY], 4 * DAY), true);
  assert.equal(isRepeatCrash([0, 30 * DAY], 31 * DAY), false);
  assert.equal(isRepeatCrash([30 * DAY], 31 * DAY), false);
  const { clone } = fixture();
  const first = ports({ checkouts: [clone], unclean: true });
  first.deps.readSeen = () => [{ id: "1790893277", at: 1_000_000 - 4 * DAY }];
  await recover(first.deps);
  assert.equal(first.woke.length, 1);
  const lone = ports({ checkouts: [clone], unclean: true });
  await recover(lone.deps);
  assert.equal(lone.woke.length, 0);
});
