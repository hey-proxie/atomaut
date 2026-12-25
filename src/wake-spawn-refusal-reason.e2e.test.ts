// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the one program is `node`, run to produce a genuine `execFileSync` failure
/** #3032: what a real `execFileSync` failure looks like, which the cases of `wake-spawn-refusal-reason.test.ts` build by hand. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { failedCommand, REASON } from "./wake-spawn-refusal-reason.test.support.ts";

/**
 * The error `execFileSync` really throws when a child exits non-zero having written `stderr`, as `defaultRun` would get it.
 * The reason travels in the environment, so it is not in the argv Node echoes, as herdr's is not.
 * @param stderr what the child writes to its stderr before it exits
 * @param argv the arguments the failing command is run with, which Node echoes first in its error message
 */
function realFailedCommand(stderr: string, argv: string[] = ["--session", "org", "agent", "start"]) {
  const failure = execExpectingFailure(stderr, argv);
  if (failure === undefined) throw new Error("the child was meant to fail");
  return failure;
}

function execExpectingFailure(stderr: string, argv: string[]) {
  try {
    execFileSync(process.execPath, ["-e", "process.stderr.write(process.env.REASON); process.exit(3)", "--", ...argv],
      { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, REASON: stderr } });
    return undefined;
  } catch (err) {
    return err as Error & { stderr: string };
  }
}

test("#3032 POSITIVE CONTROL: the fixture's error opens with the argv echo and keeps the reason on `stderr`", () => {
  const err = realFailedCommand(REASON);
  assert.match(err.message.split("\n")[0], /^Command failed: /, "the line the old refusal quoted");
  assert.ok(err.message.split("\n")[0].includes("agent start"), "and it is the argv, not the reason");
  assert.ok(!err.message.split("\n")[0].includes(REASON));
  assert.equal(err.stderr, REASON, "herdr's own words are on `stderr`");
  const built = failedCommand(REASON);
  assert.equal(built.stderr, err.stderr);
  assert.equal(built.message.slice(built.message.indexOf("\n")), err.message.slice(err.message.indexOf("\n")), "after the echo, both hold what the child wrote");
});
