/**
 * The host file is set before the tool is imported, as `tool-version-agreement.test.ts` does, since `org-health.ts` resolves its project at import.
 * The `resolvesNewest` flag decides a runner's verdict: the same version without it is a pinned runner and is behind, so the exemption is not a blanket one.
 * An expired log is an answer about the run, not a clear.
 * A memo file written before this change holds the bare tag: still read, as the pinned runner it was.
 */
import assert from "node:assert/strict";
import { cpSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, afterEach, test } from "node:test";
import { fileURLToPath } from "node:url";

import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { forgetActivation, substituteCodeHost } from "../../plugins/active.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import type { ResolvedCiRun, RunnerReading, RunnerVersionReading } from "./tool-version-agreement-unreadable.types.ts";

const SCRATCH = temporaryDirectory("tool-version-unreadable-");
after(() => rmSync(SCRATCH, { recursive: true, force: true }));
const PROJECT = join(SCRATCH, "project");
cpSync(fileURLToPath(new URL("../fixtures/org-health/project", import.meta.url)), PROJECT, { recursive: true });
const HOST_FILE = join(SCRATCH, "host.json");
writeFileSync(HOST_FILE, JSON.stringify({ schema: 1, home: SCRATCH, binDir: join(SCRATCH, "bin"), primary: "fixture", projects: [{ id: "fixture", checkout: PROJECT }],
  gh: { workers: join(SCRATCH, "workers"), leads: join(SCRATCH, "leads"), leadsHeader: [], leadsWorkspaces: [] } }));
process.env.ATOMAUT_HOST = HOST_FILE;

const { readLastCiRun, RESOLVER_LINE } = await import("../../lib/versions/tool-version-agreement/ci-reading.ts");
const { memoFile } = await import("../../lib/versions/tool-version-agreement/ci-run-memo.ts");

const WHERE = { checkout: "/c", tool: "/t", repo: "a11ign/a11ign" };
/** The resolver's notice as GitHub prints it into a run's log: the reader takes the newest-at-run-time meaning from it. */
const RESOLVED_NEWEST = "##[notice]resolved v0.54.2, the newest stable of 143 tags, into /home/runner/work/_temp/agent-org";

/**
 * A completed `ci.yml` run as the code host's `gatingCiRunOf` answers it.
 * @param id the run's id
 * @param event the event that started the run, such as `merge_group` or `push`
 * @param createdAt when the run was created, as ISO text
 */
const gating = (id: number, event: string, createdAt: string) => ({ id, sha: String(id).padStart(40, "0"), createdAt, event });

/** The merge-queue run that gates `main` today, which the code host answers (the plugin's own tests hold which of a repository's runs it picks). */
const GATING = gating(37_389_463_315, "merge_group", "2026-10-05T23:36:36Z");

const noLock = () => { throw new Error("path 'pnpm-lock.yaml' does not exist"); };
const io = (extra: object = {}) => ({ git: noLock, toolGit: noLock, ...extra });
const LOGS = { 37_389_463_315: `setup\n${RESOLVED_NEWEST}\ndone` };

/** The fake code host, substituted for the process's, holding `run` as the repository's gating run and `logs` by run id (a run with no entry has a log that says nothing about the tool). */
function seededHost(run: ReturnType<typeof gating> | null, logs: Record<number, string>) {
  const host = createFakeCodeHost();
  host.rowsWorld.tail.plumbing.ciRuns.set(WHERE.repo, run);
  for (const [id, log] of Object.entries(logs)) host.rowsWorld.tail.plumbing.runLogs.set(Number(id), log);
  if (run !== null && !Object.hasOwn(logs, run.id)) host.rowsWorld.tail.plumbing.runLogs.set(run.id, "a log that never names the tool");
  substituteCodeHost(host);
  return host;
}
const logReadsOf = (host: ReturnType<typeof createFakeCodeHost>) => host.rowsWorld.calls.filter((call) => call.startsWith("ciRunLogOf")).length;

function assertNewestRead(memo: ReturnType<typeof memoFile>): void {
  const fact = readLastCiRun(WHERE, io({ memo })) as ResolvedCiRun;
  assert.equal(fact.version, "v0.54.2");
  assert.equal(fact.resolvesNewest, true);
}

afterEach(() => forgetActivation());

test("the reader reads the run the code host names as the one that gates `main` today -- the merge_group run -- and the version its resolver printed", () => {
  seededHost(GATING, LOGS);
  const fact = readLastCiRun(WHERE, io()) as RunnerReading;
  assert.equal(fact.unreadable, undefined);
  assert.match(fact.runner, /#37389463315/, "the merge_group run, as the code host named it");
  assert.match(fact.runner, /merge_group run/);
  assert.equal(fact.version, "v0.54.2");
  assert.equal(fact.resolvesNewest, true, "the notice says the NEWEST stable tag was cloned for that run");
});

test("a repository with no merge queue is still read: the run the code host names is a push run, and its older resolver line names a tag", () => {
  seededHost(gating(5, "push", "2026-10-05T10:00:00Z"), { 5: "agent-org resolved v0.22.0" });
  const fact = readLastCiRun(WHERE, io()) as RunnerVersionReading;
  assert.match(fact.runner, /push run \(#5/);
  assert.equal(fact.version, "v0.22.0");
  assert.notEqual(fact.resolvesNewest, true, "the older resolver line names a tag, not the newest-at-run-time");
});

test("a finished run's log is read once, and the memo keeps what the notice meant (newest-at-run-time), not just the tag", () => {
  const host = seededHost(GATING, LOGS);
  const memoPath = join(SCRATCH, "memo.json");
  const memo = memoFile(memoPath);
  for (let attempt = 0; attempt < 3; attempt += 1) assertNewestRead(memo);
  assert.equal(logReadsOf(host), 1);
  assert.match(readFileSync(memoPath, "utf8"), /"37389463315":"v0\.54\.2 newest"/);
  writeFileSync(memoPath, JSON.stringify({ 37_389_463_315: "v0.54.2" }));
  const old = readLastCiRun(WHERE, io({ memo: memoFile(memoPath) })) as ResolvedCiRun;
  assert.equal(old.version, "v0.54.2");
  assert.notEqual(old.resolvesNewest, true);
});

test("the resolver notice, as GitHub prints it into a log, is matched, and so is the older `agent-org resolved` form", () => {
  assert.equal(RESOLVER_LINE.exec(`ts / run\tUNKNOWN STEP\t2026-10-05T23:37:05.0607895Z ${RESOLVED_NEWEST}`)?.[1], "v0.54.2");
  assert.equal(RESOLVER_LINE.exec("x agent-org resolved v1.2.3")?.[1], "v1.2.3");
  assert.equal(RESOLVER_LINE.exec("the lockfile resolved v1.2.3 packages"), null, "`resolved` alone, with no notice around it, is not the resolver");
});

test("a run whose log named no version is kept as `null` and not read again, and a run the memo file has no key for is not read yet", () => {
  const memoPath = join(SCRATCH, "memo-none.json");
  writeFileSync(memoPath, JSON.stringify({ 77: null }));
  const memo = memoFile(memoPath);
  assert.deepEqual([memo.get(77), memo.get(78)], [{ version: null }, undefined]);
  memo.set(78, { version: null, resolvesNewest: false });
  assert.equal(readFileSync(memoPath, "utf8"), `{"77":null,"78":null}`);
});
