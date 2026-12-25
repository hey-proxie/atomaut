// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- host files held in memory; no session file is read
import { test } from "node:test";
import assert from "node:assert/strict";
import { resolveProviders } from "../providers/providers.ts";
import { reviewLimitsReaderOf } from "./board-reader.ts";

const readerOf = (reviewer: Record<string, unknown>) => reviewLimitsReaderOf(resolveProviders({ tickets: { providers: { reviewer } } }).blocks.reviewer);

test("HEY-397: only a board whose reviewer is the enabled atomic one reads Codex's limits", () => {
  assert.equal(typeof readerOf({ provider: "atomic" }), "function");
  assert.equal(readerOf({ provider: "none" }), undefined);
  assert.equal(readerOf({ provider: "atomic", enabled: false }), undefined);
});

test("HEY-397: the boards of one setting share one reader, and so one kept answer", () => {
  assert.equal(readerOf({ provider: "atomic", fallbackEngine: "claude" }), readerOf({ provider: "atomic", fallbackEngine: " claude " }));
  assert.notEqual(readerOf({ provider: "atomic", fallbackEngine: "claude" }), readerOf({ provider: "atomic" }));
});
