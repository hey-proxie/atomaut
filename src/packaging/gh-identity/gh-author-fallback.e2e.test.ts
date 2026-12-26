// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- the wrapper is RUN here against a stub `gh-real` (`A11Y_GH_REAL`) and a stub minter; no `gh` starts and nothing reaches the network or any account's config.
/**
 * A failed App-token mint must not author (`pr create`, `pr merge`, `pr review`) as the shared account.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { machineryValues } from "../../org-health.ts";
import { accountAuthoringTimes } from "../../gh/gh-author-fallback.ts";
import { MACHINERY_SIGNALS } from "../../org-health/hold-and-rerun-readings.ts";
import { parseLine } from "../../gh-ledger/parse-ledger.ts";
import { oncePerInput } from "../../lib/git/once-per-input.test.support.ts";
import { ACCOUNT } from "./gh-author-fallback.test.support.ts";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { join } from "node:path";

import { CANARY_STATE_FILE } from "../../org-health/claim-and-tick-readings.ts";

import { temporaryDirectory } from "../../lib/temporary-fixture.ts";

import { REFUSE_AUTHOR_FALLBACK_FLAG } from "../../../plugins/github/author-flag-program.ts";

import { LEAF, MINT_401, LEDGER_NOW, WRAPPER } from "./gh-author-fallback.test.support.ts";

function assertRefused(sandbox: ReturnType<typeof canaryHost>, arguments_: string[]): void {
  const call = sandbox.run({}, ...arguments_);
  assert.deepEqual([call.status, call.stdout], [1, ""], `${arguments_.join(" ")} is refused, and nothing was sent`);
  assert.match(call.stderr, /^gh: refused: the workers call is NOT sent as the account/);
}

/** A host with the author-fallback switch ON, which every case below that exercises the refusal starts from. */
function canaryHost() {
  const sandbox = host();
  sandbox.canary(true);
  return sandbox;
}

/**
 * A host: the workers' config directory (the account `a11ign-ai-workers`), a stub `gh-real` that prints the token it was given, and a stub minter that counts its
 * runs and fails while `MINT_FAIL` is set (for the first `MINT_FAIL_TIMES` runs when that is set, for every run when it is not).
 * `run` is the wrapper as a worker reaches it; `canary` writes the canary state the switch is read from.
 */
