import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, test } from "node:test";

import type { ResumeAction } from "./crash-recover.types.ts";
import { isCrashRecoverEnabled, planPaneActions, recoveredFolders, repairGit, restoreTruncated, resumeCommand, writeFileAtomic } from "./crash-recover/crash-recover-program.ts";
import { agent, fixture, git, repairing } from "./crash-recover/recovery-fixture.test.support.ts";
import { lastTurnProfiles } from "./crash-recover/turn-profiles.ts";

const made: string[] = [];
after(() => { for (const directory of made) rmSync(directory, { recursive: true, force: true }); });

/** A clone with one loose object emptied, and what `repairGit` says of it when `failing` names the git call that fails. */
function repairedAfterAnEmptiedObject(failing: "fetch" | "fsck" | null) {
  const { root, clone } = fixture();
  const loose = join(clone, ".git", "objects", "ab", "cdef");
  mkdirSync(dirname(loose));
  writeFileSync(loose, "");
  repairing.calls.length = 0;
  repairing.failing.clear();
  if (failing !== null) repairing.failing.add(failing);
  const repair = repairGit({ checkout: clone, git, aside: join(root, "aside") });
  repairing.failing.clear();
  return { repair, loose, root, calls: [...repairing.calls] };
}

test("a 0-byte tracked file that is non-empty at HEAD is restored; a file empty at HEAD, and an untracked empty file, are not", () => {
  const { clone } = fixture();
  writeFileSync(join(clone, "project.json"), "");
  writeFileSync(join(clone, "untracked-empty"), "");
  assert.deepEqual(restoreTruncated(clone, git), ["project.json"]);
  assert.equal(readFileSync(join(clone, "project.json"), "utf8"), '{"a":1}\n');
  assert.equal(existsSync(join(clone, "untracked-empty")), true);
  assert.deepEqual(restoreTruncated(clone, git), [], "idempotent: nothing left to restore");
});

test("an edited (non-empty) tracked file is never touched", () => {
  const { clone } = fixture();
  writeFileSync(join(clone, "notes.md"), "my uncommitted edit\n");
  assert.deepEqual(restoreTruncated(clone, git), []);
  assert.equal(readFileSync(join(clone, "notes.md"), "utf8"), "my uncommitted edit\n");
});

test("a checkout with no empty git file is left alone: no fetch, no move", () => {
  const { root, clone } = fixture();
  assert.deepEqual(repairGit({ checkout: clone, git, aside: join(root, "aside") }), { checkout: clone, moved: 0, fetched: false, fsck: "skipped" });
});

test("a dead seat resumes with the seat flags, a dead worker with the worker flags, a reviewer pane is closed, a session-less pane is named and skipped", () => {
  const actions = planPaneActions({
    agents: [agent("ceo"), agent("worker-5127"), agent("reviewer-9", { agent_session: { agent: "codex", value: "x" } }), agent("worker-1", { agent_session: undefined }), agent("alive", { agent: "claude" })],
    seatProfiles: new Map([["ceo", { model: "opus" }]]), traced: new Map([["11111111-2222-3333-4444-555555555555", { model: "sonnet", effort: "high" }]]),
  });
  assert.deepEqual(actions.map((a) => `${a.kind}:${a.name}`), ["resume:ceo", "resume:worker-5127", "close:reviewer-9", "skip:worker-1"]);
  const ceo = actions[0] as ResumeAction;
  assert.equal(ceo.role, "seat");
  assert.equal(resumeCommand(ceo, ["--model", "opus"]), "claude --resume 11111111-2222-3333-4444-555555555555 --model opus");
  assert.equal((actions[1] as typeof ceo).role, "worker");
});

