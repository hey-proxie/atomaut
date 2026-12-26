// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- herdr, the tracker, the clock and the host's Claude login reads are fakes in a temporary folder; the pool is driven over them and nothing is spawned
/** HEY-120: an expired Claude login makes the board hold every start and every run at the login screen, raise ONE needs-you item naming the host and the command, and resume the runs when a read says the login works. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { poolFixture } from "../pool-fixture.ts";
import { herdrName } from "../pool.ts";
import { ticketDirectory } from "../../ticket-source/ticket-paths.ts";
import { loadSignals, boardSignalsPath, setSignals } from "../../board-signals/store.ts";
import { deliberateHold } from "../../pool-start/pool-start.ts";
import { loginAct, loginSentence, LOGIN_CHECK_EVERY_MS, LOGIN_PROBE_EVERY_MS } from "../../claude-account/claude-login.ts";
import type { ClaudeLoginReads } from "../../claude-account/claude-login.types.ts";
import { reasonOf } from "../../board-view/run-reason.ts";
import { runStatus } from "../../board-view/pull-status-and-notes.ts";
import { IDLE_RESUME_MS } from "../../pool-resume/pool-resume.ts";
import type { Entry } from "../../queue/queue-entries-and-outcomes.ts";
import type { Login, RequeueEvent } from "./pool-claude-login.types.ts";

const T0 = Date.UTC(2026, 11, 15, 18, 20, 0);
const MIN = 60_000;
const HOST = "agents";
const SENTENCE = `the Claude login on ${HOST} expired: run \`claude auth login\` on ${HOST}`;
const LOGIN_PANE = readFileSync(new URL("../../fixtures/claude-login/login-expired.pane.txt", import.meta.url), "utf8");
const IDLE_PANE = readFileSync(new URL("../../fixtures/claude-login/idle-prompt.pane.txt", import.meta.url), "utf8");

const WORKS = JSON.stringify({ loggedIn: true, authMethod: "claude.ai", loginExpiresAt: "2027-01-15T00:00:00.000Z", email: "someone@example.com", orgName: "Secret Org" });
const EXPIRED = JSON.stringify({ loggedIn: false, authMethod: "claude.ai", email: "someone@example.com", orgName: "Secret Org" });


async function board(keys: readonly string[], max: number, login: Partial<Login> = {}) {
  let clock = T0;
  const state: Login = { status: WORKS, probe: true, statusAsked: 0, probeAsked: 0, ...login };
  const reads: ClaudeLoginReads = {
    host: HOST,
    status: async () => { state.statusAsked += 1; if (Error.isError(state.status)) throw state.status; return state.status; },
    probe: async () => { state.probeAsked += 1; return state.probe; },
  };
  const made = poolFixture({ keys, max, now: () => clock });
  const pool = made.restart({ claudeLoginReads: reads });
  const advance = async (ms: number) => { clock += ms; await pool.tick(); await pool.claudeLoginSettled(); await new Promise<void>((resolve) => { setImmediate(resolve); }); };
  const entries = (): readonly Entry[] => made.store.get().entries;
  const phases = (): string[] => entries().map((entry) => `${entry.ticket.key}:${entry.phase}`);
  const requeues = (key: string) => (made.store.get().runLog?.[key] ?? []).filter((event) => event.kind === "requeued") as RequeueEvent[];
  const prompts = () => made.herdr.calls.filter((arguments_) => arguments_[3] === "prompt" || arguments_[3] === "send-keys");
  const openAtLogin = async (pane: string) => {
    await advance(0);
    const working = keys.filter((k) => made.entry(k).phase === "running");
    for (const key of working) made.status.set(herdrName(key), "working");
    await advance(MIN);
    const running = keys.filter((k) => made.entry(k).phase === "running");
    for (const key of running) {
      made.herdr.screens.set(String(made.entry(key).pane), pane);
      made.status.set(herdrName(key), "idle");
    }
  };
  return { ...made, pool, login: state, advance, entries, phases, requeues, prompts, openAtLogin, now: () => clock };
}

type Board = Awaited<ReturnType<typeof board>>;

function assertHeldNotRestarted(run: Board, key: string): void {
  const entry = run.entry(key);
  assert.notEqual(entry.loginHeld, undefined, `${key} is held at the login screen`);
  assert.equal(entry.fallbacks, undefined, `${key} used none of its fallbacks`);
  assert.deepEqual(run.requeues(key), [], `${key} was not queued again for any reason`);
  assert.equal(runStatus(entry), "waiting", `${key} is Waiting, not Needs you`);
  assert.equal(reasonOf(entry, run.now()).line, "Waiting: Claude login");
}

function assertResumedWithoutFallback(run: Board, key: string): void {
  assert.deepEqual(run.requeues(key).map((event) => event.why), ["login-restored"], `${key} was queued again because the login works`);
  assert.equal(run.entry(key).fallbacks, undefined, `${key} spent no fallback`);
  assert.equal(run.entry(key).loginHeld, undefined);
}

test("HEY-120: two workers at the login screen are held as Waiting: Claude login, never given a fresh agent, and raise ONE needs-you item", async () => {
  const run = await board(["NBF-1", "NBF-2"], 2, { status: WORKS, probe: false });
  await run.openAtLogin(LOGIN_PANE);
  await run.advance(MIN);
  await run.advance(3 * IDLE_RESUME_MS);
  assert.deepEqual(run.phases(), ["NBF-1:running", "NBF-2:running"], "not ended, and not queued again");
  for (const key of ["NBF-1", "NBF-2"]) assertHeldNotRestarted(run, key);
  assert.deepEqual(run.prompts(), [], "nothing is typed into a pane at the login screen");
  const signals = loadSignals(run.settings.stateDir);
  assert.equal(signals.length, 1, "one item for the host, however many runs it holds");
  assert.deepEqual(signals[0], { kind: "claude-login", key: null, target: HOST, reason: SENTENCE, since: T0 + 2 * MIN, act: loginAct(HOST) });
  assert.equal(run.store.get().claudeLogin?.via, "pane");
  assert.deepEqual(run.pool.hostAlerts().map(({ id, sentence }) => ({ id, sentence })), [{ id: "claude-login", sentence: SENTENCE }], "the Runs page banner says it in the same words");
});

test("HEY-120: a worker that is working is not read as being at the login screen, whatever its pane quotes", async () => {
  const run = await board(["NBF-1"], 1);
  await run.advance(0);
  run.status.set(herdrName("NBF-1"), "working");
  run.herdr.screens.set(String(run.entry("NBF-1").pane), LOGIN_PANE);
  await run.advance(MIN);
  assert.equal(run.entry("NBF-1").loginHeld, undefined);
  assert.equal(run.store.get().claudeLogin, undefined);
  assert.deepEqual(loadSignals(run.settings.stateDir), []);
});

test("HEY-120: an idle worker whose pane only quotes the login text far up its screen is an idle worker, not a held one", async () => {
  const run = await board(["NBF-1"], 1);
  await run.openAtLogin(IDLE_PANE);
  await run.advance(MIN);
  assert.equal(run.entry("NBF-1").loginHeld, undefined);
  assert.equal(run.store.get().claudeLogin, undefined);
});

test("HEY-120: a failed login check holds every start, and the one item names the host and the command; a good check clears it and the runs start", async () => {
  const run = await board(["NBF-1", "NBF-2"], 2, { status: EXPIRED });
  await run.advance(0);
  assert.deepEqual(run.phases(), ["NBF-1:queued", "NBF-2:queued"], "fill read the login before it started anything, and started nothing");
  assert.equal(run.login.statusAsked, 1);
  assert.deepEqual(run.store.get().claudeLogin, { since: T0, via: "check", host: HOST });
  const signals = loadSignals(run.settings.stateDir);
  assert.deepEqual(signals.map(({ kind, key, target, reason }) => ({ kind, key, target, reason })), [{ kind: "claude-login", key: null, target: HOST, reason: SENTENCE }]);
  assert.equal(deliberateHold(run.store.get(), { load: 1, cores: 14, now: run.now() }), `2 queued, and ${SENTENCE}`, "the watchdog reads a deliberate hold and does not restart the instance for `no-start`");
  await run.advance(0);
  assert.deepEqual(run.pool.hostAlerts().map(({ sentence }) => sentence), [SENTENCE]);
  const written = readFileSync(boardSignalsPath(run.settings.stateDir), "utf8");
  await run.advance(LOGIN_CHECK_EVERY_MS);
  assert.deepEqual(run.phases(), ["NBF-1:queued", "NBF-2:queued"]);
  assert.equal(readFileSync(boardSignalsPath(run.settings.stateDir), "utf8"), written);
  run.login.status = WORKS;
  await run.advance(LOGIN_CHECK_EVERY_MS);
  await run.advance(0);
  assert.equal(run.store.get().claudeLogin, undefined);
  assert.deepEqual(loadSignals(run.settings.stateDir), [], "the item clears itself");
  assert.deepEqual(run.pool.hostAlerts(), []);
  assert.deepEqual(run.phases(), ["NBF-1:running", "NBF-2:running"]);
  assert.equal(run.login.probeAsked, 0);
});

test("HEY-120: a pane hold clears only when the status works AND a probe passes, the probe at most every five minutes, and each held run resumes as login-restored with no fallback spent", async () => {
  const run = await board(["NBF-1", "NBF-2", "NBF-3"], 2, { status: WORKS, probe: false });
  await run.openAtLogin(LOGIN_PANE);
  await run.advance(MIN);
  assert.equal(run.store.get().claudeLogin?.via, "pane");
  assert.deepEqual(run.phases(), ["NBF-1:running", "NBF-2:running", "NBF-3:queued"], "the third ticket waits for a slot, and for the login");
  await run.advance(LOGIN_CHECK_EVERY_MS);
  assert.notEqual(run.store.get().claudeLogin, undefined);
  assert.equal(run.login.probeAsked, 1, "one probe, and none on the next minute's read");
  await run.advance(LOGIN_CHECK_EVERY_MS);
  assert.equal(run.login.probeAsked, 1);
  run.login.probe = true;
  await run.advance(LOGIN_PROBE_EVERY_MS);
  assert.equal(run.login.probeAsked, 2, "asked again after five minutes");
  assert.equal(run.store.get().claudeLogin, undefined, "the hold is dropped");
  assert.deepEqual(loadSignals(run.settings.stateDir), [], "and the item with it");
  for (const key of ["NBF-1", "NBF-2"]) assertResumedWithoutFallback(run, key);
  run.herdr.screens.clear();
  await run.advance(0);
  assert.deepEqual(run.phases().filter((phase) => phase.endsWith(":running")).length, 2);
  assert.deepEqual(run.entries().filter((entry) => entry.phase === "running").map((entry) => entry.loginHeld), [undefined, undefined]);
});

test("HEY-120: a login that cannot be read changes nothing: no hold, no item, and a hold that stands is kept", async () => {
  const run = await board(["NBF-1"], 1, { status: new Error("claude auth status did not answer") });
  await run.advance(0);
  assert.deepEqual(run.phases(), ["NBF-1:running"], "a flaky command does not stop the board");
  assert.equal(run.store.get().claudeLogin, undefined);
  assert.deepEqual(loadSignals(run.settings.stateDir), []);
  assert.deepEqual(run.pool.hostAlerts(), []);
  run.login.status = EXPIRED;
  await run.advance(LOGIN_CHECK_EVERY_MS);
  assert.notEqual(run.store.get().claudeLogin, undefined);
  run.login.status = "not json";
  await run.advance(LOGIN_CHECK_EVERY_MS);
  assert.notEqual(run.store.get().claudeLogin, undefined, "an unreadable answer does not say the login works");
  assert.equal(loadSignals(run.settings.stateDir).length, 1);
});

test("HEY-120: the account's details in the status never reach the board's files", async () => {
  const run = await board(["NBF-1"], 1, { status: EXPIRED });
  await run.advance(0);
  const written = [readFileSync(boardSignalsPath(run.settings.stateDir), "utf8"), JSON.stringify(run.store.get()), JSON.stringify(run.pool.hostAlerts())].join("\n");
  assert.ok(!written.includes("someone@example.com") && !written.includes("Secret Org"));
  assert.equal(loginSentence(HOST), SENTENCE);
});

test("HEY-120: a worker that wrote its outcome and went idle settles, whatever its pane quotes, and is not held at the login screen", async () => {
  const run = await board(["NBF-1"], 1);
  await run.advance(0);
  run.status.set(herdrName("NBF-1"), "working");
  await run.advance(MIN);
  writeFileSync(join(ticketDirectory(run.settings, "NBF-1"), "outcome.json"), JSON.stringify({ kind: "done", reason: "every Done-when line holds on main", evidence: ["npm test: 12 pass"] }));
  run.herdr.screens.set(String(run.entry("NBF-1").pane), LOGIN_PANE);
  run.status.set(herdrName("NBF-1"), "idle");
  await run.advance(MIN);
  assert.equal(run.entry("NBF-1").loginHeld, undefined, "no mark");
  assert.equal(run.store.get().claudeLogin, undefined, "no hold on the host's starts");
  assert.deepEqual(loadSignals(run.settings.stateDir), [], "no item");
  assert.equal(run.entry("NBF-1").phase, "finished", "its outcome was settled");
});

test("HEY-120: after the board restarts, a run held at the login screen is not sent the resume prompt, nor given a fresh agent", async () => {
  const run = await board(["NBF-1"], 1, { status: WORKS, probe: false });
  await run.openAtLogin(LOGIN_PANE);
  await run.advance(MIN);
  const restarted = run.restart({ claudeLoginReads: { host: HOST, status: async () => WORKS, probe: async () => false } });
  await restarted.tick();
  await restarted.claudeLoginSettled();
  assert.deepEqual(run.prompts(), [], "nothing typed into the login screen");
  assert.notEqual(run.entry("NBF-1").loginHeld, undefined, "still held");
  assert.deepEqual(run.requeues("NBF-1"), []);
});

test("HEY-120: a board that never held on the login writes no signal file and makes no state folder for it", async () => {
  const run = await board(["NBF-1"], 1);
  await run.advance(0);
  await run.advance(MIN);
  assert.equal(existsSync(boardSignalsPath(run.settings.stateDir)), false, "an empty list is not written where there is no file to clear it from");
});

test("HEY-120: an old claude-login item left in the signal file is cleared by the first tick of a board that holds nothing", async () => {
  const run = await board(["NBF-1"], 1);
  setSignals(run.settings.stateDir, "claude-login", [{ kind: "claude-login", key: null, target: HOST, reason: SENTENCE, since: T0, act: loginAct(HOST) }]);
  await run.advance(0);
  assert.deepEqual(loadSignals(run.settings.stateDir), []);
});
