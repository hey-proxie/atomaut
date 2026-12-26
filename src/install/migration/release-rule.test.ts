// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- a pure function over lists
import { test } from "node:test";
import assert from "node:assert/strict";
import { releaseRuleFailures } from "./release-rule.ts";
import type { ReleaseFacts } from "./release-rule.types.ts";

const judged = (facts: Partial<ReleaseFacts>) => releaseRuleFailures({ previous: "v2.0.0", previousKeys: ["a", "b"], currentKeys: ["a", "b"], migrations: [], ...facts });
const renaming = [{ to: 3, readableFrom: "v2.0.0", removes: [{ from: "b", to: "c" }] }];

test("an added key is fine", () => {
  assert.deepEqual(judged({ currentKeys: ["a", "b", "c"] }), []);
});

test("a removed key fails, naming the key, the release and the ADR", () => {
  const [failure = "", ...rest] = judged({ currentKeys: ["a"] });
  assert.match(failure, /^b, which v2\.0\.0 knows, is gone.*0032/);
  assert.deepEqual(rest, []);
});

test("a rename in one release fails: the previous release does not know the new key", () => {
  assert.equal(judged({ currentKeys: ["a", "c"], migrations: renaming }).length, 1);
});

test("a rename over two releases is fine: the previous release reads both", () => {
  assert.deepEqual(judged({ previousKeys: ["a", "b", "c"], currentKeys: ["a", "c"], migrations: renaming }), []);
});

test("a migration whose new form the previous release cannot read fails", () => {
  const [failure = ""] = judged({ migrations: [{ to: 3, readableFrom: "v2.1.0", removes: [] }] });
  assert.match(failure, /migration 3 needs v2\.1\.0.*0032/);
});
