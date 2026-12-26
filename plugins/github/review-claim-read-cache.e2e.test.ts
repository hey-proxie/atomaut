// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- the wrapper is RUN here, against a stub `gh-real` the test writes (`A11Y_GH_REAL`); no real `gh` starts and nothing reaches the network or any account's config.

import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { temporaryDirectory, temporaryDirectoryForFile } from "../../src/lib/temporary-fixture.ts";
import { claimDescriptionOf } from "../../src/ticket-port/review-claim.ts";
import type { AsyncGh, Gh } from "./index.types.ts";
import { readReviewClaims, writeReviewClaim } from "./reviews/review-claims.ts";

const NOW = Date.UTC(2026, 9, 22, 12);
const REPO = "a11ign/agent-org";
const SHA = "abc123";
const STATUSES_PATH = `repos/${REPO}/commits/${SHA}/statuses?per_page=100`;

const WRAPPER = (() => {
  const text = readFileSync(fileURLToPath(new URL("./wrapper/gh", import.meta.url)), "utf8");
  const rendered = join(temporaryDirectoryForFile("review-claim-read-cache-render-"), "gh");
  writeFileSync(rendered, text.replaceAll(/@@([A-Za-z0-9]+)@@/g, "/nonexistent/$1"), { mode: 0o755 });
  return rendered;
})();

/**
 * One stub GitHub and two accounts that reach it through the real wrapper, each with its own `GH_CONFIG_DIR` (so its own read-cache store). The stub keeps a head's statuses in a file: a
 * `POST` appends one, and a listing prints them as `gh --jq` would (`id`, `created_at`, `description`, tab-separated) with the call's number first, so a cached answer is the earlier call's.
 * A write drops only the writing account's store, so the other account's read straight after it can list the head as it was before the write.
 */
function github() {
  const root = temporaryDirectory("review-claim-read-cache-");
  const statuses = join(root, "statuses.tsv");
  const log = join(root, "calls.log");
  const stub = join(root, "gh-real");
  writeFileSync(stub, ["#!/bin/sh",
    `echo "$*" >> "${log}"`,
    'case "$*" in',
    `  *"--method POST"*) for a; do case "$a" in description=*) n=$(wc -l < "${statuses}" 2>/dev/null | tr -d ' '); printf '%s\\t2026-10-22T12:00:00Z\\t%s\\n' "$((\${n:-0} + 1))" "\${a#description=}" >> "${statuses}" ;; esac; done ;;`,
    `  *) cat "${statuses}" 2>/dev/null ;;`,
    "esac", ""].join("\n"), { mode: 0o755 });
  writeFileSync(statuses, "");
  const account = (name: string): Gh => {
    const config = join(root, name);
    mkdirSync(config);
    writeFileSync(join(config, "hosts.yml"), `github.com:\n    user: ${name}\n    oauth_token: not-a-token\n`);
    return (arguments_) => execFileSync("sh", [WRAPPER, ...arguments_], { encoding: "utf8", cwd: root, stdio: ["ignore", "pipe", "pipe"],
      env: { PATH: process.env.PATH ?? "", A11Y_GH_REAL: stub, GH_CONFIG_DIR: config, A11Y_GH_LEDGER_NOW: "2026-10-22T12:00:00Z" } });
  };
  const listings = () => (existsSync(log) ? readFileSync(log, "utf8").split("\n").filter((line) => line.includes("statuses?per_page")).length : 0);
  return { scheduler: account("scheduler"), reviewer: account("reviewer"), listings };
}

/** A `gh` that answers a promise of what the synchronous wrapper printed: the cache under test is the wrapper's, and the claim's calls are the plugin's async ones. */
const asAsync = (gh: Gh): AsyncGh => async (arguments_) => gh(arguments_);

test("A11-172: a claim read straight after a write by another identity sees the write, with the wrapper's read cache on", async () => {
  const { scheduler, reviewer, listings } = github();
  const entries = async () => {
    const read = await readReviewClaims(REPO, SHA, asAsync(scheduler));
    assert.ok("entries" in read, `the read was answered: ${JSON.stringify(read)}`);
    return read.entries;
  };
  assert.deepEqual(await entries(), [], "the first read, as the scheduler: the head has no claim");
  assert.equal(await writeReviewClaim({ repository: REPO, head: SHA, description: claimDescriptionOf({ instance: "work", now: NOW }), environment: {} }, asAsync(reviewer)), null);
  const after = await entries();
  assert.deepEqual(after.map((entry) => entry.description), [claimDescriptionOf({ instance: "work", now: NOW })], "the read-back, as the scheduler, straight after the reviewer's write, lists the claim");
  assert.equal(listings(), 2, "both reads reached GitHub: neither was served from the store");
  const again = await entries();
  assert.equal(again.length, 1, "and an identical read inside the cache's seconds is read again too");
  assert.equal(listings(), 3);
});

test("A11-172: POSITIVE CONTROL: a plain GET of the same path, as the claim used to read it, returns the list from before the write", async () => {
  const { scheduler, reviewer, listings } = github();
  const plain = () => scheduler(["api", "--paginate", STATUSES_PATH]);
  assert.equal(plain(), "", "the first read: nothing is claimed");
  await writeReviewClaim({ repository: REPO, head: SHA, description: claimDescriptionOf({ instance: "work", now: NOW }), environment: {} }, asAsync(reviewer));
  assert.equal(plain(), "", "the cache is on: the scheduler's second read is the first one's answer, though the head now holds a claim");
  assert.equal(listings(), 1, "and it never reached GitHub");
});
