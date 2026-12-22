import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpDir, tmpDirForFile } from "../lib/tmp-fixture.ts";
import { answerChecks } from "./pool-checks.ts";
import { createFakeCodeHost } from "../plugins/fakes/code-host.ts";
import type { PullFeedback } from "../plugins/contracts/code-host.ts";
import type { Entry } from "./queue/queue-entries-and-outcomes.ts";
import type { PoolContext } from "./pool-context.ts";

const URL_1 = "https://github.com/a11ign/agent-org/pull/1946";
const HEAD = "fc707690".padEnd(40, "0");
const SUITE_JOB = "https://github.com/a11ign/agent-org/actions/runs/40382975143/job/2";
const NOW = Date.parse("2026-12-22T12:00:00Z");
const MINUTE = 60_000;
const BOARD = "x-scheduler[bot]";
const WORKERS = "x-workers[bot]";
const NOT_MINE = "No change: this failure is unrelated to my change, it is the runner's.";

/** A copy of the fixture host whose scheduler and workers are two Apps. The host declaration is read once per process, on first use, so it is laid before any test runs. */
function appHost(): string {
  const fixture = JSON.parse(readFileSync(process.env.ATOMAUT_HOST ?? "", "utf8")) as Record<string, unknown>;
  const path = join(tmpDirForFile("unrelated-reply-host-"), "host.json");
  const app = (slug: string) => ({ mode: "github-apps", appId: "1", keyPath: `/scratch/${slug}.pem`, slug });
  writeFileSync(path, JSON.stringify({ ...fixture, github: { identity: { scheduler: app("x-scheduler"), workers: app("x-workers") } } }));
  return path;
}
process.env.ATOMAUT_HOST = appHost();

const red: PullFeedback = {
  state: "open", feedbackAt: null, authors: [], failing: ["suite (2)"], failures: [{ name: "suite (2)", detailsUrl: SUITE_JOB }], failedAt: null, conflicting: false,
  mergeable: true, head: HEAD, approvedAtHead: false, base: "main", files: [], filesComplete: true, pendingRequired: [],
};

/** The board's answer to a red check after a round ended with no push and one "not mine" reply by `author`: the reruns the host was asked for, and the record of the head. */
async function answerAfterReplyBy(author: string) {
  const host = createFakeCodeHost();
  host.checksAndClaims.logs.set(SUITE_JOB, "FAIL  src/a.test.ts > a test");
  host.seedPull("a11ign/agent-org", 1946, { head: HEAD });
  host.pullAt(URL_1)!.replies = [{ author, at: NOW - 5 * MINUTE, url: `${URL_1}#issuecomment-1`, text: NOT_MINE }];
  const ctx = { codeHost: host, now: () => NOW, flakes: { record: () => undefined, view: () => [] }, repliesRead: new Set<string>(), ownLogin: { value: BOARD } } as unknown as PoolContext;
  const entry = { ticket: { key: "A11-294", description: "" }, paths: [], phase: "finished", startedAt: NOW - 30 * MINUTE, outcome: { kind: "reviewed", prs: [{ repo: "agent-org", url: URL_1 }] },
    pullStates: { [URL_1]: "open" }, checkHeads: { [URL_1]: { head: HEAD, step: "round" } } } as unknown as Entry;
  const { heads } = await answerChecks(ctx, entry, [{ url: URL_1, read: red }]);
  return { reruns: host.checksAndClaims.reruns.length, step: heads[URL_1]?.step, rerunFor: heads[URL_1]?.rerun?.for };
}

test("HEY-256: the workers' App saying the failure is unrelated reruns the failed job once", async () => {
  assert.deepEqual(await answerAfterReplyBy(WORKERS), { reruns: 1, step: "rerun", rerunFor: "reply" });
});

test("HEY-256: the same words by another account rerun nothing", async () => {
  assert.equal((await answerAfterReplyBy("x-reviewer[bot]")).reruns, 0);
});

test("HEY-256: the board's own login still counts where the workers are another App", async () => {
  assert.equal((await answerAfterReplyBy(BOARD)).reruns, 1);
});

/** The source of a script that answers the same red check after a reply by the board's own login, and prints whether `review-trust.ts` threw as it loaded and how many reruns the host was asked for. It is run in a process of its own, because modules and the host declaration are cached per process. */
function boardReplyScript(): string {
  return `
    const threw = await import(${JSON.stringify(new URL("../review-trust.ts", import.meta.url).href)}).then(() => false, () => true);
    const { answerChecks } = await import(${JSON.stringify(new URL("./pool-checks.ts", import.meta.url).href)});
    const { createFakeCodeHost } = await import(${JSON.stringify(new URL("../plugins/fakes/code-host.ts", import.meta.url).href)});
    const host = createFakeCodeHost();
    host.checksAndClaims.logs.set(${JSON.stringify(SUITE_JOB)}, "FAIL  src/a.test.ts > a test");
    host.seedPull("a11ign/agent-org", 1946, { head: ${JSON.stringify(HEAD)} });
    host.pullAt(${JSON.stringify(URL_1)}).replies = [{ author: ${JSON.stringify(BOARD)}, at: ${NOW - 5 * MINUTE}, url: ${JSON.stringify(URL_1)}, text: ${JSON.stringify(NOT_MINE)} }];
    const ctx = { codeHost: host, now: () => ${NOW}, flakes: { record: () => undefined, view: () => [] }, repliesRead: new Set(), ownLogin: { value: ${JSON.stringify(BOARD)} } };
    const entry = { ticket: { key: "A11-294", description: "" }, paths: [], phase: "finished", startedAt: ${NOW - 30 * MINUTE}, checkHeads: { [${JSON.stringify(URL_1)}]: { head: ${JSON.stringify(HEAD)}, step: "round" } } };
    await answerChecks(ctx, entry, [{ url: ${JSON.stringify(URL_1)}, read: ${JSON.stringify(red)} }]);
    process.stdout.write(JSON.stringify({ threw, reruns: host.checksAndClaims.reruns.length }));
  `;
}

test("HEY-256: with no readable host declaration the board's own login still counts, and answering the checks does not throw", () => {
  const env = { ...process.env, ATOMAUT_HOST: join(tmpDir("no-host-"), "absent.json") };
  const printed = execFileSync(process.execPath, ["--input-type=module", "-e", boardReplyScript()], { env, encoding: "utf8" });
  assert.deepEqual(JSON.parse(printed.trim().split("\n").at(-1)!), { threw: true, reruns: 1 });
});
