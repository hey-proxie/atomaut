/**
 * no-token: gh -- the retry runs against a stub `gh` first on PATH, and the wrapper against a stub `gh-real`; no real `gh` starts and nothing reaches the network or any account's config.
 *
 * (#4898) The gate's retry makes a queued call after the reset and not before, and what happens when it is refused again or fails otherwise.
 * The gate's `gh` takes the account from the directory it was found in. The retry's process is the code host's, while the account, directory, stdin and bound are the retry's, and they reach `gh` as they did through `spawnSync`.
 */

import { attachFollowUps, retryDue, readQueue, QUEUED_EXIT, QUEUE_DIR, spawnQueued } from "./retry-queue.ts";
import type { QueuedCall, QueuedCallOverrides, CommandAnswer, EnvironmentBody, RunQueued } from "./retry-queue.types.ts";
import { mkdirSync, writeFileSync, readdirSync, readFileSync, existsSync, chmodSync, rmSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { temporaryDirectoryForFile, temporaryDirectory } from "../lib/tmp-fixture.ts";
import assert from "node:assert/strict";
import { REST_REFUSAL, inOneHour, host, GRAPHQL_REFUSAL, WRAPPER } from "./wrapper-host-fixture.ts";
import { spawnSync } from "node:child_process";
import { ghQueueTick } from "./queue-tick.ts";

const entryIn = (directory: string, over: QueuedCallOverrides): QueuedCall => {
  mkdirSync(directory, { recursive: true });
  const call = { dir: directory, argv: ["issue", "comment", "7", "--body", "hello"], followUps: [], queuedAtS: 1_000_000, resetAtS: 1_000_600, attempts: 0, kind: "primary" as const,
    resource: "graphql", cwd: "", workspace: "-", session: "-", ...over };
  writeFileSync(join(directory, `${call.id}.argv`), call.argv.map((a) => `${a}\0`).join(""));
  writeFileSync(join(directory, `${call.id}.meta`), `queuedAt\t${call.queuedAtS}\nresetAt\t${call.resetAtS}\nattempts\t${call.attempts}\nkind\t${call.kind}\nresource\t${call.resource}\ncwd\t${call.cwd}\nworkspace\t${call.workspace}\nsession\t${call.session}\n`);
  if (over.followUps) attachFollowUps({ dir: directory, id: call.id }, over.followUps);
  return call;
};
const AT = (seconds: number) => seconds * 1000;
const recorder = (answer: CommandAnswer) => {
  const seen: string[][] = [];
  const run: RunQueued = (_call, argv) => { seen.push(argv); return answer(argv); };
  return { seen, run };
};
const setEnvironment = (environment: Record<string, string>): NodeJS.ProcessEnv => {
  const saved = { ...process.env };
  Object.assign(process.env, environment);
  return saved;
};
const restoreEnvironment = (environment: Record<string, string>, saved: NodeJS.ProcessEnv): void => {
  for (const key of Object.keys(environment)) {
    if (saved[key] === undefined) delete process.env[key];
    else process.env[key] = saved[key];
  }
};
const withEnvironment = (environment: Record<string, string>, body: EnvironmentBody): void => {
  const saved = setEnvironment(environment);
  try {
    body();
  } finally {
    restoreEnvironment(environment, saved);
  }
};

test("#4898: the retry makes nothing BEFORE the reset and makes the call AFTER it, once, and clears it", () => {
  const directory = join(temporaryDirectoryForFile("gh-queue-retry-"), "q1");
  entryIn(directory, { id: "1000000-1" });
  const early = recorder(() => ({ status: 0, stderr: "" }));
  assert.deepEqual(retryDue(directory, { nowMs: AT(1_000_599), run: early.run }), []);
  assert.equal(early.seen.length, 0, "nothing is made before the reset");
  assert.equal(readQueue(directory).length, 1, "and the entry is still there");

  const late = recorder(() => ({ status: 0, stderr: "" }));
  const outcomes = retryDue(directory, { nowMs: AT(1_000_600), run: late.run });
  assert.deepEqual(late.seen, [["issue", "comment", "7", "--body", "hello"]], "the same arguments, made once");
  assert.deepEqual(outcomes.map((o) => o.event), ["completed"]);
  assert.equal(readQueue(directory).length, 0);
  assert.deepEqual(readdirSync(directory), [], "every file of the entry is gone");
});

test("#4898: follow-ups run after a success, in order, and NEVER after a refusal; one that fails does not stop the next", () => {
  const directory = join(temporaryDirectoryForFile("gh-queue-then-"), "q2");
  const steps = [["pr", "merge", "--auto", "--merge"], ["label", "create", "session:x"], ["pr", "edit", "--add-label", "session:x"]];
  entryIn(directory, { id: "1000000-2", argv: ["pr", "create", "--title", "t"], followUps: steps });
  const refused = recorder(() => ({ status: 1, stderr: REST_REFUSAL }));
  const again = retryDue(directory, { nowMs: AT(1_000_700), run: refused.run });
  assert.deepEqual(refused.seen, [["pr", "create", "--title", "t"]], "only the call itself: the arm of a PR that does not exist is never made");
  assert.deepEqual(again.map((o) => o.event), ["requeued"]);

  const [held] = readQueue(directory);
  assert.equal(held.attempts, 1);
  assert.equal(held.resetAtS, 1_000_700 + 240, "backs off: 120 s doubled for the second attempt");
  assert.deepEqual(held.followUps, steps, "the follow-ups stay with it");
  assert.equal(held.queuedAtS, 1_000_000, "the age is kept, so a call that keeps being refused still ages out");

  const ok = recorder((argv) => (argv[0] === "label" ? { status: 1, stderr: "label exists" } : { status: 0, stderr: "" }));
  const done = retryDue(directory, { nowMs: AT(held.resetAtS), run: ok.run });
  assert.deepEqual(ok.seen, [["pr", "create", "--title", "t"], ...steps], "the call, then each follow-up, in order");
  assert.equal(done[0].event, "completed");
  assert.match(done[0].detail, /follow-up\(s\) FAILED: label create/);
  assert.equal(readQueue(directory).length, 0);
});

test("#4898: a failure that is no rate limit, and a call too old, are kept in failed/ with the reason and are NOT made again", () => {
  const directory = join(temporaryDirectoryForFile("gh-queue-fail-"), "q3");
  entryIn(directory, { id: "1000000-3" });
  const notFound = recorder(() => ({ status: 1, stderr: "gh: Could not resolve to an Issue (HTTP 404)" }));
  const [outcome] = retryDue(directory, { nowMs: AT(1_000_700), run: notFound.run });
  assert.equal(outcome.event, "failed");
  assert.equal(readQueue(directory).length, 0);
  assert.match(readFileSync(join(directory, "failed", "1000000-3.why"), "utf8"), /exit 1: gh: Could not resolve/);
  assert.ok(existsSync(join(directory, "failed", "1000000-3.argv")), "the call is kept for a person to read");

  entryIn(directory, { id: "1000000-4" });
  const stale = recorder(() => ({ status: 0, stderr: "" }));
  const [old] = retryDue(directory, { nowMs: AT(1_000_000 + 7 * 3600), run: stale.run });
  assert.equal(old.event, "failed");
  assert.equal(stale.seen.length, 0, "a write seven hours old is not made on a guess");

  entryIn(directory, { id: "1000000-5" });
  const killed = recorder(() => ({ status: null, stderr: "" }));
  assert.match(retryDue(directory, { nowMs: AT(1_000_700), run: killed.run })[0].detail, /may have been sent, so it is not made again/);
});

test("#4898: a torn entry (no meta, or no argv) is skipped, never guessed at; at most `limit` calls are made in one tick, oldest first", () => {
  const directory = join(temporaryDirectoryForFile("gh-queue-torn-"), "q4");
  mkdirSync(directory, { recursive: true });
  writeFileSync(join(directory, "1-1.argv"), "issue\0comment\0");
  writeFileSync(join(directory, "1-2.meta"), "queuedAt\t1\nresetAt\t2\n");
  assert.deepEqual(readQueue(directory), []);
  for (const [n, queuedAtS] of [[3, 1_000_300], [4, 1_000_100], [5, 1_000_200]]) entryIn(directory, { id: `1-${n}`, queuedAtS, resetAtS: 1_000_400 });
  const recording = recorder(() => ({ status: 0, stderr: "" }));
  const outcomes = retryDue(directory, { nowMs: AT(1_001_000), run: recording.run, limit: 2 });
  assert.deepEqual(outcomes.map((o) => o.id), ["1-4", "1-5"], "the two oldest");
  assert.deepEqual(readQueue(directory).map((c) => c.id), ["1-3"]);
});

test("#4898 END TO END: a refused `gh` write is queued by the wrapper, the gate's tick makes it after the reset from its own directory with its stdin, and clears it", () => {
  const reset = inOneHour();
  const rig = host({ reply: GRAPHQL_REFUSAL, status: 1, headers: `X-Ratelimit-Reset: ${reset}\n` });
  const home = join(rig.root, "home");
  const account = join(home, "workers", "gh");
  mkdirSync(account, { recursive: true });
  writeFileSync(join(account, "hosts.yml"), "github.com:\n    user: a11ign-ai-workers\n    oauth_token: not-a-token\n");
  const bin = join(rig.root, "bin");
  mkdirSync(bin);
  writeFileSync(join(bin, "gh"), `#!/bin/sh\nA11Y_GH_REAL=${rig.stub} A11Y_GH_READ_CACHE=off A11Y_GH_LEDGER=${join(account, "gh-calls.tsv")} exec sh ${WRAPPER} "$@"\n`);
  chmodSync(join(bin, "gh"), 0o755);

  const first = spawnSync("sh", [WRAPPER, "issue", "comment", "7", "--body-file", "-"], { encoding: "utf8", input: "the comment", cwd: rig.root,
    env: { PATH: process.env.PATH ?? "", A11Y_GH_REAL: rig.stub, GH_CONFIG_DIR: account, HERDR_WORKSPACE_ID: "w9", A11Y_GH_READ_CACHE: "off", A11Y_GH_LEDGER: join(account, "gh-calls.tsv") } });
  assert.equal(first.status, QUEUED_EXIT);
  assert.equal(readQueue(join(account, QUEUE_DIR)).length, 1);
  const before = rig.calls();

  const tickEnvironment = { PATH: `${bin}:${process.env.PATH}`, A11Y_GH_QUEUE_HOME: home };
  withEnvironment(tickEnvironment, () => {
    assert.deepEqual(ghQueueTick({ home, nowMs: (reset + 4) * 1000 }), [], "before the reset: nothing is asked of GitHub");
    assert.equal(rig.calls(), before);

    rig.set({ reply: "", status: 0 });
    const said = ghQueueTick({ home, nowMs: (reset + 6) * 1000 });
    assert.equal(said.length, 1);
    assert.match(said[0], /completed .* \[issue comment\]/);
  });
  const made = rig.calls().slice(before.length);
  assert.match(made, /ARGS<issue><comment><7><--body-file><->/, "the same call");
  assert.match(made, new RegExp(`CWD ${RegExp.escape(rig.root)}`), "from the directory it was made in");
  assert.match(made, /IN the comment/, "with the stdin it was given");
  assert.equal(readQueue(join(account, QUEUE_DIR)).length, 0);
  assert.equal(ghQueueTick({ home, nowMs: (reset + 600) * 1000 }).length, 0, "and it is made once");
});

test("A11-160: spawnQueued runs `gh` as the queue's account, from the call's directory, with its stdin and its session, and answers how it ended", () => {
  const root = temporaryDirectory("gh-ledger-spawn-queued-");
  const bin = join(root, "bin");
  const queue = join(root, "cfg", QUEUE_DIR);
  const cwd = join(root, "work");
  mkdirSync(bin);
  mkdirSync(queue, { recursive: true });
  mkdirSync(cwd);
  writeFileSync(join(bin, "gh"), ["#!/bin/sh", "pwd", "echo \"cfg=$GH_CONFIG_DIR retry=$A11Y_GH_QUEUE_RETRY ws=$HERDR_WORKSPACE_ID session=$CLAUDE_CODE_SESSION_ID pr_open=$A11Y_PR_OPEN\"", "echo \"args=$*\"", "cat", "echo \"fatal: nope\" >&2", "exit 3", ""].join("\n"), { mode: 0o755 });
  writeFileSync(join(queue, "5-1.stdin"), "the comment\nbody");
  const call = (over: Partial<QueuedCall>): QueuedCall => ({ id: "5-1", dir: queue, argv: ["issue", "comment", "7", "--body-file", "-"], followUps: [], queuedAtS: 5, resetAtS: 6, attempts: 0, kind: "primary", resource: "graphql", cwd, workspace: "w9", session: "s1", ...over }) as QueuedCall;
  withEnvironment({ PATH: `${bin}:${process.env.PATH}` }, () => {
    const made = spawnQueued(call({}), ["issue", "comment", "7", "--body-file", "-"]);
    assert.equal(made.status, 3, "its exit status, as `spawnSync` gave it");
    assert.deepEqual(made.stdout?.split("\n"), [cwd, `cfg=${join(root, "cfg")} retry=1 ws=w9 session=s1 pr_open=`, "args=issue comment 7 --body-file -", "the comment", "body"], "the call's directory, the account whose queue it is, its workspace and session, and the stdin it was queued with");
    assert.equal(made.stderr, "fatal: nope\n", "its stderr, for the refusal the retry reads");
    const created = spawnQueued(call({ argv: ["pr", "create", "--title", "t"], workspace: "-", session: "-" }), ["pr", "create", "--title", "t"]);
    assert.match(created.stdout ?? "", /pr_open=1/, "a queued `pr create` carries the opener's flag (a call with no workspace or session sets neither, and the ambient ones stand, as before)");
    const gone = spawnQueued(call({ cwd: join(root, "gone") }), ["issue", "view", "1"]);
    assert.deepEqual(gone, { status: 1, stderr: `the directory the call was made from is gone: ${join(root, "gone")}` }, "a directory that is gone is a failure, and nothing is started");
    rmSync(join(queue, "5-1.stdin"));
    assert.match(spawnQueued(call({}), ["issue", "view", "1"]).stdout ?? "", /args=issue view 1\n$/, "a call with no stdin file is handed an empty one");
  });
});
