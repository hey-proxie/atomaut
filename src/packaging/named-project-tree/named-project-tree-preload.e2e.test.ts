// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- runs `node --test` in temporary directories against a checkout made there; nothing here reaches `gh` or `herdr`
/**
 * HEY-76: a named checkout under `node --test` with the preload, which has no `globalSetup` and no teardown of rstest's. The rstest half, and why, is `named-project-tree.e2e.test.ts`.
 */
import { test } from "node:test";
import { canaryUnderNodeTest } from "../../lib/stand-ins/canary-run-fixture.ts";
import { assertCaught, assertRefused, assertServedAClone, LEAK, READER, shellNaming } from "./named-project-tree.test.support.ts";

test("under `node --test` with the preload, a named checkout is served as a clone of its committed tree", () => {
  const shell = shellNaming("node-reads");
  assertServedAClone(shell, canaryUnderNodeTest(shell, READER));
});

test("under `node --test` with the preload, a run that changes the named checkout's declaration fails and names it", () => {
  const shell = shellNaming("node-leaks");
  assertCaught(shell, canaryUnderNodeTest(shell, LEAK));
});

test("under `node --test` with the preload, a name that is no checkout fails the run before any test", () => {
  assertRefused("node-refused", canaryUnderNodeTest);
});
