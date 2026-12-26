// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- the code host, the reviewer, herdr and the clock are all injected fakes; nothing is spawned
/** HEY-397: a review a usage limit cuts off is started again once, whole, with no continue. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import { createFakeReviewer } from "../../plugins/fakes/reviewer.ts";
import { loadSignals } from "../board-signals/store.ts";
import { poolFixture } from "../pool/pool-fixture.ts";
import { reviewerPostsAs } from "../pool/standoff/pool-standoff-fixture.ts";
import type { Outcome } from "../queue/queue-entries-and-outcomes.ts";
import { REVIEWER_LOGIN, reviewedRepositoriesOf, warmOrigins, realOriginRun } from "../reviewer-port/reviewer-port.ts";
import { decide } from "./decide.ts";

const HEAD = "h1";
const MINUTE = 60_000;
const START = Date.parse("2026-12-25T23:00:00Z");
const LIMITED = { output: "o", error: "You've hit your usage limit.", limited: true } as const;

async function board() {
  await reviewerPostsAs(REVIEWER_LOGIN);
  const clock = { now: START };
  const fixture = poolFixture({ keys: ["NBF-1"], now: () => clock.now, tickets: { reviewer: "atomic", drafts: false } });
  const repository = reviewedRepositoriesOf(fixture.settings.clones, await warmOrigins(fixture.settings.clones, realOriginRun)).find((each) => each.endsWith("/nbl-ui-netbox"))!;
  const host = createFakeCodeHost("worker-bot");
  const { url } = host.seedPull(repository, 11, { head: HEAD, settled: true, trust: "inside" });
  const reviewer = createFakeReviewer();
  await reviewer.load();
  const queue = fixture.store.get();
  const outcome = { kind: "ready-pr", prs: [{ repo: "nbl-ui-netbox", url }] } as Outcome;
  fixture.store.set({ ...queue, entries: [{ ...queue.entries[0], phase: "finished", finishedAt: 15, outcome }] });
  const pool = fixture.restart({ codeHost: host, reviewer });
  await pool.review(url, { restart: false });
  const lookAt = async (minute: number) => { clock.now = START + minute * MINUTE; await pool.recoverStalledReviewers(); };
  const signals = () => loadSignals(fixture.settings.stateDir).filter(({ kind }) => kind === "reviewer-stalled");
  return { reviewer, ref: { pr: url, head: HEAD }, lookAt, signals };
}

test("the first look at a limit message retires the reviewer and starts one more, with no continue, and none on later looks", async () => {
  const run = await board();
  const order: string[] = [];
  const { retire, start } = run.reviewer;
  Object.assign(run.reviewer, {
    retire: async (...commandArguments: Parameters<typeof retire>) => { order.push("retire"); return retire(...commandArguments); },
    start: async (...commandArguments: Parameters<typeof start>) => { order.push("start"); return start(...commandArguments); },
  });
  run.reviewer.progressing(run.ref, LIMITED);
  await run.lookAt(0);
  assert.deepEqual(order, ["retire", "start"]);
  run.reviewer.progressing(run.ref, { output: "new", error: null });
  for (let minute = 1; minute <= 30; minute += 1) await run.lookAt(minute);
  assert.deepEqual([order, run.reviewer.nudged], [["retire", "start"], []]);
});

test("a replacement that stops on a limit is reported and left", async () => {
  const run = await board();
  run.reviewer.progressing(run.ref, LIMITED);
  await run.lookAt(0);
  run.reviewer.progressing(run.ref, LIMITED);
  await run.lookAt(1);
  await run.lookAt(2);
  assert.equal(run.reviewer.retired.length, 1);
  assert.match(run.signals()[0]?.reason ?? "", /the replacement stopped on a usage limit/);
});

test("decide: a limited look on a head already replaced takes no action", () => {
  assert.equal(decide({ replacedAt: START }, LIMITED, START + MINUTE).action, "none");
  assert.equal(decide({}, LIMITED, START).action, "replace");
  assert.equal(decide({}, { output: "o", error: "You've hit your usage limit." }, START).action, "none", "without the mark it waits as any error does");
});
