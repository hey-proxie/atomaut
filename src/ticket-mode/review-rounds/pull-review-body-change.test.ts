// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- the code host, the reviewer, herdr and the clock are all injected fakes; nothing is spawned
/** module: HEY-363 -- a head with requested changes whose pull request body changed is reviewed again with no new commit */
import assert from "node:assert/strict";
import { test } from "node:test";
import { EDITED, queuedBoard, rules } from "../pool/standoff/body-change-fixture.ts";
import { HEAD } from "../pull-routes/pull-review-route-fixture.ts";
import { reviewVerdict } from "../reviewer-port/reviewer-port.ts";

const ALREADY = (url: string): string => `already reviewed at ${HEAD}: changes requested, so nothing is started for ${url}`;

test("HEY-363: an unchanged body, or one changed only in spacing, starts nothing and answers as before", async () => {
  const run = await queuedBoard();
  const [, answer] = await run.ask({ restart: true });
  assert.equal(answer.said, ALREADY(run.url));
  run.pull.body = "\nCloses NBF-1\n\n\n";
  const [, again] = await run.ask({ restart: true });
  assert.equal(again.said, ALREADY(run.url));
  assert.deepEqual([run.reviewer.started.length, run.reviewer.retired], [1, []]);
});

test("HEY-363: an ask without restart says that the body changed", async () => {
  const run = await queuedBoard();
  run.pull.body = EDITED;
  const [, answer] = await run.ask();
  assert.equal(answer.said, `${ALREADY(run.url)}; the pull request's body changed since: restart: true starts a re-review that reads it`);
  assert.equal(run.reviewer.started.length, 1);
});

test("HEY-363: restart starts one re-review of the same head, told the changed lines, while the run's round is queued", async () => {
  const run = await queuedBoard();
  run.pull.body = EDITED;
  await run.ask({ restart: true });
  assert.deepEqual(run.reviewer.started.map(({ head }) => head), [HEAD, HEAD]);
  const rereview = run.reviewer.briefs.at(-1)?.rereview;
  assert.deepEqual(rereview?.body?.filter(({ kind }) => kind === "added").map(({ text }) => text), ["## After merge: how and by whom", "The next step reads the log."]);
  assert.notEqual(rereview?.askedDecision, true, "a block's re-review, which corrects the standing review");

  run.reviewer.wrote(run.ref, null);
  await run.reviewer.close(run.ref);
  await run.ask({ restart: true });
  assert.equal(run.reviewer.started.length, 2, "the same body starts nothing again");
  rules(run, "APPROVED", 200);
  assert.equal(reviewVerdict(run.pull.reviews, HEAD), "convinced");
  const [, answer] = await run.ask();
  assert.equal(answer.said, `already reviewed at ${HEAD}: approved, so nothing is started for ${run.url}`);
});
