/**
 * The host's own programs are named in protected-paths.json, where the hook refuses a worker's write to them.
 * The transcript of a session is found by its session id, not by the project folder it is filed under.
 * A worker mid-turn can wait on a prompt while its pane quotes the trust dialog for its own folder, which a restarted pool could misread.
 * Herdr has a service, and a machine without one spawns the server directly, so the session's server is started with no systemd-run.
 * The stop hook judges an outcome file stale by its time, so a file written before the run parked is refused at a stop.
 * A test holding a blockers read must not wait with `settled()`, since that waits for this very read.
 * The runs a tick starts are listed working, so the extra passes it takes to start them do not read them as gone.
 * The tracker read is what re-reads a waiting run's blockers, so a branch's push is seen on the next read, as on the server's cadence.
 * A pane that cannot be read leaves the idle clock to decide alone: with a shell shown on it the run would be waiting.
 * The stop hook records the question a Grill turn ended with, beside the outcome file the agent did not write.
 */
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { temporaryDirectory } from "../../../lib/temporary-fixture.ts";
import { createFakeCodeHost } from "../../../plugins/fakes/code-host.ts";
import { replacedLine } from "../../outside-calls/fallback-once.ts";
import { createSettledPool } from "../../pool-settle/pool-settled-fixture.ts";
import { logOf } from "../../queue/run-log.ts";
import { emptyQueue } from "../../queue-store/queue.ts";
import { parseTicketSettings } from "../../settings/settings-parse.ts";
import { programStandIns } from "../fixtures/program-stand-ins.test.support.ts";
import { setup } from "../fixtures/run-setup-fixture.test.support.ts";
import { source } from "../fixtures/run-setup-fixture/default-tracker.test.support.ts";
import { promptsSent, TRUST } from "../fixtures/run-setup-fixture/herdr-screens-and-calls.test.support.ts";
import { approvedPr } from "../fixtures/run-setup-fixture/pull-urls.test.support.ts";
import { findFolderSession, findTranscript, herdrName, herdrServerCommand, isStartDialog, parseOutcome, ticketDirectory, ticketFolder } from "../pool.ts";
import type { SessionStart } from "./run-sessions-and-dialogs.types.ts";

test("a ticket folder's newest session is found in that folder's own project, by the folder its transcript records", () => {
  const root = temporaryDirectory("ticket-sessions-");
  const folder = "/Users/me/work/.tickets/NBF-1";
  const own = "-Users-me-work--tickets-NBF-1";
  const write = (project: string, id: string, given: SessionStart) => {
    const { cwd, at } = given;
    mkdirSync(join(root, project), { recursive: true });
    const file = join(root, project, `${id}.jsonl`);
    writeFileSync(file, `${JSON.stringify({ type: "summary" })}\n${JSON.stringify({ cwd, message: {} })}\n`);
    utimesSync(file, at, at);
  };
  write(own, "old", { cwd: folder, at: 1000 });
  write(own, "new", { cwd: folder, at: 2000 });
  write(own, "moved-in", { cwd: "/Users/me/work/.tickets/NBF-1/app", at: 3000 });
  write("-Users-me-work", "from-above", { cwd: folder, at: 4000 });
  assert.equal(findFolderSession(root, folder), "new");
  assert.equal(findFolderSession(root, "/Users/me/work/.tickets/NBF-9"), null);
});

test("A11-490: working then idle with no outcome gets the run one fresh agent on its branch, and the fresh agent that stops the same way is `no-outcome`; a workspace gone from two listings is `crashed`", async () => {
  const { pool, status, entry, fakeHerdr: herdr, settings, store } = setup({ max: 2, keys: ["NBF-1", "NBF-2"] });
  await pool.tick();
  status.set(herdrName("NBF-1"), "working");
  status.set(herdrName("NBF-2"), "working");
  await pool.tick();
  const stopped = entry("NBF-1").workspace;
  status.set(herdrName("NBF-1"), "idle");
  await pool.tick();
  assert.equal(entry("NBF-1").outcome, undefined, "the first stop asks no person");
  assert.ok(herdr.calls.some((arguments_) => arguments_[2] === "workspace" && arguments_[3] === "close" && arguments_[4] === stopped), "the stopped agent's workspace is closed");
  assert.ok(logOf(store.get(), "NBF-1").some((event) => event.kind === "requeued" && event.why === "fallback"), "the requeue is logged as a fallback");
  assert.deepEqual(entry("NBF-1").outcomeRun?.rounds.map((round) => round.outcome), ["replaced"], "the replaced agent's round is recorded, as any round's end is");
  await pool.tick();
  const fresh = entry("NBF-1");
  assert.deepEqual([fresh.phase, fresh.fallbacks, fresh.freshAgent?.why, fresh.session], ["running", ["no-outcome"], "it stopped without writing an outcome", undefined]);
  assert.notEqual(fresh.workspace, stopped, "a fresh agent, in a workspace of its own");
  const brief = readFileSync(join(ticketDirectory(settings, "NBF-1"), "brief.md"), "utf8");
  assert.ok(brief.includes(replacedLine("it stopped without writing an outcome")), "its brief says why");
  status.set(herdrName("NBF-1"), "working");
  status.delete(herdrName("NBF-2"));
  await pool.tick();
  assert.equal(entry("NBF-2").phase, "running", "one missing listing is not enough");
  status.set(herdrName("NBF-1"), "idle");
  await pool.tick();
  assert.deepEqual(entry("NBF-1").outcome, { kind: "no-outcome" }, "the second stop parks it as before");
  assert.equal(entry("NBF-2").outcome?.kind, "crashed", "missing from two listings");
});

