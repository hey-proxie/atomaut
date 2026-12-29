import assert from "node:assert/strict";
import { test } from "node:test";

import type { Greeter } from "./has-features.test.types.ts";
import { hasFeatures } from "./has-features.ts";

const quiet: Greeter = { name: "quiet" };
const polite: Greeter = { name: "polite", greet: () => "hello" };

test("a plugin offers a feature only when it has it", () => {
  assert.equal(hasFeatures(quiet, "greet"), false);
  assert.equal(hasFeatures(polite, "greet"), true);
});

test("a plugin that lacks one of the features asked for does not offer them", () => {
  assert.equal(hasFeatures(polite, "greet", "leave"), false);
});

test("a feature a plugin offers can be called with no further check", () => {
  assert.equal(hasFeatures(polite, "greet") ? polite.greet() : "nothing", "hello");
});
