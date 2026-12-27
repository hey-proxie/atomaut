/**
 * (#1518) THE GATE'S HALF of the secondary-limit rules, decided in this process: (d) how a retried call is filed, (e) the pool reader's probe, (f) the tick's default reader and (g) a code host that cannot be loaded.
 * The wrapper's half, (a) and (b), runs the real script in `gh-secondary-burst.e2e.test.ts`, which tells each letter.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { temporaryDirectoryForFile } from "../../lib/temporary-fixture.ts";
import { QUEUE_DIR, readQueue, retryDue } from "../../gh-ledger/retry-queue.ts";

const INSTALLATION_REFUSAL = "gh: API rate limit exceeded for installation ID 170075049";
const SECONDARY_REFUSAL = "gh: You have exceeded a secondary rate limit. Please wait a few minutes before you try again. (HTTP 403)";

/**
 * A queued call as `plugins/github/wrapper/gh` writes it, filed `primary`: the kind its first refusal had when the pool was at zero.
 * @param directory the queue directory the call is written into
 */
function queuedCall(directory: string) {
  mkdirSync(directory, { recursive: true });
  writeFileSync(join(directory, "1000000-1.argv"), ["issue", "comment", "7", "--body", "x"].map((a) => `${a}\0`).join(""));
  writeFileSync(join(directory, "1000000-1.meta"), "queuedAt\t1000000\nresetAt\t1000600\nattempts\t0\nkind\tprimary\nresource\tgraphql\ncwd\t\nworkspace\t-\nsession\t-\n");
  return readQueue(directory)[0];
}

for (const [name, stderr, left, kind, reads] of [
  ["(d) a queued call refused AGAIN by an hourly limit with calls left is SECONDARY when the gate retries it", INSTALLATION_REFUSAL, 4560, "secondary", 1],
  ["(d) POSITIVE CONTROL: the same retry with the pool at zero stays PRIMARY", INSTALLATION_REFUSAL, 0, "primary", 1],
  ["(d) a secondary phrase on a retry is SECONDARY, and the pool is not read for it", SECONDARY_REFUSAL, 4560, "secondary", 0],
] as const) {
  test(name, () => {
    const directory = join(temporaryDirectoryForFile("gh-secondary-retry-"), QUEUE_DIR);
    queuedCall(directory);
    const asked: string[] = [];
    const outcomes = retryDue(directory, {
      nowMs: 1_000_600_000,
      run: () => ({ status: 1, stderr }),
      poolLeftOf: (_call, text) => { asked.push(text); return left; },
    });
    assert.equal(outcomes[0].event, "requeued", outcomes[0].detail);
    assert.equal(readQueue(directory)[0].kind, kind, "the requeued entry carries the kind the refusal has now");
    assert.equal(asked.length, reads, "the pool is read once for an hourly phrase, never for a secondary one");
  });
}
