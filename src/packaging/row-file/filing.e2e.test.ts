// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh
/**
 * Tests for row-file's command as a program: the flag guard and the refusals that stop a filing before `gh` runs, so no case reaches GitHub. The rest of the filing is tested in `filing.test.ts`.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { testEach } from "../../lib/test-each.ts";
import type { CliFailure } from "./filing.types.ts";
import { COMPLETE_BODY, RELEASE } from "./row-file-fixture.ts";

const CLI = fileURLToPath(new URL("../../commands/row-file-cli.ts", import.meta.url));

/**
 * row-file refuses outside a linked worktree, and CI runs these tests in a plain clone, so the real CLI is launched with the printed override.
 */
const CLI_ENV = { ...process.env, A11Y_POLICY_LAUNCH_REASON: "a test driving the real CLI from CI's plain clone" };

testEach("REAL CLI: an unrecognised flag is refused by name, before gh ever runs", [
  {
    name: "an unrecognised flag is refused by name, before gh ever runs",
    args: [CLI, "--title", "x", "--body", "y", "--session=worker-contracts", ...RELEASE, "--bogus-flag"],
    status: 2,
    statusMessage: "expected exit 2 from refuseUnknownFlags, got: ",
    says: [/--bogus-flag/],
    notSays: [],
  },
  {
    name: "--session= itself is a KNOWN flag to the guard, never refused as unrecognised",
    args: [CLI, "--title", "x", "--body", "no sections", "--session=worker-contracts", ...RELEASE],
    status: 1,
    statusMessage: "expected the section-check refusal, got: ",
    says: [],
    notSays: [/unknown flag/i],
  },
], (scenario) => {
  assert.throws(
    () => execFileSync("node", scenario.args, { encoding: "utf8", env: CLI_ENV }),
    (error: unknown) => {
      const failure = error as CliFailure;
      assert.equal(failure.status, scenario.status, `${scenario.statusMessage}${failure.stderr}`);
      for (const re of scenario.says) assert.match(failure.stderr ?? "", re);
      for (const re of scenario.notSays) assert.doesNotMatch(failure.stderr ?? "", re);
      return true;
    },
  );
});

test("REAL CLI: a genuinely known gh flag (e.g. -l/--label) is NOT refused by the flag guard -- it is "
  + "refused by the SECTION check instead, proving the guard did not swallow it as unknown", () => {
  assert.throws(
    () => execFileSync("node",
      [CLI, "--title", "x", "--body", "no sections", "--session=worker-contracts", ...RELEASE, "-l", "backlog"],
      { encoding: "utf8", env: CLI_ENV }),
    (error: unknown) => {
      const failure = error as CliFailure;
      assert.equal(failure.status, 1, `expected the section-check refusal (exit 1), got: ${failure.stderr}`);
      assert.match(failure.stderr ?? "", /missing/);
      assert.doesNotMatch(failure.stderr ?? "", /unknown flag/i);
      return true;
    },
  );
});

test("REAL CLI: no --session= at all refuses with its own message, distinct from the section refusal", () => {
  assert.throws(
    () => execFileSync("node", [CLI, "--title", "x", "--body", COMPLETE_BODY], { encoding: "utf8", env: CLI_ENV }),
    (error: unknown) => {
      const failure = error as CliFailure;
      assert.equal(failure.status, 1);
      assert.match(failure.stderr ?? "", /--session=<name> is required/);
      return true;
    },
  );
});
