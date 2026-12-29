import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

import type { Ports, PortsFixture, PortsOverrides, ResumeAction, SeenEntry } from "./crash-recover.types.ts";
import { layCheckout, memoryRepairGit } from "./crash-recover/repair-git-memory.test.support.ts";
import {
  detectUncleanBoot, type HerdrAgent, isCrashRecoverEnabled, isRepeatCrash, lastTurnProfiles, planPaneActions, recover, recoveredFolders, repairGit, restoreTruncated,
  resumeCommand, withLaunchFlags, writeFileAtomic,
} from "./crash-recover-program.ts";
import { withoutKeys } from "./lib/values/without-keys.ts";
import { seatStartFlags } from "./ticket-mode/liaison/seat-launch.ts";
import { agentArguments, HAIKU_AUTOCOMPACT_WINDOW_TOKENS } from "./worker-profile.ts";

const made: string[] = [];
after(() => { for (const directory of made) rmSync(directory, { recursive: true, force: true }); });

/** The checkouts the fixtures made, which the stand-in git answers for (`crash-recover/repair-git.e2e.test.ts` holds it to git). */
const checkouts: Record<string, Readonly<Record<string, string>>> = {};
const repairing = memoryRepairGit(checkouts);
const git = repairing.git;

const FILES = { "project.json": '{"a":1}\n', "notes.md": "notes\n", "empty-by-design.txt": "" };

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

/** A clone with `project.json` and `notes.md` committed non-empty. */
function fixture() {
  const root = mkdtempSync(join(tmpdir(), "crash-recover-"));
  made.push(root);
  const clone = join(root, "clone");
  layCheckout(clone, FILES);
  checkouts[clone] = FILES;
  return { root, clone };
}

const agent = (name: string, over: Partial<HerdrAgent> = {}): HerdrAgent => ({
  name, pane_id: `p-${name}`, agent_session: { agent: "claude", value: "11111111-2222-3333-4444-555555555555" }, ...over,
});

