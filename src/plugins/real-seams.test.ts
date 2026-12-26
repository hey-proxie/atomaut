// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- every program here is answered in this process; the real `tailscale` is never reached
/**
 * A11-279: A TEST NEVER RUNS THE REAL `tailscale`. On 2026-10-25 a test reached the real Tailscale plugin's `release` through `realExec`, and the agents host's live serves (:9443, :9444) went
 * off twice. The stand-in here records every call it is given, so "refused" means nothing was spawned at all, not that the call failed.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { answeringPrograms } from "../lib/stand-ins/stand-in-programs.test.support.ts";
import type { StandIn } from "../lib/stand-ins/stand-in-programs.test.support.types.ts";
import { RUN_ROOT_ENV } from "../test-host/private-temporary.ts";
import { callOutcomes } from "../ticket-mode/outside-calls/call-outcomes.ts";
import { realExec, realExecAsync, refuseUnderTests, TAILSCALE_OPT_IN_ENV, TAILSCALE_UNDER_TESTS } from "./real-seams.ts";
import type { StandInCheck } from "./real-seams.types.ts";

type Shim = ReturnType<typeof shimmed>;

/** Runs `check` with those programs standing. */
async function withStandIn(check: StandInCheck<Shim>): Promise<void> {
  const shim = shimmed();
  await answeringPrograms(shim.answer, () => check(shim));
}

/** A `tailscale`, an `other` and a `gh` that record their arguments, answered in this process: a program that is refused never reaches them. */
function shimmed() {
  const calls: string[] = [];
  const answer: StandIn = ({ file, args }) => (["tailscale", "other", "gh"].includes(file) ? (calls.push(`${file} ${args.join(" ")}`), {}) : undefined);
  return { answer, calls: () => calls, env: {} as Record<string, string> };
}

test("the premise: this test runs under the test runner's run root, which only rstest's globalSetup sets", () => {
  assert.ok(process.env[RUN_ROOT_ENV], `${RUN_ROOT_ENV} is set`);
});

test("A11-279: under the test runner `tailscale` is refused before anything is spawned, by realExec and realExecAsync", async () => {
  await withStandIn(async (shim) => {
    const sync = realExec("tailscale", ["serve", "--https=9443", "off"], { env: shim.env });
    assert.deepEqual(sync, { status: null, stdout: "", stderr: TAILSCALE_UNDER_TESTS, spawnError: TAILSCALE_UNDER_TESTS, signal: null });
    const async = await realExecAsync("tailscale", ["serve", "--https=9444", "off"], { env: shim.env });
    assert.equal(async.status, null);
    assert.equal(async.spawnError, TAILSCALE_UNDER_TESTS);
    assert.deepEqual(shim.calls(), [], "the stand-in first on PATH recorded no call");
  });
});

test("A11-279: a test that opts in on purpose runs its stand-in, and so does a process outside the test runner", async () => {
  await withStandIn(async (shim) => {
    assert.equal(realExec("tailscale", ["status"], { env: { ...shim.env, [TAILSCALE_OPT_IN_ENV]: "1" } }).status, 0);
    const version = await realExecAsync("tailscale", ["version"], { env: { ...shim.env, [TAILSCALE_OPT_IN_ENV]: "1" } });
    assert.equal(version.status, 0);
    assert.equal(realExec("tailscale", ["serve", "status"], { env: shim.env, withoutEnv: [RUN_ROOT_ENV] }).status, 0);
    assert.deepEqual(shim.calls(), ["tailscale status", "tailscale version", "tailscale serve status"]);
  });
});

test("A11-279: only `tailscale` is refused: another program runs under the test runner", async () => {
  await withStandIn((shim) => {
    assert.equal(realExec("other", ["x"], { env: shim.env }).status, 0);
    assert.deepEqual(shim.calls(), ["other x"]);
  });
});

test("A11-279: refuseUnderTests reads the program's base name, the run root and the opt-in, and nothing else", () => {
  const run = { [RUN_ROOT_ENV]: "/home/x/.cache/atomaut/tmp/run-1" };
  assert.equal(refuseUnderTests("/usr/bin/tailscale", run), TAILSCALE_UNDER_TESTS);
  assert.equal(refuseUnderTests("tailscale", { ...run, [TAILSCALE_OPT_IN_ENV]: "1" }), null);
  assert.equal(refuseUnderTests("tailscale", { ...run, [TAILSCALE_OPT_IN_ENV]: "yes" }), TAILSCALE_UNDER_TESTS, "only `1` opts in");
  assert.equal(refuseUnderTests("tailscale", { A11Y_PRIVATE_TMP_BASE: "/x" }), null, "a base alone is any shell's, where doctor must still read the real serves");
  assert.equal(refuseUnderTests("tailscale", { [RUN_ROOT_ENV]: "" }), null);
  assert.equal(refuseUnderTests("tailscaled", run), null);
});

const calls = () => callOutcomes.figures().github.calls;

test("A11-436: a gh run counts in the board's github figure, but not a run the outside client made, which the client counts once itself", async () => {
  await withStandIn(async (shim) => {
    const before = calls();
    realExec("gh", ["api", "user"], { env: shim.env, countedByCaller: true });
    await realExecAsync("gh", ["api", "user"], { env: shim.env, countedByCaller: true });
    assert.equal(calls(), before, "an attempt of the client's call is not counted again");
    realExec("gh", ["api", "user"], { env: shim.env });
    await realExecAsync("gh", ["api", "user"], { env: shim.env });
    assert.equal(calls(), before + 2);
    assert.deepEqual(shim.calls(), Array.from({ length: 4 }, () => "gh api user"), "the stand-in gh ran each time");
  });
});

test("HEY-373: realExec and realExecAsync start no service manager for a change a test run makes", async () => {
  const change = ["--user", "stop", "atomaut-hey373-no-such-unit.service"];
  for (const answer of [realExec("systemctl", change), await realExecAsync("systemctl", change)]) {
    assert.equal(answer.status, null);
    assert.match(answer.spawnError ?? "", /HEY-373/);
  }
});
