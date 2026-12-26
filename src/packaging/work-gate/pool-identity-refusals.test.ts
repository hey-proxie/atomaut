// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: MAX_ROW_ORDERS_PER_TICK -- #827. Importing anything from `work-gate.ts` reaches `defaultRun` (`execFileSync("gh", ...)`, work-gate.ts:162), and this file never lets it run: every seam here is handed an injected `run` or reads the fake code host's world (A11-160, step 6: the readers that moved into the GitHub plugin's rows). Measured 2026-09-23 -- 173/173 pass with `gh` off `PATH` entirely and `GH_TOKEN`/`GITHUB_TOKEN`/`GH_CONFIG_DIR` unset, which is what makes this a verified claim rather than a hopeful one. Without it the acceptance job refuses the row's own declared command and verifies NOTHING (#2106 hit exactly that).
/** The pool identity a refused read names, and the one probe that tells a dead pool from a live one. */
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { forgetActivation } from "../../plugins/active.ts";
import { GH_READS } from "../../work-gate/reads/read-memo-and-exit.ts";
import { cannotAskReport } from "../../work-gate/causes/org-health-host.ts";
import { forgetRefusedReads } from "../../ticket-port/rows-by-label.ts";
import { workGateSource } from "../../lib/source-reading/work-gate-source.ts";
import { compareCodeUnits } from "../../lib/code-unit-order.ts";
import type { GhReply } from "./pool-identity-refusals.types.ts";

afterEach(() => forgetActivation());

beforeEach(() => forgetRefusedReads());

/**
 * #2003: A DEAD POOL AND A QUIET QUEUE LOOKED IDENTICAL FROM THE JOURNAL.
 *
 * Measured 2026-09-22. `a11ign-ai-workers` reached `used 5000, remaining 0`, and from 20:28:15Z every tick
 * logged the same four lines and woke nobody. The refusal was correct and loud, and still left the only
 * three facts a reader needs unstated: WHICH account, WHICH pool, and WHEN it comes back. `328832207` is a
 * user ID, not a login, and the answer to "for how long" -- 52 minutes -- was in the headers of the call
 * that had just failed.
 *
 * WHY A FIXTURE AND NOT A LIVE CALL: the probe has to be exercised on a DEAD pool, which is the one state
 * a test cannot create. So the fake `run` reproduces what `execFileSync` does when `gh` exits non-zero --
 * it THROWS with the response on `error.stdout` -- because that is the property the whole reading rests on,
 * and a fake that returned the response normally would pass while the real refusal path returned null.
 */
const DEAD_GRAPHQL = [
  "HTTP/2.0 200 OK",
  "X-Ratelimit-Limit: 5000",
  "X-Ratelimit-Remaining: 0",
  "X-Ratelimit-Reset: 1790127611",
  "X-Ratelimit-Resource: graphql",
  "X-Ratelimit-Used: 5000",
  "",
  '{"errors":[{"type":"RATE_LIMITED","message":"API rate limit exceeded for user ID 328832207."}]}',
].join("\r\n");

const LIVE_GRAPHQL = [
  "HTTP/2.0 200 OK",
  "X-Ratelimit-Limit: 5000",
  "X-Ratelimit-Remaining: 3340",
  "X-Ratelimit-Reset: 1790119231",
  "X-Ratelimit-Resource: graphql",
  "X-Ratelimit-Used: 1660",
  "",
  '{"data":{"viewer":{"login":"a11ign-ai-workers"}}}',
].join("\r\n");

/** A `gh` that fails the way `execFileSync` fails: non-zero, with the response still on `stdout`. */
const refusedWith = (stdout: string) => () => {
  throw Object.assign(new Error("gh exited 1"), { status: 1, stdout });
};

/**
 * Records every `gh` invocation, so "how many calls did that cost" is counted rather than reasoned about.
 * @param reply the answer a `gh` invocation gets, from its arguments
 */
function recordingRun(reply: GhReply) {
  const calls: string[][] = [];
  return {
    calls,
    run: (commandArguments: string[]) => {
      calls.push(commandArguments);
      return reply(commandArguments);
    },
  };
}

/**
 * The identity every test passes that is not about identity, so no test depends on the account this host has installed.
 */
const UNASKED_IDENTITY = { login: null, source: "test: identity not exercised by this fixture" };

/** A stand-in for what `HERDR_WORKSPACE_ID` routing to the workers config would have declared. */
const DECLARED_WORKERS_IDENTITY = { login: "a11ign-ai-workers", source: "test: declared via HERDR_WORKSPACE_ID" };

test("#2003/#1984: a refusal on a DEAD pool names the DECLARED account beside the user ID, for ONE call", () => {
  const { calls, run } = recordingRun(refusedWith(DEAD_GRAPHQL));
  const report = cannotAskReport({ run, identity: DECLARED_WORKERS_IDENTITY });

  assert.match(report, /CANNOT ASK: neither the pull-request list nor the Ready rows could be read/,
    "the original refusal is unchanged -- this row adds facts to it, it does not replace it");
  assert.match(report, /pool graphql/, "WHICH pool -- core and graphql die separately and reset separately");
  assert.match(report, /resets at 2026-09-23T01:40:11\.000Z/,
    "an ABSOLUTE reset: a reader arriving an hour later cannot use minutes counted when the line was written");
  assert.match(report, /0 remaining of 5000/);
  assert.match(report, /THE POOL IS EXHAUSTED/, "the verdict is stated, not left to be inferred from a 0");

  assert.equal(calls.length, 1,
    "AT MOST ONE extra request on the refusal path -- #2003 done-when 2, and the dead pool is the case "
    + "that tests it, because it is the one where a second call would buy something");
  assert.match(report, /account a11ign-ai-workers \(user ID 328832207\)/,
    "the declared login beside the user ID the refusing response actually carried -- neither replaces the other");
  assert.ok(!/account 328832207/.test(report),
    "a user ID must never be printed as though it were the account name -- that is the journal line this "
    + "row was filed to replace");
});

