import assert from "node:assert/strict";
import { test } from "node:test";

import type { RowsHelpers } from "../../../src/plugins/contracts/code-host-rows/record-shapes.types.ts";
import { rowsReadHelpers } from "../../../src/plugins/handed-to-plugins/rows-light-helpers.ts";
import { createRows } from "./index.ts";
import { recording } from "./recording-run.test.support.ts";

const rows = () => createRows(() => rowsReadHelpers() as unknown as RowsHelpers);
const open = (answer: string) => rows().openRowsOf({ limit: 500, fields: "number", run: recording(answer).run });

test("agent-org#1624: an answer that is not a list throws, naming the answer", () => {
  for (const answer of ["null", "{}", "{\"message\":\"Not Found\"}", "\"text\""]) {
    assert.throws(() => open(answer), new Error(`the answer was not a list: ${JSON.stringify(answer)}`), `thrown for ${answer}`);
  }
  const long = `{"message":"${"x".repeat(200)}"}`;
  const expected = `the answer was not a list: ${JSON.stringify(long.slice(0, 120))}`;
  assert.throws(() => open(long), new Error(expected));
});

test("agent-org#1624 RED CONTROL: a list answer is returned", () => {
  assert.deepEqual(open("[]"), []);
  assert.deepEqual(open('[{"number":4}]'), [{ number: 4 }]);
});
