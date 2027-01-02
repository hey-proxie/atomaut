import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { compareCodeUnits } from "../../src/lib/code-unit-order.ts";
import { fakePluginDependencies } from "../../src/plugins/fakes/dependencies.ts";
import { corePolicy } from "../../src/plugins/handed-to-plugins/policy.ts";
import type { ExecResult } from "../../src/plugins/manifest/dependencies.types.ts";
import { stackChecks } from "./checks/checks.ts";
import { createCodeHost } from "./code-host/code-host.ts";
import type { FileReader, HostOperation } from "./sync-gh-guard.types.ts";

const CHECKOUT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
/** What `gh extension list` prints of the stacking extension. */
const LISTING = "gh stack  github/gh-stack  v0.2.1\n";
/**
 * The synchronous spawns the modules are searched for. A synchronous spawn holds the process still for as long as `gh` takes, so every request, every queue write and every card waits behind it.
 */
const SYNC_SPAWN = /\b(?:spawnSync|execFileSync|execSync)\s*\(/;

/** The modules under `plugins/` that spawn synchronously, each with why it never runs on the instance's loop. Paths from the checkout's root. */
const SPAWNING_MODULES: Readonly<Record<string, string>> = {
  "plugins/linear/key.ts": "the macOS keychain's `security`, once, as the Linear key is read before the instance listens; it is no `gh`",
};

/** The operations of the code host whose `gh` still runs through the synchronous runner `gh` of `code-host/code-host.ts`, each with why it never holds the instance's loop. Every other operation answers a promise (`ASYNCHRONOUS_READS`, `ASYNCHRONOUS_EVENT_OPERATIONS`). */
const STILL_SYNCHRONOUS: Readonly<Record<string, string>> = {
  armMerge: "no caller on the instance's loop: `CodeHostPort.armMerge` is declared in `ticket-port/port.types.ts` and nothing in ticket mode calls it; row mode arms through `arm-pr.ts` in a process of its own",
};

const PULL = "https://github.com/owner/repo/pull/7";
const RUN = "https://github.com/owner/repo/actions/runs/1";
/**
 * The reads the board's sweeps make on every pass, with the arguments to ask them with. They are the call sites that held the loop (reviews, open pull requests, replies, feedback, CI spend, dependency pulls, merged findings).
 * The reviewer's start claims a head with `readReviewClaims` and `writeReviewClaim`: the port awaits them, so the start holds the loop for neither.
 */
const ASYNCHRONOUS_READS: Readonly<Record<string, HostOperation>> = {
  readOwnLogin: (host) => host.readOwnLogin(),
  readPullFeedback: (host) => host.readPullFeedback(PULL, "worker"),
  readReviewState: (host) => host.readReviewState(PULL),
  readApprovedUnqueued: (host) => host.readApprovedUnqueued(["owner/repo"]),
  readMergedPulls: (host) => host.readMergedPulls(["owner/repo"], { since: "2026-12-25T00:00:00Z", until: "2026-12-26T00:00:00Z" }),
  readPullState: (host) => host.readPullState(PULL),
  openPullUrlsOf: (host) => host.openPullUrlsOf("owner/repo"),
  readReplies: (host) => host.readReplies(PULL, { since: 0, authors: ["worker"] }),
  readBranchCi: (host) => host.readBranchCi("owner/repo", "main", new Map()),
  openDependencyPulls: (host) => host.openDependencyPulls("owner/repo"),
  readMergedFindings: (host) => host.readMergedFindings(PULL),
  readMergedDescription: (host) => host.readMergedDescription(PULL),
  readReviewClaims: (host) => host.readReviewClaims("owner/repo", "abc"),
  writeReviewClaim: (host) => host.writeReviewClaim({ repository: "owner/repo", head: "abc", description: "claimed", environment: {} }),
};

/**
 * The operations the board makes on an event (A11-395, code host 4.0), with the arguments to ask them with. Each answers a promise and reaches GitHub through `deps.execAsync` alone: a stack merge, a rerun, an update, a close or a comment held the loop for as long as `gh` took.
 * Built over an `exec` that fails the test when `gh` is run through it.
 */
const ASYNCHRONOUS_EVENT_OPERATIONS: Readonly<Record<string, HostOperation>> = {
  readQueueFailure: (host) => host.readQueueFailure(PULL, "0".repeat(40)),
  readQueuedHead: (host) => host.readQueuedHead(PULL, "0".repeat(40)),
  holdFromQueue: (host) => host.holdFromQueue(PULL, true),
  labelHoldReason: (host) => host.labelHoldReason(PULL, { put: "waits for review", takeOff: ["worker stopped"] }),
  readDefaultBranchRed: (host) => host.readDefaultBranchRed("owner/repo"),
  readArchiveState: (host) => host.readArchiveState?.("owner/repo") ?? Promise.resolve(null),
  readMergeFlow: (host) => host.readMergeFlow("owner/repo"),
  readClosedWork: (host) => host.readClosedWork(PULL),
  pullsNaming: (host) => host.pullsNaming("NBF-1", ["owner/repo"]),
  sweepRetargets: (host) => host.sweepRetargets({ urls: [PULL], previous: {}, stacked: new Set(["feature/base"]), defaults: new Map(), log: () => undefined }),
  stackMergeFactsOf: (host) => host.stackMergeFactsOf(PULL),
  requestStackMerge: (host) => host.requestStackMerge({ repo: "owner/repo", number: 7 }),
  readCiRun: (host) => host.readCiRun("owner/repo", 1),
  readRunArtifacts: (host) => host.readRunArtifacts("owner/repo", 1, "build"),
  readCheckLog: (host) => host.readCheckLog(`${RUN}/job/2`),
  readWorkflowStanding: (host) => host.readWorkflowStanding("owner/repo", "release.yml"),
  readReleasesHolding: (host) => host.readReleasesHolding("owner/repo", ["abc"]),
  rerunFailedChecks: (host) => host.rerunFailedChecks([`${RUN}/job/2`]),
  rerunRuns: (host) => host.rerunRuns([`${RUN}/job/2`]),
  runsInProgress: (host) => host.runsInProgress([`${RUN}/job/2`], "abc"),
  cancelRuns: (host) => host.cancelRuns([`${RUN}/job/2`]),
  readUsualDurations: (host) => host.readUsualDurations(`${RUN}/job/2`),
  readCheckProgress: (host) => host.readCheckProgress(`${RUN}/job/2`),
  readJobLine: (host) => host.readJobLine("owner"),
  updateBranch: (host) => host.updateBranch(PULL, "abc"),
  closePull: (host) => host.closePull(PULL, "closed"),
  commentOnPull: (host) => host.commentOnPull(PULL, "a comment"),
  setPullNotice: (host) => host.setPullNotice(PULL, { marker: "<!-- m -->", body: "<!-- m -->" }),
};


function typescriptFilesUnder(directory: string): string[] {
  return readdirSync(directory).flatMap((name) => {
    const path = join(directory, name);
    if (statSync(path).isDirectory()) return name === "node_modules" ? [] : typescriptFilesUnder(path);
    return name.endsWith(".ts") && !name.endsWith(".test.ts") ? [path] : [];
  });
}

test("A11-356: no module under plugins/ spawns synchronously but those listed with the reason they never do so on the instance's loop", () => {
  const spawning = typescriptFilesUnder(join(CHECKOUT, "plugins")).filter((file) => SYNC_SPAWN.test(readFileSync(file, "utf8"))).map((file) => relative(CHECKOUT, file)).toSorted(compareCodeUnits);
  assert.deepEqual(spawning.filter((file) => !Object.hasOwn(SPAWNING_MODULES, file)), [], "a module under plugins/ spawns synchronously: run the program through deps.execAsync, or list it with why it never runs on the instance's loop");
  assert.deepEqual(Object.keys(SPAWNING_MODULES).filter((file) => !spawning.includes(file)), [], "an exception that no longer holds: the module spawns nothing synchronously now");
});

test("A11-356, A11-395: the reads the board's sweeps make and the operations it makes on an event run gh through deps.execAsync, and never through deps.exec", async () => {
  const sync: string[][] = [];
  const asynchronous: string[][] = [];
  const refused: ExecResult = { status: 1, stdout: "", stderr: "gh: stand-in" };
  const hostOf = () => createCodeHost(fakePluginDependencies({
    policy: corePolicy(() => ({ fields: "headRefOid,reviews", trustOf: () => "inside", settledOf: () => true, unrequiredRedOf: () => [] })),
    exec: (file, arguments_) => { sync.push([file, ...arguments_]); return refused; },
    execAsync: (file, arguments_) => { asynchronous.push([file, ...arguments_]); return Promise.resolve(refused); },
  }));
  const assertAsksThroughExecAsync = async (name: string, call: (host: ReturnType<typeof hostOf>) => Promise<unknown>): Promise<void> => {
    const before = asynchronous.length;
    await Promise.allSettled([call(hostOf())]);
    assert.ok(asynchronous.length > before, `${name} asks GitHub through deps.execAsync`);
  };
  const asynchronousOperations = Object.entries({ ...ASYNCHRONOUS_READS, ...ASYNCHRONOUS_EVENT_OPERATIONS });
  for (const [name, call] of asynchronousOperations) await assertAsksThroughExecAsync(name, call);
  assert.deepEqual(sync, [], "none of them ran a program through deps.exec, which holds the process still");
});

test("A11-356: the stacking rows of doctor, which ask GitHub for each repository a clone names, run gh and git through deps.execAsync", async () => {
  const sync: string[][] = [];
  const asynchronous: string[][] = [];
  const answer: ExecResult = { status: 0, stdout: "[]", stderr: "" };
  const dependencies = fakePluginDependencies({
    clones: { repo: "/src/repo" },
    exec: (file, arguments_) => { sync.push([file, ...arguments_]); return answer; },
    execAsync: (file, arguments_) => {
      asynchronous.push([file, ...arguments_]);
      const stdout = file === "git" ? "git@github.com:owner/repo.git\n" : (arguments_[0] === "extension" ? LISTING : "[]");
      return Promise.resolve({ ...answer, stdout });
    },
  });
  const checks = await stackChecks({ stack: true }, dependencies);
  assert.ok(checks.length > 0, "the rows are made");
  assert.ok(asynchronous.some(([file, ...arguments_]) => file === "gh" && arguments_.join(" ") === "api repos/owner/repo/stacks"), "GitHub is asked about the repository the clone names");
  assert.deepEqual(sync, [], "nothing ran through deps.exec");
});

/**
 * Every operation of the object `createCodeHost` returns, by name, with its source: a spread of a function's answer is followed to the file that declares the function.
 * @param read the text of a file of the plugin, by its name
 */
function operationSources(read: FileReader): Map<string, string> {
  const codeHost = read("code-host/code-host.ts");
  const spread = returnedObjectOf("createCodeHost", codeHost).matchAll(/\.\.\.(\w+)\(/g).map(([, name]) => name).toArray();
  const entries = spread.flatMap((name) => returnedObjectOf(name, read(fileDeclaring(name, codeHost))).split(/\n {4}(?=\w+: |\w+,)/).slice(1));
  return new Map(entries.map((entry) => [/^\w+/.exec(entry)?.[0] ?? "", entry]));
}

/** The file of the plugin that declares the function `name`, which `code-host/code-host.ts` (its text is `codeHost`) declares itself or imports. */
function fileDeclaring(name: string, codeHost: string): string {
  const imported = codeHost.split("\n").find((line) => line.startsWith("import {") && new RegExp(String.raw`\b${name}\b`).test(line));
  if (imported === undefined) return "code-host/code-host.ts";
  const from = /from "(\.{1,2}\/[\w./-]+\.ts)"/.exec(imported)?.[1];
  return from === undefined ? "" : join("code-host", from);
}

/** The lines of the object that the function `name` of a file's `text` returns, each entry of it starting at four spaces. */
function returnedObjectOf(name: string, text: string): string {
  const declared = text.indexOf(`function ${name}(`);
  const start = text.indexOf("\n  return {\n", declared);
  assert.ok(declared !== -1 && start !== -1, `POSITIVE CONTROL: ${name} is found, and returns an object`);
  return text.slice(start, text.indexOf("\n  }", start));
}

/** The operations of `sources` whose source names the synchronous runner, by itself or as a member of what it is made over. */
const synchronousOf = (sources: ReadonlyMap<string, string>): string[] => [...sources].filter(([, source]) => /(?<!\w)gh(?!\w)|ghRunner\(|\b(?:deps|dependencies)\.exec\b/.test(source)).map(([name]) => name).toSorted(compareCodeUnits);

const pluginFile = (file: string): string => readFileSync(join(CHECKOUT, "plugins/github", file), "utf8");

test("A11-356, A11-395: the operations that still run gh synchronously are the ones listed, each with why", () => {
  const sources = operationSources(pluginFile);
  const hostOperations = Object.keys(createCodeHost(fakePluginDependencies())).toSorted(compareCodeUnits);
  assert.deepEqual(sources.keys().toArray().toSorted(compareCodeUnits), hostOperations, "POSITIVE CONTROL: every operation the code host has is read from the source");
  assert.deepEqual(synchronousOf(sources), Object.keys(STILL_SYNCHRONOUS).toSorted(compareCodeUnits), "the code host hands the synchronous runner to an operation this list does not name, or an operation listed here is asynchronous now: update the list, and say why each remaining one is not an asynchronous read");
  assert.deepEqual(Object.keys({ ...ASYNCHRONOUS_READS, ...ASYNCHRONOUS_EVENT_OPERATIONS }).filter((name) => Object.hasOwn(STILL_SYNCHRONOUS, name)), [], "an operation is either asynchronous or listed as still synchronous");
});

const planted = (file: string): string => pluginFile(file).replace("readCiRunAsync(repository, runId, ghAsync)", "readCiRunAsync(repository, runId, seams.gh)").replace("closePullAsync(url, comment, ghAsync)", "closePullAsync(url, comment, ghRunner(dependencies))");

test("an operation given the synchronous runner in a file the code host spreads is found", () => {
  assert.deepEqual(synchronousOf(operationSources(planted)), ["armMerge", "closePull", "readCiRun"]);
});