function host() {
  const root = temporaryDirectory("gh-author-fallback-host-");
  const workers = join(root, "workers", "gh");
  mkdirSync(workers, { recursive: true });
  writeFileSync(join(workers, "hosts.yml"), `github.com:\n    user: ${ACCOUNT}\n    oauth_token: not-a-token\n`);
  const stub = join(root, "gh-real");
  writeFileSync(stub, ["#!/bin/sh", `echo "token=\${GH_TOKEN:-none} args=$*"`, `exit 0`, ""].join("\n"), { mode: 0o755 });
  const minter = join(root, "mint.sh");
  const count = join(root, "mint-count");
  writeFileSync(minter, [
    `echo run >> "${count}"`, "cat > /dev/null",
    `echo "$A11Y_APP_ID|$A11Y_APP_KEY_PATH|$A11Y_APP_INSTALLATION_ID|$1" > "${join(root, "handed")}"`,
    `if [ -n "$MINT_FAIL" ] && { [ -z "\${MINT_FAIL_TIMES:-}" ] || [ "$(wc -l < "${count}")" -le "$MINT_FAIL_TIMES" ]; }; then echo "$MINT_FAIL" >&2; exit 1; fi`,
    `echo "$(( $(date +%s) + 3600 )) $MINT_TOKEN" > "$A11Y_APP_TOKEN_DIR/$1.token"`,
    `printf %s "$MINT_TOKEN"`, ""].join("\n"));
  const canaryPath = join(root, CANARY_STATE_FILE);
  const ledgerPath = join(workers, "gh-calls.tsv");
  const run = (extra: Record<string, string>, ...arguments_: string[]) => {
    const environment = {
      PATH: process.env.PATH ?? "", A11Y_GH_REAL: stub, A11Y_WORKERS_DIR: join(root, "workers"), A11Y_LEADS_DIR: join(root, "leads"),
      A11Y_GH_LEDGER_NOW: LEDGER_NOW, A11Y_GH_READ_CACHE: "off", A11Y_APP_ROLES: "scheduler workers managers", A11Y_APP_TOKEN_DIR: join(root, "tokens"),
      A11Y_APP_NODE: "sh", A11Y_APP_TOKEN_SCRIPT: minter, MINT_TOKEN: "ghs_minted", MINT_FAIL: MINT_401, A11Y_APP_AUTHOR_PAUSE: "0",
      A11Y_GH_CANARY_STATE: canaryPath, A11Y_GH_FLAG_SCRIPT: LEAF, A11Y_GH_NODE: process.execPath,
      GH_CONFIG_DIR: workers, HERDR_WORKSPACE_ID: "w3", A11Y_PR_OPEN: "1", ...extra,
    };
    const result = spawnSync("sh", [WRAPPER, ...arguments_], { encoding: "utf8", env: environment, input: "" });
    return { status: result.status, stdout: result.stdout, stderr: result.stderr };
  };
  const canary = (on: boolean | null) => {
    if (on === null) return;
    const flags = { [REFUSE_AUTHOR_FALLBACK_FLAG]: { on, signals: [], onAt: null, verdict: null, decidedAt: null, readings: [], incident: null } };
    writeFileSync(canaryPath, JSON.stringify({ flags, samples: [], memo: {} }));
  };
  const mints = () => (existsSync(count) ? readFileSync(count, "utf8").split("\n").filter(Boolean).length : 0);
  const lines = () => (existsSync(ledgerPath) ? readFileSync(ledgerPath, "utf8").split("\n").filter(Boolean) : []);
  const handed = () => readFileSync(join(root, "handed"), "utf8").trim();
  return { root, run, canary, mints, lines, handed };
}

const tokenOf = (stdout: string) => /^token=(\S+)/.exec(stdout)?.[1];

test("#1666 POSITIVE CONTROL: switch ON and a mint that keeps failing REFUSES `pr create`: retried 3 times, non-zero, nothing sent, the reason on stderr, one incident per mint", () => {
  const sandbox = canaryHost();
  const call = sandbox.run({}, "pr", "create", "--title", "t", "--body-file", "-");
  assert.deepEqual([call.status, call.stdout], [1, ""], "REFUSED: non-zero, and the stub that would have authored the pull request never ran");
  assert.equal(sandbox.mints(), 3, "the mint was asked the default 3 times before the refusal");
  assert.match(call.stderr, /^gh: refused: the workers call is NOT sent as the account\. app-token workers failed for App id-workers: app token: token: POST answered 401 \(exit 1\)\n$/,
    "the caller reads the role, the App and the mint failure on stderr");
  assert.deepEqual(sandbox.lines().map((line) => parseLine(line)?.resource), ["incident", "incident", "incident"], "no call line: the only ledger lines are the three incidents");
  assert.match(sandbox.lines()[0], /app-token workers failed, retrying, not sent as the account: app token: token: POST answered 401/);
  assert.match(sandbox.lines()[1], /app-token workers failed, retrying, not sent as the account/);
  assert.match(sandbox.lines()[2], /app-token workers failed, refused, not sent as the account: app token: token: POST answered 401 \(exit 1\)/);
});

test("#1666: switch ON refuses `pr merge` and `pr review` the same way (the review is the approval), and a read still goes out as the account", () => {
  const sandbox = canaryHost();
  for (const arguments_ of [["pr", "merge", "955", "--squash"], ["pr", "review", "955", "--approve"]]) assertRefused(sandbox, arguments_);
  const read = sandbox.run({}, "pr", "view", "955");
  assert.equal(read.status, 0, "NOT REFUSED: a read authors nothing");
  assert.equal(read.stdout, `token=none args=pr view 955\n`, "POSITIVE CONTROL: the read went out as the account, as before");
  assert.equal(read.stderr, "");
  assert.deepEqual(sandbox.lines().slice(-1).map((line) => parseLine(line)?.account), [ACCOUNT], "and its line names the account it went out as");
});

