// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- pure: nothing is read or spawned
/** module: HEY-297 -- which paths hold no run: docs, markdown and tests */
import assert from "node:assert/strict";
import { testEach } from "../../lib/test-each.ts";
import { mergesWithoutHarm } from "./merges-without-harm.ts";

testEach("HEY-297: docs, markdown and tests merge without harm", [
  "docs/guide/services.md", "docs/gh-call-baseline.json", "docs/", "README.md", "src/ticket-mode/liaison/brief.md", "src/queue.test.ts", "ui/src/App.spec.tsx", "pkg/test_queue.py", "pkg/queue_test.py", "pkg/queue_test.go",
  "test/fixtures.ts", "ui/test/", "lab/tests/a.py", "src/__tests__/a.ts",
].map((name) => ({ name })), ({ name }) => assert.equal(mergesWithoutHarm(name), true));

testEach("HEY-297: every other path is contested", [
  "src/queue.ts", "src/", "src/test-host/test-host.ts", "src/testing/a.ts", "site/docs/index.astro", "lab/fixtures/a.json", "test", "src/attest.py", "src/latest_test.ts", "src/contest.py",
].map((name) => ({ name })), ({ name }) => assert.equal(mergesWithoutHarm(name), false));
