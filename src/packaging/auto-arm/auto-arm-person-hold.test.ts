// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh
/**
 * HEY-305: THE ARM JOB MUST NOT ARM A PULL REQUEST A PERSON HOLDS. A dispatch can wait minutes for a runner (23:29:50 to 23:32:51 on #2603) and act on a pull request a person has drafted meanwhile, before the board's `hold:board`
 * label is on it. The job checks out no code, so the rule of `src/holds/person-hold.ts` is written in its `jq`: this file runs the step's own `run:` text, with `gh` replaced by a stub, against the same table of cases.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { BOARD } from "../../holds/person-hold.fixtures.ts";
import { armStep } from "./auto-arm-person-hold.test.support.ts";

test("HEY-305: the job's board accounts are the board's four Apps", () => {
  assert.deepEqual(armStep().env?.BOARD_ACCOUNTS?.split(" "), BOARD);
});