test("#1666: the retry count is `A11Y_APP_AUTHOR_MINTS`: five mints before the refusal when it says five", () => {
  const sandbox = canaryHost();
  const call = sandbox.run({ A11Y_APP_AUTHOR_MINTS: "5" }, "pr", "create", "--title", "t");
  assert.equal(call.status, 1);
  assert.equal(sandbox.mints(), 5);
  assert.equal(sandbox.lines().length, 5, "one incident line per failed mint");
});

test("#1666 POSITIVE CONTROL: switch ON and a mint that fails twice then works sends `pr create` on the App's token, as `app:workers`", () => {
  const sandbox = canaryHost();
  const call = sandbox.run({ MINT_FAIL_TIMES: "2" }, "pr", "create", "--title", "t");
  assert.equal(call.status, 0);
  assert.equal(tokenOf(call.stdout), "ghs_minted", "the call reached gh-real on the App's token: the retry worked");
  assert.equal(sandbox.mints(), 3, "two failed mints, then the one that worked");
  assert.equal(sandbox.handed(), "id-workers|/nonexistent-1666/workers.pem|777|workers", "the minter is handed the workers' declared App");
  const lines = sandbox.lines().map((line) => parseLine(line));
  assert.deepEqual(lines.slice(0, 2).map((p) => p?.resource), ["incident", "incident"], "two incidents, one per failed mint");
  assert.deepEqual(lines.slice(2).map((p) => p?.account), ["app:workers"], "the call's own line names the App, so the pool is not charged to the account");
});

/** One `pr create` with no canary state and a failing mint, which two cases read. */
const createWithSwitchOff = oncePerInput(() => {
  const sandbox = host();
  sandbox.canary(null);
  const call = sandbox.run({}, "pr", "create", "--title", "t");
  return { call, mints: sandbox.mints(), lines: sandbox.lines() };
});

test("#1666 NEGATIVE CONTROL: switch OFF (no canary state at all) and a failing mint: `pr create` falls back to the account, as today, and says nothing on stderr", () => {
  const { call, mints, lines } = createWithSwitchOff();
  assert.equal(call.status, 0, "NOT REFUSED: the call goes through, as it did before this row");
  assert.equal(call.stdout, "token=none args=pr create --title t\n", "it went out as the account");
  assert.equal(call.stderr, "");
  assert.equal(mints, 1, "one mint, which failed: no retry is made while the switch is off");
  assert.match(lines[0], /app-token workers failed, fell back to the account: app token: token: POST answered 401 \(exit 1\)/);
  assert.equal(parseLine(lines[1])?.account, ACCOUNT, "the call is recorded against the account it went out as");
});

test("#1666 NEGATIVE CONTROL: a switch written OFF is the same as an absent one", () => {
  const sandbox = host();
  sandbox.canary(false);
  const call = sandbox.run({}, "pr", "merge", "955");
  assert.deepEqual([call.status, call.stdout], [0, "token=none args=pr merge 955\n"], "the merge falls back: the switch is off");
  assert.equal(sandbox.mints(), 1);
});

test("#1666: the wrapper's OFF-switch authoring call is the one the signal counts: the account's line is in the ledger the signal reads", () => {
  const times = accountAuthoringTimes([{ home: "workers", lines: createWithSwitchOff().lines }], ["workers"]);
  assert.equal(times.length, 1, "POSITIVE CONTROL: the fallen-back authoring call is counted, so the signal would trip on it");
  const values = machineryValues({ facts: { claimRefusals: [], unread: [], deferredWakes: 0, unarmed: [], releaseRuns: null, authorFallbacks: times }, since: times[0] - 1, now: times[0] + 60_000, memo: {} });
  assert.equal(values.values[MACHINERY_SIGNALS.GH_AUTHOR_FALLBACK], 1);
});
