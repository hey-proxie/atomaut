import assert from "node:assert/strict";
import { test } from "node:test";

import { withoutKeys } from "./without-keys.ts";
import type { ShapeWithLabel } from "./without-keys.types.ts";

test("the copy has every key of the record except the ones named", () => {
  assert.deepEqual(withoutKeys({ a: 1, b: 2, c: 3 }, "a", "c"), { b: 2 });
});

test("the record itself keeps every key", () => {
  const record = { a: 1, b: 2 };
  withoutKeys(record, "a");
  assert.deepEqual(record, { a: 1, b: 2 });
});

test("a copy with no keys named is equal to the record but is a new object", () => {
  const record = { a: 1 };
  const copy = withoutKeys(record);
  assert.deepEqual(copy, record);
  assert.notEqual(copy, record);
});

const unlabelled = (shape: ShapeWithLabel) => withoutKeys(shape, "label");

test("a copy of a member of a union is still that member, so its discriminant narrows it and `copy.side` typechecks", () => {
  const copy = unlabelled({ kind: "square", side: 2, label: "s" });
  const side: number | undefined = copy.kind === "square" ? copy.side : undefined;
  assert.equal(side, 2);
  assert.deepEqual(copy, { kind: "square", side: 2 });
});
