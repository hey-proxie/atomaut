import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { needsGateSweep, sweepTrunk, EXIT } from "../trunk/trunk-sweep.ts";
import { forgetActivation, substituteCodeHost } from "../plugins/active.ts";
import { createFakeCodeHost } from "../plugins/fakes/code-host.ts";

afterEach(() => forgetActivation());

const SCRIPT = fileURLToPath(new URL("../trunk/trunk-sweep.ts", import.meta.url));

function failureOf(run: () => void): { threw: boolean; status?: number; stderr?: string } {
  try {
    run();
    return { threw: false };
  } catch (cause) {
    const err = cause as { status?: number, stderr?: string };
    return { threw: true, status: err.status, stderr: err.stderr };
  }
}

test("needsGateSweep: zero check runs needs a sweep", () => {
  assert.equal(needsGateSweep(0), true);
});

test("needsGateSweep: MUTATION TARGET -- any check run at all means no sweep is needed", () => {
  assert.equal(needsGateSweep(1), false);
  assert.equal(needsGateSweep(9), false);
});

test("trunk-sweep.ts refuses an unknown flag rather than silently ignoring it", () => {
  const failure = failureOf(() => execFileSync("node", [SCRIPT, "--bogus"], { encoding: "utf8", stdio: "pipe" }));
  assert.equal(failure.status, 2);
  assert.match(String(failure.stderr), /unknown flag --bogus/);
  assert.ok(failure.threw);
});

test("trunk-sweep.ts refuses to run without GITHUB_REPOSITORY -- CANNOT ASK, never a guessed repo", () => {
  const env = { ...process.env };
  delete env.GITHUB_REPOSITORY;
  const failure = failureOf(() => execFileSync("node", [SCRIPT], { encoding: "utf8", stdio: "pipe", env }));
  assert.equal(failure.status, EXIT.CANNOT_ASK);
  assert.match(String(failure.stderr), /GITHUB_REPOSITORY is unset/);
  assert.ok(failure.threw);
});

function assertRefusedLookup(what: string, sweep: () => ReturnType<typeof sweepOf>): void {
  const { code, err, queue } = sweep();
  assert.equal(code, EXIT.CANNOT_ASK, what);
  assert.match(err.join("\n"), /CANNOT ASK: reading main's tip or its check runs failed -- HTTP 502/, what);
  assert.deepEqual(queue.dispatched, [], what);
}

/**
 * One sweep of `o/r` over a fake world whose tip of main carries `checkRuns` check runs, and whose dispatch of trunk.yml is refused when a test gives `dispatchRefusal`.
 * @param checkRuns the check-run count on main's tip, or an error that refuses the count
 * @param options the world's settings for this sweep
 * @param options.mainSha the sha of main's tip, `abc1234` unless a test sets it or refuses the read with an error
 * @param options.dispatchRefusal the error text the dispatch of trunk.yml is refused with, when a test gives one
 */
function sweepOf(checkRuns: number | Error, { mainSha = "abc1234", dispatchRefusal }: { mainSha?: string | Error; dispatchRefusal?: string } = {}) {
  const host = createFakeCodeHost();
  const { queue } = host.rowsWorld.tail;
  queue.mainSha = mainSha;
  queue.checkRunTotals.set("abc1234", checkRuns);
  if (dispatchRefusal !== undefined) queue.dispatchRefusal = dispatchRefusal;
  substituteCodeHost(host);
  const out: string[] = [];
  const err: string[] = [];
  const code = sweepTrunk("o/r", { out: (line) => out.push(line), err: (line) => err.push(line) });
  return { code, out, err, queue };
}

test("a tip with ZERO check runs dispatches trunk.yml, once, and says so", () => {
  const { code, out, err, queue } = sweepOf(0);
  assert.equal(code, EXIT.DONE);
  assert.deepEqual(queue.dispatched, ["trunk.yml"]);
  assert.deepEqual(out, ["TRUNK-SWEEP: main's tip (abc1234) carries ZERO check runs -- triggering trunk.yml.", "TRUNK-SWEEP: triggered."]);
  assert.deepEqual(err, []);
});

test("CONTROL: a tip with a check run dispatches nothing, and says how many it carries", () => {
  const { code, out, queue } = sweepOf(2);
  assert.equal(code, EXIT.DONE);
  assert.deepEqual(queue.dispatched, [], "the positive control above is the same world with none");
  assert.deepEqual(out, ["TRUNK-SWEEP: main's tip (abc1234) already carries 2 check run(s) -- nothing to do."]);
});

test("a lookup that fails is CANNOT ASK, never fine: neither a refused tip nor a refused count dispatches anything", () => {
  for (const [what, sweep] of [
    ["the tip", () => sweepOf(0, { mainSha: new Error("HTTP 502") })],
    ["the count", () => sweepOf(new Error("HTTP 502"))],
  ] as const) assertRefusedLookup(what, sweep);
});

test("a count that is not a number is not zero: it is read as it is and nothing is dispatched for it", () => {
  const { code, out, queue } = sweepOf(Number.NaN);
  assert.equal(code, EXIT.DONE);
  assert.deepEqual(queue.dispatched, []);
  assert.match(out.join("\n"), /already carries NaN check run\(s\)/, "as the script always did: NaN is not zero, so it is not swept");
});

test("a dispatch that is refused is exit 1 and says why, and the tip is still reported as having no check runs", () => {
  const { code, out, err, queue } = sweepOf(0, { dispatchRefusal: "HTTP 422: workflow does not have workflow_dispatch" });
  assert.equal(code, EXIT.COULD_NOT_TRIGGER);
  assert.deepEqual(queue.dispatched, []);
  assert.match(err.join("\n"), /TRUNK-SWEEP: could not trigger trunk\.yml -- HTTP 422/);
  assert.match(out.join("\n"), /carries ZERO check runs -- triggering trunk\.yml/);
  assert.doesNotMatch(out.join("\n"), /triggered\.$/);
});
