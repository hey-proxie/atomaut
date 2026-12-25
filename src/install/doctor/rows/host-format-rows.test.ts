// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the doctor over the fake machine; no disk, program or network
import { test } from "node:test";
import assert from "node:assert/strict";
import { deps } from "../fake-machine-fixture.ts";
import { hostFormatChecks } from "./host-format-rows.ts";

const rowsOf = (text: string) => hostFormatChecks(deps({ readFile: () => text })).map(({ ok, warning, detail }) => [ok, warning === true, detail]);

test("passes this version's number, and a lower one, saying the next update moves it", () => {
  assert.deepEqual(rowsOf("{\"formatVersion\":2}"), [[true, false, "format 2"]]);
  assert.deepEqual(rowsOf("{}"), [[true, false, "format 1: the next update moves it to 2"]]);
});

test("warns on a higher number", () => {
  assert.deepEqual(rowsOf("{\"formatVersion\":3}"), [[true, true, "written by a newer version (format 3, this version knows 2)"]]);
});

test("fails a value that is no format number, and has no row for a file that cannot be parsed", () => {
  assert.equal(rowsOf("{\"formatVersion\":\"2\"}")[0]?.[0], false);
  assert.deepEqual(rowsOf("{ nope"), []);
});
