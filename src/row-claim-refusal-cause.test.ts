// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- the read is the fake code host's, failing with what a real `sh` child stands in for `gh` threw; no GitHub call is made.
import { after, afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fetchLabels, recordClaimRefusal } from "./row-claim.ts";
import { forgetActivation, substituteCodeHost } from "./plugins/active.ts";
import { createFakeCodeHost } from "./plugins/fakes/code-host.ts";
import type { GhStandIn, ThrowingCall } from "./row-claim-refusal-cause.types.ts";

const SCRATCH = mkdtempSync(join(tmpdir(), "row-claim-refusal-cause-"));
after(() => rmSync(SCRATCH, { recursive: true, force: true }));
afterEach(() => forgetActivation());
const NOW = Date.UTC(2026, 9, 12, 22, 0);
const REPO = "a11ign/agent-org";
const RATE = "GraphQL: API rate limit already exceeded";
const NOT_THROWN = Symbol("not thrown");

/**
 * A `run` that does what `defaultRun` does when `gh` fails: `execFileSync` throws, carrying the child's stderr, with `sh` standing in for `gh`.
 * The text comes in by environment, not argv: argv is echoed into the error's "Command failed:" line, so the text must come in by environment to keep a silent `gh` silent.
 * @param stderr the text the stand-in writes to its stderr before it fails
 */
const ghThatRefuses = (stderr: string) => (): string => execFileSync("sh",
  ["-c", String.raw`[ -n "$GH_STDERR" ] && printf '%s\n' "$GH_STDERR" >&2; exit 1`],
  { encoding: "utf8", env: { ...process.env, GH_STDERR: stderr } });

/**
 * The message a refused read throws, which is the refusal the claim prints: the code host's read fails with what the child threw, and the claim words the refusal.
 * @param run the stand-in `gh`, which throws when it fails
 */
function refusalOf(run: GhStandIn): string {
  substituteCodeHost(hostRefusingReads(run));
  const error = errorOrNotThrown(() => fetchLabels(1246, { repo: REPO }));
  if (error === NOT_THROWN) assert.fail("a refused read must throw, not guess");
  return (error as Error).message;
}

function hostRefusingReads(run: GhStandIn) {
  const host = createFakeCodeHost();
  host.rowsWorld.repo = REPO;
  host.rowsWorld.failures.set("readRestRow", thrownBy(run) as Error);
  return host;
}

/**
 * The error `gh` would have thrown: the failed child's, with its stderr.
 * @param run the call to make, which is expected to throw
 */
function thrownBy(run: GhStandIn): unknown {
  const error = errorOrNotThrown(run);
  if (error === NOT_THROWN) assert.fail("the stand-in for gh must fail");
  return error;
}

/**
 * The error `run` throws, or `NOT_THROWN` when it returns.
 * @param run the call to make
 */
function errorOrNotThrown(run: ThrowingCall): unknown {
  try {
    run();
    return NOT_THROWN;
  } catch (error) {
    return error;
  }
}

/**
 * A ledger path of the test's own, so each test reads back only the line it wrote.
 * @param name the test's own name for its ledger file
 */
const ledgerFor = (name: string): string => join(SCRATCH, `${name}.ledger`);

test("POSITIVE CONTROL: a refused read says what gh said, on the refusal's first line", () => {
  const refusal = refusalOf(ghThatRefuses(RATE));
  const first = refusal.split("\n", 1)[0];
  assert.match(first, /rate limit/, refusal);
  assert.match(first, /gh said: GraphQL: API rate limit already exceeded/, refusal);
});

test("POSITIVE CONTROL: the failure ledger line carries the cause", () => {
  const logPath = ledgerFor("rate-limit");
  recordClaimRefusal(refusalOf(ghThatRefuses(RATE)), { logPath, now: NOW });
  const lines = readFileSync(logPath, "utf8").split("\n").filter((line) => line !== "");
  assert.equal(lines.length, 1, "one refusal, one ledger line");
  assert.match(lines[0], /claim-guard-held/, "a rate-limited read is one outage, the guard working (agent-org#1262)");
  assert.match(lines[0], /rate limit/, lines[0]);
});

test("NEGATIVE CONTROL: with gh silent, the refusal and the ledger line read as they did before", () => {
  const refusal = refusalOf(ghThatRefuses(""));
  const first = refusal.split("\n", 1)[0];
  assert.ok(
    first.startsWith("row-claim: could not read issue #1246 from a11ign/agent-org -- refusing to guess whether it is claimed. Command failed: "),
    first,
  );
  assert.doesNotMatch(first, /gh said/);
  const logPath = ledgerFor("silent");
  recordClaimRefusal(refusal, { logPath, now: NOW });
  const line = readFileSync(logPath, "utf8").split("\n").find((entry) => entry !== "") ?? "";
  assert.doesNotMatch(line, /gh said/);
  assert.match(line, /could not read issue #1246 from a11ign\/agent-org -- refusing to guess whether it is claimed\. Command failed: /);
});