test("#1984: a dead pool with NO declared identity either still degrades to UNREADABLE, never a guess", () => {
  const { run } = recordingRun(refusedWith(DEAD_GRAPHQL));
  const report = cannotAskReport({ run, identity: UNASKED_IDENTITY });
  assert.match(report, /account UNREADABLE \(user ID 328832207\)/,
    "with no declared identity to fall back on, the prior degradation is exactly what must still print");
});

test("#2003: a LIVE pool costs ONE probe and says the pool is not the cause -- the positive control", () => {
  const { calls, run } = recordingRun(() => LIVE_GRAPHQL);
  const report = cannotAskReport({ run, identity: UNASKED_IDENTITY });

  assert.match(report, /account a11ign-ai-workers/);
  assert.match(report, /1660 used, 3340 remaining of 5000/);
  assert.match(report, /THE POOL IS NOT THE CAUSE/,
    "budget left means the reads were refused by something else, and saying so is the point of the line");
  assert.ok(!report.includes("EXHAUSTED"), "a healthy pool must never be reported as exhausted");
  assert.ok(!report.includes("UNREADABLE"),
    "a live probe answers all three facts from its own body and headers -- nothing is degraded here");
  assert.equal(calls.length, 1, "one probe, the same one the dead-pool case pays -- #2003's done-when 2");
});

test("#1984: a LIVE pool's own login wins over a declared identity, not the other way round", () => {
  const { run } = recordingRun(() => LIVE_GRAPHQL);
  const report = cannotAskReport({ run, identity: { login: "a-declared-account-that-must-not-appear",
    source: "test: precedence check" } });
  assert.match(report, /account a11ign-ai-workers/, "the response's own login still wins");
  assert.ok(!report.includes("a-declared-account-that-must-not-appear"),
    "a declared identity is a fallback for when the response names none, never an override of one it did");
});

test("#2003: an unreadable probe reports UNREADABLE and never invents a pool", () => {
  const noResponse = cannotAskReport({ run: () => "", identity: UNASKED_IDENTITY });
  assert.match(noResponse, /account UNREADABLE/);
  assert.match(noResponse, /pool UNREADABLE/);
  assert.match(noResponse, /CANNOT say whether the pool is exhausted or something else refused/);
  assert.ok(!/\bremaining\b/.test(noResponse.replace("pool UNREADABLE", "")),
    "no count may be printed for a pool that was never read");

  const garbled = cannotAskReport({
    run: () => "HTTP/2.0 200 OK\r\nX-Ratelimit-Resource: graphql\r\n\r\n{}", identity: UNASKED_IDENTITY,
  });
  assert.match(garbled, /pool UNREADABLE/,
    "a resource name with no counts is not a pool reading -- remaining and limit are what make it one");

  const reworded = cannotAskReport({
    run: refusedWith(DEAD_GRAPHQL.replace("for user ID 328832207",
      "for this installation; try again in 3600 seconds")),
    identity: UNASKED_IDENTITY,
  });
  assert.match(reworded, /account UNREADABLE(?! \()/,
    "no user ID in the message means no user ID in the line, and the pool facts still stand");
  assert.ok(!reworded.includes("3600"),
    "the ID is read off the `user ID` anchor, not off whatever integer the message happens to contain");
  assert.match(reworded, /THE POOL IS EXHAUSTED/,
    "POSITIVE CONTROL: the account degrading must not take the reset and the verdict down with it");
});

test("#2003: the pool reading has ONE definition, and the gate pays for it only when refusing", () => {
  const gate = workGateSource();

  assert.equal(gate.match(/poolDiagnosis\(/g)?.length, 1,
    "poolDiagnosis is called once, inside cannotAskReport -- a second call site is a second price");
  const exitAt = gate.indexOf("export function cannotAskExit(");
  const exitBody = gate.slice(exitAt, gate.indexOf("\n}\n", exitAt));
  const readAt = exitBody.indexOf("if (prs !== null || readyRows !== null) return null;");
  assert.ok(readAt > 0 && exitBody.indexOf("cannotAskReport({ run, identity: identity() })") > readAt,
    "the report is built after the early return for a read tick; anywhere else and every healthy tick pays for it. "
    + "#1984: identity is read here too, at zero extra gh calls -- a local file read, not a network one");
  assert.ok(gate.includes("cannotAskExit({ prs, readyRows, identity: () => declaredGhAccount() })"),
    "and `main` passes identity lazily, so a read tick never reads it");
  assert.equal(gate.match(/(?<!function )cannotAskReport\(\{/g)?.length, 1,
    "exactly one call site, and it is the one inside the refusal branch asserted above");

  assert.equal(GH_READS.unconditional.length, 14,
    "#2003 must not add an unconditional read -- the refusal path is where the extra call lives");

  const source = fileURLToPath(new URL("../../", import.meta.url));
  const definers = readdirSync(source, { recursive: true, encoding: "utf8" })
    .filter((f: string) => f.endsWith(".ts") && !f.includes(".test."))
    .filter((f: string) => readFileSync(join(source, f), "utf8").includes("X-Ratelimit-Remaining"));
  const namesItOnly = ["packaging/row-state/rows-by-label-fixtures.ts", "trace/github-reads/github-budget.ts"];
  assert.deepEqual(definers.toSorted(compareCodeUnits), ["gh/api-pool.ts", ...namesItOnly],
    `only the leaf module may know how to read a pool (a fixture's reply and the trace's message name the header, and read no pool); found ${definers.join(", ")}`);
});
