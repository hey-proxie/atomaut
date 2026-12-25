// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- `gh` is never reached: the in-process cases run on a code host whose runner counts the calls it is asked, and the two cases that start the gate's process put a stub `gh` first on PATH that only counts.
/**
 * agent-org#1095: THE GATE ASKS AN IDENTICAL READ ONCE A TICK.
 *
 * `GATE OUT OF BUDGET` repeated every tick (30 in 3 h) with 567 to 745 `gh` calls, the same `pr list --state merged --limit 100` eight times in one tick. Pinned
 * through `defaultRun` itself, over a code host whose runner (`gateRun`, `runTogether`) counts its calls and answers with the count so a stale answer is visible. The memo is the CORE's policy and the answers
 * are never GitHub's (a counter), so no case here depends on a wire format; the two that start the gate's own process keep a stub `gh` on PATH, since a process can only be started over a real command:
 *   - the same argv twice is one call; a different argv, or the same argv aimed at another repository, is two;
 *   - a write between two identical reads makes two, and the control without the write makes one;
 *   - a refusal is never kept, and the memo is off in a process that is not the gate (a CLI importing the reads);
 *   - `runBatch` and `capturedRun` share the one memo, and a batch holding a write forgets it;
 *   - the gate's own process holds it from import and says so as it ends, and a process that is not the gate does neither;
 *   - `readOnlyGh` tells the calls the gate makes apart, a call it cannot show to be a read being a write.
 */