test("the repositories a worker has made worktrees in are recorded on its entry as it makes them", async () => {
  const { pool, status, entry, settings } = setup({ max: 1, keys: ["NBF-1"] });
  await pool.tick();
  status.set(herdrName("NBF-1"), "working");
  const folder = ticketFolder(settings, "NBF-1");
  mkdirSync(join(folder, "nbl-ui-netbox"), { recursive: true });
  writeFileSync(join(folder, "nbl-ui-netbox", ".git"), "gitdir: /repos/nbl-ui-netbox/.git/worktrees/x\n");
  mkdirSync(join(folder, "notes"), { recursive: true });
  await pool.tick();
  assert.deepEqual(entry("NBF-1").repos, ["nbl-ui-netbox"], "a directory that holds no worktree is not a repository");
});

test("an agent waiting on a person is shown as waiting and keeps running", async () => {
  const { pool, status, entry } = setup({ max: 1, keys: ["NBF-1"] });
  await pool.tick();
  status.set(herdrName("NBF-1"), "blocked");
  await pool.tick();
  assert.deepEqual([entry("NBF-1").phase, entry("NBF-1").waiting], ["running", true]);
});

test("stop closes a live run's workspace and records it", async () => {
  const { pool, entry, fakeHerdr } = setup({ max: 1, keys: ["NBF-1"] });
  await pool.tick();
  pool.stop("NBF-1");
  assert.deepEqual(entry("NBF-1").outcome, { kind: "stopped" });
  assert.ok(fakeHerdr.calls.some((arguments_) => arguments_.includes("close")));
});

test("after a restart, a run herdr no longer lists is lost and queued again, and one it lists carries on", async () => {
  const { pool, status, entry } = setup({ max: 2, keys: ["NBF-1", "NBF-2"] });
  await pool.tick();
  status.set(herdrName("NBF-1"), "working");
  await pool.reconcile();
  assert.equal(entry("NBF-1").phase, "running");
  assert.deepEqual([entry("NBF-2").phase, entry("NBF-2").lostInRestart], ["queued", { at: 100 }], "A11-240: a run herdr no longer lists is lost in the restart, and queued again once because it had opened no pull request");
});

test("an outcome file that cannot be read is `needs-human`, saying so", () => {
  assert.deepEqual(parseOutcome("{\"kind\":\"wrong-repo\",\"where\":\"netbox_physical_geometry\"}"), { kind: "wrong-repo", where: "netbox_physical_geometry" });
  assert.equal(parseOutcome("nonsense").kind, "needs-human");
  assert.equal(parseOutcome("{\"kind\":\"merged\"}").kind, "needs-human");
});

test("a session's own transcript is found by its id in whichever project Claude Code filed it", () => {
  const root = temporaryDirectory("ticket-tokens-");
  mkdirSync(join(root, "-Users-me-work"), { recursive: true });
  const file = join(root, "-Users-me-work", "u-123.jsonl");
  writeFileSync(file, "");
  assert.equal(findTranscript(root, "u-123"), file);
  assert.equal(findTranscript(root, "u-404"), null);
});

test("a session whose herdr server does not answer is started once, and waited for", async () => {
  const root = temporaryDirectory("ticket-session-");
  const settings = parseTicketSettings({ clones: { a: "/r/a" }, stateDir: root });
  let isUp = false;
  const started: string[] = [];
  const run = () => {
    if (!isUp) throw new Error("server_not_running");
    return JSON.stringify({ result: { workspaces: [] } });
  };
  let queue = emptyQueue(1);
  const pool = createSettledPool({ get: () => queue, set: (q) => { queue = q; } }, {
    settings, source, codeHost: createFakeCodeHost(), ...programStandIns(), hook: { node: "n", bin: "b" }, herdr: run, wait: async () => { isUp = true; }, startServer: (s) => { started.push(s); },
  });
  await pool.ensureSession();
  await pool.ensureSession();
  assert.deepEqual(started, ["tickets"], "started in ticket mode's own session, and only when it did not answer");
});

