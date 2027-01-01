/** HEY-642: the offline walkthrough, from send-backs through the real runner and sandbox to a proposal that `publish` refuses. */
import assert from "node:assert/strict";
import { test } from "node:test";

import { walkthrough } from "../../../scripts/trials/improvement-walkthrough-program.ts";
import { NO_SANDBOX } from "../../ticket-eval/run/run.test.support.ts";

test("the walkthrough runs the chain on 1 case, marks every line simulated and cannot publish", { skip: NO_SANDBOX }, async () => {
  let printed = "";
  await walkthrough({ cases: 1, write: (text) => { printed += text; } });
  assert.ok(printed.trimEnd().split("\n").every((line) => line.startsWith("[simulated] ")), printed);
  assert.match(printed, /1\. send-back:acceptance/);
  assert.match(printed, /1 paired cases \(1 better, 0 worse/);
  assert.match(printed, /refused: not published: simulated/);
});