test("a resumed seat and a resumed worker both type ATOMAUT_HOST in front of the resume, so a pane started after a crash has the host declaration (#1484)", () => {
  const actions = planPaneActions({
    agents: [agent("ceo"), agent("worker-5127")], seatProfiles: new Map([["ceo", { model: "opus" }]]), traced: new Map(),
  });
  const [seat, worker] = actions as ResumeAction[];
  assert.equal(resumeCommand(seat, ["--model", "opus"], "/home/agent/repos/a11y-witness/.agent-org/host.json"),
    "ATOMAUT_HOST=/home/agent/repos/a11y-witness/.agent-org/host.json claude --resume 11111111-2222-3333-4444-555555555555 --model opus");
  assert.equal(resumeCommand(worker, ["--worker-flags"], "/home/agent/repos/a11y-witness/.agent-org/host.json"),
    "ATOMAUT_HOST=/home/agent/repos/a11y-witness/.agent-org/host.json claude --resume 11111111-2222-3333-4444-555555555555 --worker-flags");
  assert.equal(resumeCommand(worker, ["--worker-flags"], "/srv/my host/host.json"),
    "ATOMAUT_HOST='/srv/my host/host.json' claude --resume 11111111-2222-3333-4444-555555555555 --worker-flags", "a path with a space is quoted, not split");
});

test("the flag is on unless it is exactly false; a torn trace line is skipped; an atomic write leaves the whole file", () => {
  assert.equal(isCrashRecoverEnabled({}), true);
  assert.equal(isCrashRecoverEnabled({ crashRecover: false }), false);
  assert.deepEqual([...lastTurnProfiles('{"kind":"turn","transcript":"t","model":"opus","effort":"max"}\n{"kind":"turn","tran')], [["t", { model: "opus", effort: "max" }]]);
  const directory = mkdtempSync(join(tmpdir(), "crash-atomic-"));
  made.push(directory);
  writeFileAtomic(join(directory, "state.json"), "{}\n");
  assert.equal(readFileSync(join(directory, "state.json"), "utf8"), "{}\n");
  assert.deepEqual(readdirSync(directory), ["state.json"], "no temp file left behind");
});

test("HEY-2: a crash recovery repairs the settings folder a host keeps apart from the checkout, and each folder once", () => {
  assert.deepEqual(recoveredFolders({ tool: "/t", projects: [{ checkout: "/repos/w", settings: "/home/a/.agent-org/projects/w" }] }),
    ["/repos/w", "/home/a/.agent-org/projects/w", "/t"], "the settings folder holds project.json, the file a crash truncated");
  assert.deepEqual(recoveredFolders({ tool: "/t", projects: [{ checkout: "/repos/w" }] }), ["/repos/w", "/t"], "CONTROL: one folder, as before");
  assert.deepEqual(recoveredFolders({}), [], "a host that names neither has nothing to repair");
  assert.deepEqual(recoveredFolders({ tool: "/installed/current", clones: { app: "/repos/w", old: "/repos/agent-org" }, projects: [{ checkout: "/repos/w" }] }),
    ["/repos/w", "/installed/current", "/repos/agent-org"], "HEY-400: an old tool checkout the host clones is still repaired");
});

test("an empty git file is moved aside, not deleted, everything is refetched and the connectivity is read back", () => {
  const { repair, loose, root, calls } = repairedAfterAnEmptiedObject(null);
  assert.deepEqual([repair.moved, repair.fetched, repair.fsck], [1, true, "clean"]);
  assert.equal(existsSync(loose), false);
  assert.deepEqual(readdirSync(join(root, "aside", "clone")), ["objects~ab~cdef"]);
  assert.deepEqual(calls, ["fetch --quiet --refetch --tags --force origin", "fsck --connectivity-only --no-progress"]);
});

test("a fetch that fails and a connectivity check that fails are each said", () => {
  assert.equal(repairedAfterAnEmptiedObject("fetch").repair.fetched, false);
  assert.equal(repairedAfterAnEmptiedObject("fsck").repair.fsck, "failed");
});

test("a file whose restore git refuses is not reported as restored", () => {
  const { clone } = fixture();
  writeFileSync(join(clone, "project.json"), "");
  repairing.failing.add("checkout");
  const restored = restoreTruncated(clone, git);
  repairing.failing.clear();
  assert.deepEqual(restored, []);
});