test("the session's herdr server is spawned directly, with no systemd-run: the unit is how a machine that runs services starts it", () => {
  assert.deepEqual(herdrServerCommand("tickets"), { file: "herdr", args: ["--session", "tickets", "server"] });
  assert.deepEqual(herdrServerCommand("a b/c"), { file: "herdr", args: ["--session", "a b/c", "server"] });
});

test("an instance that starts up sends a live worker's pane nothing: no key, no prompt and no second start, whatever its pane shows", async () => {
  const { pool, status, fakeHerdr, entry, settings, screen, restart } = setup({ max: 1, keys: ["NBF-1"] });
  await pool.tick();
  status.set(herdrName("NBF-1"), "working");
  await pool.tick();
  status.set(herdrName("NBF-1"), "blocked");
  screen.text = TRUST(ticketFolder(settings, "NBF-1"));
  fakeHerdr.calls.length = 0;
  const next = restart();
  await next.ensureSession();
  await next.reconcile();
  for (let i = 0; i < 3; i += 1) await next.tick();
  const touched = fakeHerdr.calls.filter((arguments_) => ["send-keys", "prompt", "start", "create", "close"].some((verb) => arguments_.includes(verb)));
  assert.deepEqual(touched, [], "only listings and reads reach herdr");
  assert.deepEqual([entry("NBF-1").phase, entry("NBF-1").workspace, entry("NBF-1").waiting], ["running", "w1", true], "adopted, and shown waiting on the person");
  status.set(herdrName("NBF-1"), "idle");
  writeFileSync(join(ticketDirectory(settings, "NBF-1"), "outcome.json"), JSON.stringify({ kind: "draft-pr", prs: [approvedPr] }));
  await next.tick();
  assert.equal(entry("NBF-1").outcome?.kind, "draft-pr", "the restarted pool carries on watching it, and records how it ends");
});

test("a ticket's herdr name is lower case, starts with a letter and fits herdr's 32 characters", () => {
  assert.equal(herdrName("NBF-1270"), "t-nbf-1270");
  assert.equal(herdrName("VE-9"), "t-ve-9");
  assert.ok(herdrName("ABCDEFGHIJKLMNOPQRSTUVWXYZ-123456789").length <= 32);
  assert.match(herdrName("X.Y 1"), /^[a-z][a-z0-9_-]*$/);
});

test("the two start dialogs are recognised for the pool's own worktree, a wrapped path included, and nothing else is", () => {
  const worktree = "/Users/me/Documents/repos/work/.tickets/NBF-1";
  assert.equal(isStartDialog(TRUST(worktree), worktree), true);
  assert.equal(isStartDialog(TRUST("/somewhere/else/entirely/that/is/not/ours/at/all"), worktree), false, "a trust dialog for another folder is the person's");
  assert.equal(isStartDialog("  Allow external CLAUDE.md file imports?\n  /Users/me/Documents/repos/work/AGENTS.md", worktree), true);
  assert.equal(isStartDialog("Do you want to proceed?\n ❯ 1. Yes", worktree), false, "a permission prompt is not answered");
});

test("a run showing a start dialog for its worktree is answered with down-enter rather than marked waiting, a bounded number of times", async () => {
  const { pool, status, entry, settings, fakeHerdr, screen } = setup({ max: 1, keys: ["NBF-1"] });
  await pool.tick();
  status.set(herdrName("NBF-1"), "blocked");
  screen.text = TRUST(ticketFolder(settings, "NBF-1"));
  await pool.tick();
  const answers = () => fakeHerdr.calls.filter((arguments_) => arguments_.includes("send-keys"));
  assert.deepEqual(answers()[0], ["--session", "tickets", "agent", "send-keys", "w1:p1", "down", "enter"]);
  assert.notEqual(entry("NBF-1").waiting, true, "an answered dialog is not a person's to clear");
  assert.deepEqual([promptsSent(fakeHerdr.calls), entry("NBF-1").declined], [[], undefined], "A11-174: a start dialog is answered Yes, and is not read as a safety prompt: no esc, no message");
  for (let i = 0; i < 6; i += 1) await pool.tick();
  assert.equal(answers().length, 4, "a dialog that keeps coming back is answered four times, then left");
  assert.equal(entry("NBF-1").waiting, true);
});