import { afterEach, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { capturingStderr, defaultRun, holdReadMemo, releaseReadMemo, inRepository, readMemoReading, readOnlyGh, runBatch } from "./work-gate/reads/read-memo-and-exit.ts";
import { forgetActivation, substituteCodeHost } from "./plugins/active.ts";
import { createFakeCodeHost } from "./plugins/fakes/code-host.ts";
import type { ImportedRun, SharedState, StdoutAnswer } from "./work-gate-read-memo.types.ts";

const scratch = { dir: "", log: "" };
const saved = { PATH: process.env.PATH, GH_STUB_LOG: process.env.GH_STUB_LOG };

/** What the runner was asked, as `<repository>|<argv>` (the repository is the ambient one's when none is aimed), and what it refuses: its first call, or every call whose first word is `refusing`. */
const shared: SharedState = { asked: [], refusing: { first: false, head: null } };

const isRefused = (arguments_: string[]): boolean => (shared.refusing.first && shared.asked.length <= 1) || arguments_[0] === shared.refusing.head;

/** The code host the gate's executor asks for its `gh`: its runner answers `answer-<n>` (its own call count), as the stub script does for the process cases, and refuses what `refusing` names. */
function hostWithCountingRunner() {
  const host = createFakeCodeHost();
  host.rows!.gateRun = countingRun;
  host.rows!.runTogether = ({ calls: sent }) => sent.map(({ args, repo }) => {
    try { return { stdout: countingAnswer(args, repo) }; } catch { return { failed: true as const, stdout: "", stderr: "refused", status: 1 }; }
  });
  return host;
}

/** The run the gate's executor is handed: the counting answer, for any repository. */
function countingRun() {
  return countingAnswer;
}

/**
 * The answer of the counting runner: the call is noted, and a refused one throws.
 * @param commandArguments the arguments of the `gh` call
 * @param repository the repository the call is aimed at, or empty for the ambient one
 */
function countingAnswer(commandArguments: string[], repository = ""): string {
  shared.asked.push(`${repository}|${commandArguments.join(" ")}`);
  if (isRefused(commandArguments)) throw new Error("refused");
  return `answer-${shared.asked.length}\n`;
}

beforeEach(() => {
  shared.asked = [];
  shared.refusing = { first: false, head: null };
  substituteCodeHost(hostWithCountingRunner());
  scratch.dir = mkdtempSync(join(tmpdir(), "read-memo-"));
  scratch.log = join(scratch.dir, "calls.log");
  writeFileSync(scratch.log, "");
  writeFileSync(join(scratch.dir, "gh"), `#!/bin/sh
echo "$GH_REPO|$*" >> "$GH_STUB_LOG"
n=$(wc -l < "$GH_STUB_LOG" | tr -d ' ')
echo "answer-$n"
`);
  chmodSync(join(scratch.dir, "gh"), 0o755);
  process.env.PATH = `${scratch.dir}:${saved.PATH}`;
  process.env.GH_STUB_LOG = scratch.log;
  delete process.env.GH_REPO;
});

afterEach(() => {
  releaseReadMemo();
  forgetActivation();
  process.env.PATH = saved.PATH;
  if (saved.GH_STUB_LOG === undefined) delete process.env.GH_STUB_LOG; else process.env.GH_STUB_LOG = saved.GH_STUB_LOG;
  rmSync(scratch.dir, { recursive: true, force: true });
});

const calls = () => shared.asked;
/** The calls the stub `gh` of a started process logged. */
const processCalls = () => readFileSync(scratch.log, "utf8").split("\n").filter((line) => line !== "");
const LIST = ["pr", "list", "--state", "merged", "--limit", "100"];

test("the same read argv twice makes one underlying call, and the second answer is the first", () => {
  holdReadMemo();
  const first = defaultRun(LIST);
  const second = defaultRun(LIST);
  assert.equal(calls().length, 1);
  assert.equal(second, first);
  assert.deepEqual(readMemoReading(), { hits: 1, held: 1 });
});

test("CONTROL: with the memo off the same read twice makes two calls, so the memo is what makes it one", () => {
  releaseReadMemo();
  defaultRun(LIST);
  defaultRun(LIST);
  assert.equal(calls().length, 2);
});

test("this process is not the gate, so the memo is off until it is held: a CLI that imports the reads never serves a stale answer", () => {
  assert.equal(readMemoReading().held, 0);
  defaultRun(LIST);
  defaultRun(LIST);
  assert.equal(calls().length, 2);
});

test("a different argv makes two calls", () => {
  holdReadMemo();
  defaultRun(LIST);
  defaultRun(["pr", "list", "--state", "open", "--limit", "20"]);
  assert.equal(calls().length, 2);
});

test("the same argv aimed at another repository is another read", () => {
  holdReadMemo();
  const here = defaultRun(LIST);
  const there = inRepository("a11ign/other", () => defaultRun(LIST));
  const thereAgain = inRepository("a11ign/other", () => defaultRun(LIST));
  assert.equal(calls().length, 2);
  assert.notEqual(there, here);
  assert.equal(thereAgain, there);
});

test("a write between two identical reads makes two calls (positive control: without the write, one)", () => {
  holdReadMemo();
  defaultRun(LIST);
  defaultRun(LIST);
  assert.equal(calls().length, 1, "control: no write between the reads");

  defaultRun(["issue", "comment", "7", "--body", "hello"]);
  defaultRun(LIST);
  assert.equal(calls().length, 3, "the write itself is a call, and the read after it is a fresh one");
  defaultRun(LIST);
  assert.equal(calls().length, 3, "the fresh read is held again");
});

test("a write that is refused still forgets: it may have landed before it failed", () => {
  holdReadMemo();
  defaultRun(LIST);
  shared.refusing.head = "issue";
  assert.throws(() => defaultRun(["issue", "edit", "7", "--add-label", "x"]));
  defaultRun(LIST);
  assert.equal(calls().length, 3);
});

test("a refusal is never kept: the read that failed is asked again", () => {
  holdReadMemo();
  shared.refusing.first = true;
  assert.throws(() => defaultRun(LIST));
  assert.equal(defaultRun(LIST), "answer-2\n");
  assert.equal(defaultRun(LIST), "answer-2\n");
  assert.equal(calls().length, 2);
});

test("`capturedRun` and `defaultRun` are one memo", () => {
  holdReadMemo();
  const first = defaultRun(LIST);
  assert.equal(capturingStderr(defaultRun)(LIST), first);
  assert.equal(calls().length, 1);
});

test("runBatch answers a read the memo holds without sending it, and a read asked twice in one batch is sent once", () => {
  holdReadMemo();
  const held = defaultRun(LIST);
  const open = ["pr", "list", "--state", "open", "--limit", "20"];
  const answers = runBatch([{ args: LIST, repo: undefined }, { args: open, repo: undefined }, { args: open, repo: undefined }]);
  assert.equal(calls().length, 2, "one for the held read's first ask, one for `open`, none for its repeat");
  assert.deepEqual(answers[0], { stdout: held });
  assert.deepEqual(answers[1], answers[2]);
  assert.equal(defaultRun(open), (answers[1] as StdoutAnswer).stdout, "a batch's answer is held for `defaultRun` too");
  assert.equal(calls().length, 2);
});

test("a batch that holds a write forgets, and keeps none of its reads", () => {
  holdReadMemo();
  defaultRun(LIST);
  runBatch([{ args: ["issue", "edit", "7", "--add-label", "x"], repo: undefined }, { args: ["issue", "view", "7"], repo: undefined }]);
  assert.equal(calls().length, 3);
  defaultRun(LIST);
  defaultRun(["issue", "view", "7"]);
  assert.equal(calls().length, 5, "both are asked again after the batch");
});

/**
 * Imports the reads in a fresh process whose `argv[1]` is `entry`, asks the same read twice, and reports what the stub `gh` was asked and what the process said.
 * Importing `reads.ts` is what holds the memo in that process.
 * @param entry the script path the process is made to believe it was started as
 */
function importedAs(entry: string): ImportedRun {
  const code = `const [entry, readsPath, exitPath] = process.argv.slice(1);
    process.argv[1] = entry;
    await import("file://" + readsPath);
    const reads = await import("file://" + exitPath);
    reads.defaultRun(["pr", "list", "--state", "merged", "--limit", "100"]);
    reads.defaultRun(["pr", "list", "--state", "merged", "--limit", "100"]);`;
  const reads = fileURLToPath(new URL("./work-gate/reads.ts", import.meta.url));
  const exit = fileURLToPath(new URL("./work-gate/reads/read-memo-and-exit.ts", import.meta.url));
  const result = spawnSync(process.execPath, ["--input-type=module", "-e", code, entry, reads, exit], { encoding: "utf8", env: process.env });
  assert.equal(result.status, 0, result.stderr);
  return { asked: processCalls().length, said: result.stderr };
}

test("the gate's process holds the memo from import and says what it answered as it ends", () => {
  const { asked, said } = importedAs(fileURLToPath(new URL("./work-gate.ts", import.meta.url)));
  assert.equal(asked, 1);
  assert.match(said, /read memo: 1 identical read\(s\) answered from memory, 1 distinct answer\(s\) held/);
});

test("CONTROL: a process that imports the reads and is not the gate makes both calls and says nothing", () => {
  const { asked, said } = importedAs(fileURLToPath(new URL("./row-claim.ts", import.meta.url)));
  assert.equal(asked, 2);
  assert.doesNotMatch(said, /read memo/);
});

test("readOnlyGh: the reads the gate makes are reads, and everything it cannot show to be one is a write", () => {
  const reads = [
    LIST,
    ["issue", "view", "7", "--json", "labels"],
    ["api", "graphql", "-f", "query=query { viewer { login } }"],
    ["api", "repos/a/b/pulls/7/commits", "--paginate", "--jq", ".[].sha"],
    ["api", "--method", "GET", "repos/a/b/issues", "-f", "state=closed", "-f", "per_page=100"],
    ["api", "-XGET", "repos/a/b/releases"],
    ["api", "-H", "Accept: application/vnd.github.diff", "repos/a/b/compare/main...x"],
    ["run", "view", "123"],
    ["label", "list", "--json", "name"],
  ];
  const writes = [
    ["issue", "comment", "7", "--body", "x"],
    ["issue", "edit", "7", "--add-label", "x"],
    ["pr", "merge", "7", "--auto"],
    ["api", "graphql", "-f", "query=mutation { addLabelsToLabelable(input: {}) { clientMutationId } }"],
    ["api", "--method", "POST", "repos/a/b/issues/7/comments", "-f", "body=x"],
    ["api", "-X", "DELETE", "repos/a/b/git/refs/heads/x"],
    ["api", "--method=PATCH", "repos/a/b/issues/7"],
    ["api", "repos/a/b/issues/7/comments", "-f", "body=x"],
    ["api", "repos/a/b/issues", "--input", "body.json"],
    ["label", "create", "x"],
    ["project", "item-edit", "1"],
    ["something", "new"],
    [],
  ];
  for (const arguments_ of reads) assert.equal(readOnlyGh(arguments_), true, `read: gh ${arguments_.join(" ")}`);
  for (const arguments_ of writes) assert.equal(readOnlyGh(arguments_), false, `write: gh ${arguments_.join(" ")}`);
});