function ports(over: PortsOverrides): PortsFixture {
  const calls: string[][] = [];
  const said: string[] = [];
  const woke: string[] = [];
  let seen: SeenEntry[] = [];
  const rest = withoutKeys(over, "checkouts", "agents", "unclean");
  const dependencies: Ports = {
    now: () => 1_000_000, pstoreIds: () => (over.unclean ? ["1791741935"] : []), readPstore: () => "a\nb\nlast words\n", journalText: () => "",
    git, checkouts: () => over.checkouts, asideDir: join(over.checkouts[0], "..", "aside"), seenPath: "", readSeen: () => seen, writeSeen: (s) => { seen = s; },
    herdrAgents: () => over.agents ?? [], herdr: (a) => { calls.push(a); },
    seatProfiles: () => new Map([["ceo", { model: "opus", effort: "high" }]]), traced: () => new Map(),
    prepare: async () => {}, flagsFor: (a) => [a.role === "seat" ? "--seat-flags" : "--worker-flags"], hostPath: () => "/fixture/host.json",
    resetFailed: () => { calls.push(["reset-failed"]); }, announce: (t) => { said.push(t); }, fileIncident: () => {}, wakeCeo: (t) => { woke.push(t); }, log: () => {},
    ...rest,
  } as Ports;
  return { deps: dependencies, calls, said, woke };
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

test("the production launch wiring takes the host path from host-config.ts, so a resumed pane is never typed without ATOMAUT_HOST (#1484)", async () => {
  const tool = mkdtempSync(join(tmpdir(), "crash-tool-"));
  made.push(tool);
  mkdirSync(join(tool, "src"), { recursive: true });
  mkdirSync(join(tool, "src/ticket-mode/liaison"), { recursive: true });
  writeFileSync(join(tool, "src/ticket-mode/liaison/seat-launch.ts"), "export {};\n");
  writeFileSync(join(tool, "src/worker-profile.ts"), "export {};\n");
  mkdirSync(join(tool, "src/host"), { recursive: true });
  writeFileSync(join(tool, "src/host/host-config.ts"), "export function hostConfigPath() { return \"/fixture/tool/host.json\"; }\n");
  const wired = withLaunchFlags(ports({ checkouts: [tool] }).deps, tool);
  await wired.prepare();
  assert.equal(wired.hostPath(), "/fixture/tool/host.json", "the path comes from the tool's own host-config.ts, not a second copy of the resolution");
});

test("a resumed worker and a resumed seat get their flags from the tool's own modules, by the names those have today", async () => {
  const [seat, worker] = planPaneActions({
    agents: [agent("ceo"), agent("worker-5127")], seatProfiles: new Map([["ceo", { model: "opus" }]]),
    traced: new Map([["11111111-2222-3333-4444-555555555555", { model: "haiku", effort: "low" }]]),
  }) as ResumeAction[];
  const tool = fileURLToPath(new URL("..", import.meta.url));
  const wired = withLaunchFlags(ports({ checkouts: [tool] }).deps, tool);
  await wired.prepare();
  assert.deepEqual(wired.flagsFor(worker), agentArguments({ kind: "claude", model: "haiku", effort: "low", autocompactWindow: HAIKU_AUTOCOMPACT_WINDOW_TOKENS }));
  assert.deepEqual(wired.flagsFor(seat), seatStartFlags({ model: "opus" }));
});

test("recover on an unclean boot restores, resumes with role flags, closes reviewers, resets failed units and announces once", async () => {
  const { clone } = fixture();
  writeFileSync(join(clone, "project.json"), "");
  const { deps, calls, said } = ports({ checkouts: [clone], unclean: true, agents: [agent("ceo"), agent("worker-7"), agent("reviewer-3", { agent_session: { agent: "codex", value: "z" } })] });
  const report = await recover(deps);
  assert.deepEqual(report.restored, ["clone:project.json"]);
  assert.deepEqual(calls.map((c) => c.slice(0, 2).join(" ")), ["pane run", "pane run", "pane close", "reset-failed"]);
  assert.match(calls[0][3], /--seat-flags$/);
  assert.match(calls[1][3], /--worker-flags$/);
  assert.match(calls[0][3], /^ATOMAUT_HOST=\/fixture\/host\.json claude --resume /);
  assert.equal(said.length, 1);
  assert.match(said[0], /Restored 1 truncated/);
});

test("recover on a clean boot does nothing, even with a truncated file and a dead pane present (the twin of the case above)", async () => {
  const { clone } = fixture();
  writeFileSync(join(clone, "project.json"), "");
  const { deps, calls, said } = ports({ checkouts: [clone], unclean: false, agents: [agent("ceo")] });
  const report = await recover(deps);
  assert.deepEqual(calls, []);
  assert.deepEqual(said, []);
  assert.equal(report.detection.unclean, false);
  assert.equal(readFileSync(join(clone, "project.json"), "utf8"), "");
});

test("an unclean boot is detected from journald alone or from a new pstore record, and a pstore record already seen is not a new crash", () => {
  assert.equal(detectUncleanBoot({ pstoreIds: [], seen: new Set(), journalText: "x uncleanly shut down y" }).unclean, true);
  assert.equal(detectUncleanBoot({ pstoreIds: ["1"], seen: new Set(), journalText: "" }).unclean, true);
  assert.equal(detectUncleanBoot({ pstoreIds: ["1"], seen: new Set(["1"]), journalText: "" }).unclean, false);
});

test("a second hard crash inside seven days wakes ceo; a first one, or two a month apart, does not", async () => {
  const DAY = 86_400_000;
  assert.equal(isRepeatCrash([0, 3 * DAY], 4 * DAY), true);
  assert.equal(isRepeatCrash([0, 30 * DAY], 31 * DAY), false);
  assert.equal(isRepeatCrash([30 * DAY], 31 * DAY), false);
  const { clone } = fixture();
  const first = ports({ checkouts: [clone], unclean: true });
  first.deps.readSeen = () => [{ id: "1790893277", at: 1_000_000 - 4 * DAY }];
  await recover(first.deps);
  assert.equal(first.woke.length, 1);
  const lone = ports({ checkouts: [clone], unclean: true });
  await recover(lone.deps);
  assert.equal(lone.woke.length, 0);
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
