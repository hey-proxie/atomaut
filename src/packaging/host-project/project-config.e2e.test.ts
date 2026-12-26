// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- reads the tool's `src` and asks real git for the base it merges into; nothing reaches `gh` or a remote
/**
 * The non-test files of the tool's `src` that still carry the repository's name literally are a RATCHET against the base the change merges
 * into (#3232, `lib/test-runs/pin-ratchet.ts`): each is a surface a later row of #69 moves, so a file this change ADDS to them must be declared with
 * its reason, and a file that stops carrying it passes. It judges the real tree against real git, so it is not a unit test.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { judgePin, type Declaration } from "../../lib/test-runs/pin-ratchet.ts";
import { TOOL_ROOT } from "../tool-copy/copied-tool-fixture.ts";
import { filesCarryingTheLiteral } from "./project-config.test.support.ts";

/**
 * Each is a surface a later row of #69 moves. A file that joins them is declared HERE, beside its reason. Since #1607 the tool's own source
 * names the repository only in row references: the files below are fixtures that only tests import (`no-project-names.e2e.test.ts` holds that).
 */
const DECLARED_CARRIERS: Declaration[] = [
  { name: "messaging/core-fixture.ts", reason: "a fixture the core tests share: the request key they expect is built from the repository's name" },
  { name: "messaging/replies/reply-cli-fixture.ts", reason: "a fixture the reply command's tests share: the host project it writes names its repository" },
  { name: "messaging/replies/reply-fixture.ts", reason: "a fixture the reply tests share: the stand-in answers name the repository they are about" },
  { name: "messaging/sources/requests-fixture.ts", reason: "a fixture the request tests share: the stand-in rows are the repository's" },
  { name: "packaging/door-stale-head/stale-head-cases-fixture.ts", reason: "a fixture the door's stale-head tests share: one mutant puts back the literal the door used to carry, so a door that falls back to it is caught" },
  { name: "packaging/row-file/row-file-fixture.ts", reason: "a fixture the row-file tests share: the rows they file are the repository's" },
  { name: "trace/aggregate/aggregate-fixture.ts", reason: "a fixture the aggregate tests share: the pull requests they read are the repository's" },
  { name: "trace/trace-fixture.ts", reason: "a fixture the trace tests share: the pull requests they read are the repository's" },
  { name: "packaging/row-file/row-file-fixture.ts", reason: "a fixture the row-file tests share: the rows they file are the repository's" },
];

test("a file that newly carries the literal is DECLARED with a reason, against the base this change merges into", () => {
  const carriers = filesCarryingTheLiteral(join(TOOL_ROOT, "src"));
  const { undeclared, judged } = judgePin({
    repo: TOOL_ROOT, paths: ["src"], scan: (root) => filesCarryingTheLiteral(join(root, "src")), current: carriers, declared: DECLARED_CARRIERS,
  });
  assert.deepEqual(undeclared, [], `a file carries the repository's name that no declaration covers (judged ${judged}): read it from the declaration instead (#2616), `
    + "or declare it in DECLARED_CARRIERS with the reason it must name the repository");
});
