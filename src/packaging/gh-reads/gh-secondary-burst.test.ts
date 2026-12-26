// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- every `gh` here is an injected runner or answered in this process; nothing reaches the network.
/**
 * (#1518) THE GATE'S HALF of the secondary-limit rules, decided in this process: (d) how a retried call is filed, (e) the pool reader's probe, (f) the tick's default reader and (g) a code host that cannot be loaded.
 * The wrapper's half, (a) and (b), runs the real script in `gh-secondary-burst.e2e.test.ts`, which tells each letter.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { temporaryDirectory, temporaryDirectoryForFile } from "../../lib/temporary-fixture.ts";
import { answeringProgramsSync } from "../../lib/stand-ins/stand-in-programs.test.support.ts";
import { forgetActivation, substituteCodeHost } from "../../plugins/active.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import { ghQueueTick } from "../../gh-ledger/queue-tick.ts";
import { poolLeftOfQueued, QUEUE_DIR, readQueue, retryDue, spawnQueued } from "../../gh-ledger/retry-queue.ts";
import { corePoolProbe } from "../../ticket-port/core-pool-probe.ts";
import { poolProbeAnswer as probeOf } from "../row-state/rows-by-label-fixtures.ts";
import type { Asked } from "../../lib/stand-ins/stand-in-programs.test.support.types.ts";
import type { NoReadingInput, PoolReadingsInput, RunStep } from "./gh-secondary-burst.types.ts";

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

for (const [name, left, kind] of [
  ["(f) ghQueueTick's default reader: a queued call refused again on the tick is SECONDARY when the pool has calls left", 4560, "secondary"],
  ["(f) POSITIVE CONTROL: the same tick with the pool at zero stays PRIMARY", 0, "primary"],
] as const) {
  test(name, () => {
    const home = temporaryDirectory("gh-secondary-tick-");
    const directory = join(home, "workers", "gh", QUEUE_DIR);
    queuedCall(directory);
    const probes: string[] = [];
    const run = (_call: unknown, argv: string[]) => {
      if (argv.join(" ") !== corePoolProbe().join(" ")) return { status: 1, stderr: INSTALLATION_REFUSAL };
      probes.push(argv.join(" "));
      return { status: 0, stderr: "", stdout: probeOf(left) };
    };
    ghQueueTick({ home, nowMs: 1_000_600_000, run });
    assert.equal(readQueue(directory)[0].kind, kind, "the requeued entry carries the kind the tick's reading gives");
    assert.equal(probes.length, 1, "the pool is read once, as the account whose queue it is");
  });
}

function assertPoolReadings({ reading, call, cfg, asked, fallSilent }: PoolReadingsInput): void {
  assert.equal(reading(call, INSTALLATION_REFUSAL), 4560, "the core pool's reading");
  assert.equal(asked[0], `${cfg} api user -i`, "the core probe, as the account whose queue this is");
  assert.equal(reading(call, "GraphQL: API rate limit exceeded for user ID 1"), 4560, "a GraphQL refusal reads the GraphQL pool");
  assert.match(asked.join("\n"), /api graphql/, "and sends the GraphQL probe");
  fallSilent();
  assert.equal(reading(call, INSTALLATION_REFUSAL), null, "no answer is no reading, never a zero");
}

test("(e) the gate's pool reader sends the wrapper's probe as the entry's account, and reads the pool it answers, or nothing", () => {
  const config = join(temporaryDirectory("gh-secondary-reader-"), "cfg");
  const call = queuedCall(join(config, QUEUE_DIR));
  const asked: string[] = [];
  const answer = { stdout: probeOf(4560) };
  const gh = ({ file, args, env }: Asked) => {
    if (file !== "gh") return undefined;
    asked.push(`${env.GH_CONFIG_DIR} ${args.join(" ")}`);
    return answer;
  };
  const fallSilent = () => void (answer.stdout = "");
  answeringProgramsSync(gh, () => assertPoolReadings({ reading: poolLeftOfQueued(spawnQueued), call, cfg: config, asked, fallSilent }));
});

function withRowlessCodeHost(run: RunStep): void {
  try {
    substituteCodeHost({ ...createFakeCodeHost(), rows: undefined });
    run();
  } finally {
    forgetActivation();
  }
}

function assertNoReadingWithoutHost({ reading, call, asked }: NoReadingInput): void {
  assert.equal(reading(call, INSTALLATION_REFUSAL), null, "the host asked has no rows, so there is no core probe to send: no reading, not a throw");
  assert.equal(reading(call, "GraphQL: API rate limit exceeded for user ID 1"), null, "nor a GraphQL probe: it is the code host's too, and a GraphQL refusal gets no reading, not a throw");
  assert.deepEqual(asked, [], "and nothing was sent");
}

test("(g) A11-160: both pools' probes are the code host's, so a code host that cannot be loaded gives no reading for either, and nothing is sent", () => {
  const call = queuedCall(join(temporaryDirectory("gh-secondary-no-host-"), QUEUE_DIR));
  const asked: string[][] = [];
  const reading = poolLeftOfQueued((_call, argv) => {
    asked.push(argv);
    return { status: 0, stderr: "", stdout: probeOf(4560) };
  });
  withRowlessCodeHost(() => assertNoReadingWithoutHost({ reading, call, asked }));
  assert.equal(reading(call, "GraphQL: API rate limit exceeded for user ID 1"), 4560, "CONTROL: with the code host back, the same refusal reads the GraphQL pool");
});
