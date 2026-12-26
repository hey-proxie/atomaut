// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- pure: the account's pause over in-memory records and fixture state directories, `claimStalledOrders` over a fixture reading, and `deliver` against a recording herdr; nothing reaches `gh`, `git` or a Claude process
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ACCOUNT_LIMIT_FLAG, UNREADABLE_RECORD, accountLimitFlag, accountLimitLogPath, nextLimit, pauseRefusal, pausedNow, readAccountLimits, tickAccountLimit,
  writeAccountLimits, ACCOUNT_LIMIT_FILE } from "./account-limit.ts";
import type { AccountLimit } from "./account-limit-record.types.ts";
import type { DeliverRequest, FakeHerdrBody, FakeHerdrInstall, FakeHerdrResult, OrderCause, SeatHerdrOptions, StateDirectoryBody } from "./account-limit.types.ts";
import { claimStalledOrders } from "../claims/claim-stall.ts";
import { deliver as settlingDeliver } from "../wake/fyi-queue.ts";
import { freeLimitMenuSeats, limitMenuTick } from "../wake/exit-and-limits.ts";
import { isLimitMenu, tellBlocked } from "../agents/worker-state.ts";
import { INSIDE } from "../review/review-trust.ts";
import { startedPanes } from "../packaging/started-programs/started-pane.ts";
import { CANARY_STATE_FILE } from "../org-health/claim-and-tick-readings.ts";
import { emptyCanaryState, type CanaryState } from "../org-health/fleet-build-readings.ts";
import { withMachineryFlag } from "../org-health.ts";
import { moduleSource } from "../lib/source-reading/source-text-reads.ts";

/** A test that is not ABOUT the clear's five-second settle does not wait it. */
const noSettle = () => {};
const deliver = (request: DeliverRequest) =>
  settlingDeliver(request.orders, { agents: request.agents, roster: request.roster }, { ...request.deps, sleep: noSettle });

/** The account the seats share in these tests; the production key is the home directory, which a test does not depend on. */
const ACCOUNT = "account-a";
const NOW = Date.parse("2026-10-13T09:00:00Z");
const RESET = Date.parse("2026-10-13T11:00:00Z");
const LIMIT: AccountLimit = { limitedUntil: RESET, seenOn: "ceo", text: "You've hit your session limit · resets 11am (UTC)" };

const agents = (spec: Record<string, string>) => Object.entries(spec).map(([label, status]) => ({ label, status }));
const checkout = {
  git: (_c: string, a: string[]) => (a.join(" ").includes("rev-parse") ? `${"d".repeat(40)}\n` : ""),
  link: () => null, exists: () => true, root: "/reviews-root", repoRoot: "/primary",
};

const engineerOrder = { session: "engineers", cause: "ready-row-unclaimed", causeKey: "engineers/ready-row-unclaimed/2131", prompt: "Ready row #2131 is unclaimed." };
const decisionOrder = { session: "ceo", cause: "state-reading", causeKey: "ceo/state-reading/1", prompt: "Decide the open question." };
const reviewOrder = { session: "reviewer-18", cause: "draft-awaiting-verdict", causeKey: "reviewer-18/draft-awaiting-verdict/pr-18/abc12345", prompt: "Draft #18 is green with no verdict at its head.", trust: INSIDE };

/** A herdr that opens a workspace and starts whatever it is asked to, recording every call. */
function recordingHerdr() {
  const calls: string[] = [];
  const pane = startedPanes();
  const run = (commandArguments: string[]) => {
    calls.push(commandArguments.join(" "));
    const answered = pane(commandArguments);
    if (answered !== null) return answered;
    if (commandArguments.includes("workspace") && commandArguments.includes("create")) {
      return JSON.stringify({ result: { root_pane: { pane_id: "wB:p1" }, workspace: { workspace_id: "wB" } } });
    }
    return "{}";
  };
  return { run, started: () => calls.filter((c) => c.includes("agent start")), prompted: () => calls.filter((c) => c.includes("agent send") || c.includes("agent prompt")) };
}

test("entering: a limit seen with no pause holding is said once, and the record holds until its reset", () => {
  const { next, events } = nextLimit(undefined, LIMIT, { now: NOW, account: ACCOUNT });
  assert.deepEqual(next, LIMIT);
  assert.deepEqual(events.map((event) => event.kind), ["enter"]);
  assert.match(events[0].line, /^Claude allowance spent on "ceo" until 2026-10-13T11:00:00\.000Z: Claude work is paused account-wide/);
});

function assertHeldAt(previous: AccountLimit | undefined, at: number): AccountLimit | undefined {
  const step = nextLimit(previous, LIMIT, { now: at, account: ACCOUNT });
  assert.deepEqual(step.events, [], `no line at ${new Date(at).toISOString()}`);
  return step.next;
}

test("holding: the next ticks with the same limit say nothing, and the pause is still there", () => {
  let previous: AccountLimit | undefined = LIMIT;
  for (const at of [NOW + 60_000, NOW + 120_000, RESET - 1]) previous = assertHeldAt(previous, at);
  assert.deepEqual(previous, LIMIT);
});

test("leaving: at its reset, with no limit seen, the pause is said once as ended and its record is dropped", () => {
  const { next, events } = nextLimit(LIMIT, null, { now: RESET, account: ACCOUNT });
  assert.equal(next, undefined);
  assert.deepEqual(events.map((event) => event.kind), ["leave"]);
  assert.deepEqual(nextLimit(undefined, null, { now: RESET + 60_000, account: ACCOUNT }), { next: undefined, events: [] }, "and not said again");
});

test("a session still showing the old message after its reset is not a new limit: the pause is left once", () => {
  const { next, events } = nextLimit(LIMIT, LIMIT, { now: RESET, account: ACCOUNT });
  assert.equal(next, undefined);
  assert.deepEqual(events.map((event) => event.kind), ["leave"]);
});

test("refused again after the reset: the old pause is left and the new one entered, with the new reset time", () => {
  const again: AccountLimit = { limitedUntil: RESET + 3_600_000, seenOn: "worker-7", text: "You've hit your session limit · resets 12pm (UTC)" };
  const { next, events } = nextLimit(LIMIT, again, { now: RESET + 60_000, account: ACCOUNT });
  assert.deepEqual(next, again);
  assert.deepEqual(events.map((event) => event.kind), ["leave", "enter"]);
  assert.match(events[1].line, /until 2026-10-13T12:00:00\.000Z/);
});

test("a newer reset while holding extends the pause silently", () => {
  const later: AccountLimit = { ...LIMIT, limitedUntil: RESET + 1_800_000 };
  const { next, events } = nextLimit(LIMIT, later, { now: NOW, account: ACCOUNT });
  assert.deepEqual(next, later);
  assert.deepEqual(events, []);
});

function withStateDirectory(body: StateDirectoryBody): void {
  const directory = mkdtempSync(join(tmpdir(), "account-limit-"));
  try {
    body(directory);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}
const flagOn = (): CanaryState => withMachineryFlag(emptyCanaryState(), { name: ACCOUNT_LIMIT_FLAG, on: true });
const flagOff = (): CanaryState => withMachineryFlag(emptyCanaryState(), { name: ACCOUNT_LIMIT_FLAG, on: false });

test("the record is written whole and read back by account; no file is no record, and a file that is not a record is unreadable", () => {
  withStateDirectory((directory) => {
    const path = join(directory, ACCOUNT_LIMIT_FILE);
    assert.deepEqual(readAccountLimits(path), {}, "absent: no record");
    writeAccountLimits(path, { [ACCOUNT]: LIMIT });
    assert.deepEqual(readAccountLimits(path), { [ACCOUNT]: LIMIT });
    assert.equal(readFileSync(path, "utf8").split("\n", 1)[0], "{");
    writeFileSync(path, "not json");
    assert.equal(readAccountLimits(path), null, "malformed: unreadable, which is not the same as no record");
    writeFileSync(path, "[]");
    assert.equal(readAccountLimits(path), null, "an array is not a record");
    writeFileSync(path, JSON.stringify({ [ACCOUNT]: { limitedUntil: "soon" } }));
    assert.equal(readAccountLimits(path), null, "an entry without a numeric reset is not a record");
  });
});

test("the flag is default off: a limited record holds nothing until `gate.accountLimitPause` is on", () => {
  withStateDirectory((directory) => {
    writeAccountLimits(join(directory, ACCOUNT_LIMIT_FILE), { [ACCOUNT]: LIMIT });
    assert.equal(pausedNow(NOW, { dir: directory, state: flagOff(), account: ACCOUNT }), null, "flag off");
    assert.equal(pausedNow(NOW, { dir: directory, state: { flags: {}, samples: [], memo: {} }, account: ACCOUNT }), null, "flag absent");
    assert.deepEqual(pausedNow(NOW, { dir: directory, state: flagOn(), account: ACCOUNT }), LIMIT, "flag on");
    assert.equal(pausedNow(RESET, { dir: directory, state: flagOn(), account: ACCOUNT }), null, "and it ends by itself at the reset");
  });
});

test("the record is kept per account: another account's pause holds nothing for this one", () => {
  withStateDirectory((directory) => {
    writeAccountLimits(join(directory, ACCOUNT_LIMIT_FILE), { "account-b": LIMIT });
    assert.equal(pausedNow(NOW, { dir: directory, state: flagOn(), account: ACCOUNT }), null);
    assert.deepEqual(pausedNow(NOW, { dir: directory, state: flagOn(), account: "account-b" }), LIMIT);
  });
});

test("an unreadable record holds Claude work with no end, until the file is repaired or the flag is off", () => {
  withStateDirectory((directory) => {
    const path = join(directory, ACCOUNT_LIMIT_FILE);
    writeFileSync(path, "{ not json");
    const held = pausedNow(RESET + 86_400_000, { dir: directory, state: flagOn(), account: ACCOUNT });
    assert.ok(held !== null, "held, whatever the time");
    assert.equal(held?.seenOn, UNREADABLE_RECORD);
    assert.match(pauseRefusal(held!), /account-limit\.json cannot be read/);
    writeFileSync(path, JSON.stringify({ [ACCOUNT]: { limitedUntil: "soon" } }));
    assert.ok(pausedNow(NOW, { dir: directory, state: flagOn(), account: ACCOUNT }) !== null, "a file that is not a record holds too");
    writeAccountLimits(path, {});
    assert.equal(pausedNow(NOW, { dir: directory, state: flagOn(), account: ACCOUNT }), null, "repaired: no limit recorded, so no pause");
    writeFileSync(path, "{ not json");
    assert.equal(pausedNow(NOW, { dir: directory, state: flagOff(), account: ACCOUNT }), null, "flag off releases it");
  });
});

test("an unknown flag (its canary state cannot be read) is not off: a recorded pause still holds, and a flag read OFF releases it", () => {
  withStateDirectory((directory) => {
    writeAccountLimits(join(directory, ACCOUNT_LIMIT_FILE), { [ACCOUNT]: LIMIT });
    writeFileSync(join(directory, CANARY_STATE_FILE), "{ not json");
    assert.equal(accountLimitFlag(directory), "unknown");
    assert.deepEqual(pausedNow(NOW, { dir: directory, state: undefined, account: ACCOUNT }), LIMIT, "unknown: the recorded pause holds");
    assert.equal(accountLimitFlag(directory, flagOff()), "off");
    assert.equal(pausedNow(NOW, { dir: directory, state: flagOff(), account: ACCOUNT }), null, "read OFF: released");
  });
});

test("the tick says a limit once, writes its record under the account, and an unreadable record holds without being rewritten", () => {
  withStateDirectory((directory) => {
    const said: string[] = [];
    const say = (line: string) => { said.push(line); };
    assert.equal(tickAccountLimit(null, NOW, { say, dir: directory, account: ACCOUNT }), null, "nothing seen, nothing held");
    assert.equal(tickAccountLimit(LIMIT, NOW, { say, dir: directory, account: ACCOUNT })?.limitedUntil, RESET);
    assert.equal(tickAccountLimit(LIMIT, NOW + 60_000, { say, dir: directory, account: ACCOUNT })?.limitedUntil, RESET);
    assert.equal(said.length, 1, "said once, on entering");
    assert.deepEqual(readAccountLimits(join(directory, ACCOUNT_LIMIT_FILE)), { [ACCOUNT]: LIMIT });
    assert.equal(readFileSync(accountLimitLogPath(directory), "utf8").trim().split("\n").length, 1, "logged once");
    writeFileSync(join(directory, ACCOUNT_LIMIT_FILE), "{ not json");
    assert.equal(tickAccountLimit(null, NOW, { say, dir: directory, account: ACCOUNT })?.seenOn, UNREADABLE_RECORD);
    assert.equal(readFileSync(join(directory, ACCOUNT_LIMIT_FILE), "utf8"), "{ not json", "the unreadable file is left as it is");
    assert.equal(said.length, 1, "no line for the unreadable record");
  });
});

test("CONTROL: with no pause, the same tick starts the engineer and the Codex reviewer", () => {
  const herdr = recordingHerdr();
  const got = deliver({ orders: [engineerOrder, decisionOrder, reviewOrder], agents: agents({ ceo: "working" }), roster: [], deps: { run: herdr.run, checkout, hostLoad: () => ({ load: 4, cores: 16 }) } as never });
  assert.ok(got.sent.some((line) => line.startsWith("worker-2131 <- engineers/")), got.sent.join("\n"));
  assert.ok(herdr.started().length >= 2, "the engineer and the reviewer were started");
});

test("with one limited session recorded: a ready row, a decision order and a green unreviewed PR claim nothing, start no Claude process and prompt no Claude seat, and DO start the Codex reviewer", () => {
  const herdr = recordingHerdr();
  const servedByRun: string[] = [];
  const got = deliver({ orders: [engineerOrder, decisionOrder, reviewOrder], agents: agents({ ceo: "working" }), roster: [], deps: {
    run: herdr.run, checkout, hostLoad: () => ({ load: 4, cores: 16 }), accountPause: LIMIT,
    serve: (order: OrderCause) => { servedByRun.push(order.causeKey); return { runId: "run-1", tier: "sonnet" } as never; },
  } as never });
  assert.deepEqual(servedByRun, [], "no `claude -p` decision run is asked for while limited");
  assert.deepEqual(got.sent.map((line) => line.split(" ", 1)[0]), ["reviewer-18"], "only the reviewer is sent: " + got.sent.join(" | "));
  assert.equal(got.refused.length, 2, "the engineer and the decision order are refused");
  assert.ok(got.refused.every((line) => line.includes("account's Claude allowance is spent on \"ceo\"")), got.refused.join("\n"));
  assert.equal(herdr.started().length, 1, "one process started, and it is the reviewer's");
  assert.ok(herdr.started()[0].includes("reviewer-18") || herdr.started()[0].includes("reviewer"), herdr.started()[0]);
  assert.deepEqual(herdr.prompted().filter((c) => !c.includes("reviewer")), [], "no prompt to a Claude seat");
});

test("after `limitedUntil` the same tick claims and starts again, from the record that is still on disk", () => {
  withStateDirectory((directory) => {
    writeAccountLimits(join(directory, ACCOUNT_LIMIT_FILE), { [ACCOUNT]: LIMIT });
    const herdr = recordingHerdr();
    const before = deliver({ orders: [engineerOrder], agents: agents({ ceo: "working" }), roster: [], deps: {
      run: herdr.run, checkout, hostLoad: () => ({ load: 4, cores: 16 }), accountPause: pausedNow(RESET - 1, { dir: directory, state: flagOn(), account: ACCOUNT }),
    } as never });
    assert.equal(before.sent.length, 0, "one millisecond before the reset the engineer is still refused");
    const after = deliver({ orders: [engineerOrder], agents: agents({ ceo: "working" }), roster: [], deps: {
      run: herdr.run, checkout, hostLoad: () => ({ load: 4, cores: 16 }), accountPause: pausedNow(RESET, { dir: directory, state: flagOn(), account: ACCOUNT }),
    } as never });
    assert.equal(after.sent.length, 1, "at the reset the pause is gone, so the engineer is started: " + after.refused.join(" | "));
    assert.equal(herdr.started().length, 1);
  });
});

test("a claimed row is not released by claim-stall while the account is limited, and is released when it is not", () => {
  const facts = { row: 2407, session: "worker-7", branch: "agent/x", worktree: "/wt/x", claimedAt: NOW - 3_600_000, openPrs: 0, ownPrs: [] };
  const reading = { kind: "release", why: "stalled", lastMoveAt: NOW - 3_600_000, idleMs: 3_600_000, nudgedAt: NOW - 1_800_000 };
  const readings = [{ facts: facts as never, reading: reading as never }];
  assert.equal(claimStalledOrders(readings, NOW, { accountPaused: true }).length, 0, "limited: the claim is kept");
  assert.equal(claimStalledOrders(readings, NOW, { accountPaused: false }).length, 1, "not limited: the stalled claim is released as it always was");
});

/**
 * The menu as the row quotes it: the question, and the two options the detector needs on the screen. No capture of the real screen exists in the repo, so this is the row's quote, not a recording.
 */
const MENU = "What do you want to do?\n  1. Stop and wait for limit to reset\n  2. Wait here\n  3. Switch to usage credits";
const SESSION = "11111111-2222-3333-4444-555555555555";
const SAID = "You've hit your session limit · resets 11am (UTC)";
const WRITTEN = Date.parse("2026-10-13T08:00:00Z");
const PAST = Date.parse("2026-10-13T12:00:00Z");

const quiet = () => {};

function tellBlockedOnPane(pane: string) {
  return withFakeHerdr(pane, homeSaying(SAID), () => {
    const path = join(madeDirectory("blocked-told-"), "blocked-told.json");
    const sent: string[] = []; const roster = [{ label: "worker-1", status: "blocked" }];
    const first = tellBlocked({ roster, path, send: (label) => { sent.push(label); }, report: quiet });
    const second = tellBlocked({ roster, path, send: (label) => { sent.push(label); }, report: quiet });
    return { sent, first, second };
  });
}

/** Every directory the menu tests make, removed when the file is done: the run checks that nothing is left in TMPDIR. */
const madeDirectories: string[] = [];
after(() => { for (const directory of madeDirectories) rmSync(directory, { recursive: true, force: true }); });

/**
 * A home whose transcript for {@link SESSION} last says `text`, written at WRITTEN.
 * @param text what the session last said
 */
function homeSaying(text: string): string {
  const home = madeDirectory("limit-menu-home-");
  mkdirSync(join(home, ".claude", "projects", "proj"), { recursive: true });
  writeFileSync(join(home, ".claude", "projects", "proj", `${SESSION}.jsonl`),
    `${JSON.stringify({ type: "assistant", timestamp: new Date(WRITTEN).toISOString(), message: { content: text } })}\n`);
  return home;
}

function madeDirectory(prefix: string): string {
  const directory = mkdtempSync(join(tmpdir(), prefix));
  madeDirectories.push(directory);
  return directory;
}

/**
 * A herdr for one seat: `agent get` names a claude session, `agent read` shows `pane` (throws for `null`), and every `send-keys` is recorded.
 * @param pane the text the seat's pane shows, or `null` when it cannot be read
 * @param options the seat's options
 * @param options.refuseKeys whether `send-keys` is refused
 */
function seatHerdr(pane: string | null, { refuseKeys = false }: SeatHerdrOptions = {}) {
  const calls: string[] = [];
  const run = (commandArguments: string[]) => {
    calls.push(commandArguments.join(" "));
    if (commandArguments.includes("get")) return JSON.stringify({ result: { agent: { agent: "claude", agent_session: { value: SESSION } } } });
    if (commandArguments.includes("read")) {
      if (pane === null) throw new Error("no pane");
      return pane;
    }
    if (refuseKeys && commandArguments.includes("send-keys")) throw new Error("send-keys refused");
    return "{}";
  };
  return { run, keys: () => calls.filter((c) => c.includes("send-keys")) };
}

test("the limit menu needs BOTH of its options on the screen: a quote of one is not the menu, and a pane that could not be read is not", () => {
  assert.equal(isLimitMenu(MENU), true);
  assert.equal(isLimitMenu("1. Stop and wait for limit to reset"), false);
  assert.equal(isLimitMenu(null), false);
});

test("CONTROL: a blocked seat on the limit menu whose reset has passed gets exactly one `esc`, and the freeing is said once", () => {
  const herdr = seatHerdr(MENU);
  const said: string[] = [];
  const freed = freeLimitMenuSeats(agents({ "worker-1": "blocked" }), { run: herdr.run, home: homeSaying(SAID), now: PAST,
    say: (line) => { said.push(line); }, state: flagOn() });
  assert.deepEqual(freed, ["worker-1"]);
  assert.deepEqual(herdr.keys(), ["--session org agent send-keys worker-1 esc"], "the one key is `esc`: never `enter`, never a digit");
  assert.deepEqual(said, ["freed 1 seats from the limit menu: worker-1"]);
});

test("a menu seat whose reset has NOT come is left alone: no key, and nothing said", () => {
  const herdr = seatHerdr(MENU);
  const said: string[] = [];
  const freed = freeLimitMenuSeats(agents({ "worker-1": "blocked" }), { run: herdr.run, home: homeSaying(SAID), now: NOW,
    say: (line) => { said.push(line); }, state: flagOn() });
  assert.deepEqual(freed, []);
  assert.deepEqual(herdr.keys(), []);
  assert.deepEqual(said, []);
});

test("a blocked seat on another question, not the menu, gets neither `esc` nor limit handling, even with a past reset", () => {
  const herdr = seatHerdr("Which branch should I use?\n(y/n)");
  const freed = freeLimitMenuSeats(agents({ "worker-1": "blocked" }), { run: herdr.run, home: homeSaying(SAID), now: PAST, say: quiet,
    state: flagOn() });
  assert.deepEqual(freed, []);
  assert.deepEqual(herdr.keys(), []);
});

test("only a `blocked` seat is freed: a working seat that shows the menu is not touched", () => {
  const herdr = seatHerdr(MENU);
  const freed = freeLimitMenuSeats(agents({ "worker-1": "working" }), { run: herdr.run, home: homeSaying(SAID), now: PAST, say: quiet,
    state: flagOn() });
  assert.deepEqual(freed, []);
  assert.deepEqual(herdr.keys(), []);
});

test("a menu seat whose last word is no longer the limit message (it has answered since) is not freed", () => {
  const herdr = seatHerdr(MENU);
  const freed = freeLimitMenuSeats(agents({ "worker-1": "blocked" }), { run: herdr.run, home: homeSaying("Done."), now: PAST, say: quiet,
    state: flagOn() });
  assert.deepEqual(freed, []);
  assert.deepEqual(herdr.keys(), []);
});

test("the flag OFF frees nothing, even a menu seat with a past reset; a pane that cannot be read frees nothing", () => {
  const off = seatHerdr(MENU);
  assert.deepEqual(freeLimitMenuSeats(agents({ "worker-1": "blocked" }), { run: off.run, home: homeSaying(SAID), now: PAST, say: quiet,
    state: flagOff() }), []);
  assert.deepEqual(off.keys(), []);
  const unreadable = seatHerdr(null);
  assert.deepEqual(freeLimitMenuSeats(agents({ "worker-1": "blocked" }), { run: unreadable.run, home: homeSaying(SAID), now: PAST, say: quiet,
    state: flagOn() }), []);
  assert.deepEqual(unreadable.keys(), []);
});

test("a seat whose `esc` is refused is not counted as freed, and nothing is said", () => {
  const herdr = seatHerdr(MENU, { refuseKeys: true });
  const said: string[] = [];
  const freed = freeLimitMenuSeats(agents({ "worker-1": "blocked" }), { run: herdr.run, home: homeSaying(SAID), now: PAST,
    say: (line) => { said.push(line); }, state: flagOn() });
  assert.deepEqual(freed, []);
  assert.deepEqual(said, []);
});

test("CONTROL: a blocked worker on the limit menu is neither told nor reported untold, in one tick or the next", () => {
  const path = join(madeDirectory("blocked-told-"), "blocked-told.json");
  const sent: string[] = [];
  const reported: string[] = [];
  const roster = [{ label: "worker-1", status: "blocked" }];
  const tell = () => tellBlocked({ roster, path, send: (label) => { sent.push(label); }, report: (line) => { reported.push(line); },
    onLimitMenu: (label) => label === "worker-1" });
  assert.deepEqual(tell(), { sent: [], untold: [] });
  assert.deepEqual(tell(), { sent: [], untold: [] });
  assert.deepEqual(sent, [], "no declare-or-decide text is typed into the menu");
  assert.deepEqual(reported, [], "no `stopped on a question` repeat");
});

test("a blocked worker NOT on the menu is still told, once: the menu skip does not swallow the ordinary stall", () => {
  const path = join(madeDirectory("blocked-told-"), "blocked-told.json");
  const sent: string[] = [];
  const roster = [{ label: "worker-2", status: "blocked" }];
  const result = tellBlocked({ roster, path, send: (label) => { sent.push(label); }, onLimitMenu: () => false });
  assert.deepEqual(sent, ["worker-2"]);
  assert.deepEqual(result, { sent: ["worker-2"], untold: [] });
});

/** The state directory a tick writes its record to: a fresh, empty one, so the record is the test's own. */
const tickDirectory = () => madeDirectory("limit-menu-state-");

/**
 * Runs `body` with a `herdr` first on PATH and HOME set to `home`, so the production readers (`defaultRun`, `paneOf`) run as they do in a tick. The fake
 * answers `agent get` with a claude session, `agent read` with `pane`, and logs every call; it returns the body's result with those calls.
 * @param pane the text the fake's `agent read` shows
 * @param home the directory used as HOME while `body` runs
 * @param body the code to run with the fake on PATH
 */
function withFakeHerdr<T>(pane: string, home: string, body: FakeHerdrBody<T>): FakeHerdrResult<T> {
  const bin = madeDirectory("limit-menu-bin-");
  const log = join(bin, "calls.log");
  const saved = installFakeHerdr({ bin, log, pane, home });
  try {
    const result = body();
    return { result, calls: existsSync(log) ? readFileSync(log, "utf8").trim().split("\n") : [] };
  } finally {
    restoreEnvironment(saved);
  }
}

function installFakeHerdr({ bin, log, pane, home }: FakeHerdrInstall) {
  const paneFile = join(bin, "pane.txt");
  const got = JSON.stringify({ result: { agent: { agent: "claude", agent_session: { value: SESSION } } } });
  writeFileSync(paneFile, pane);
  writeFileSync(join(bin, "herdr"), [
    "#!/bin/sh",
    `echo "$*" >> "${log}"`,
    'case "$*" in',
    `  *" get "*) echo '${got}' ;;`,
    `  *" read "*) cat "${paneFile}" ;;`,
    "esac",
    "",
  ].join("\n"), { mode: 0o755 });
  const saved = { PATH: process.env.PATH, HOME: process.env.HOME };
  process.env.PATH = `${bin}:${saved.PATH ?? ""}`;
  process.env.HOME = home;
  return saved;
}

function restoreEnvironment(saved: Readonly<Record<string, string | undefined>>): void {
  for (const [key, value] of Object.entries(saved)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
}

test("CONTROL, through the tick's own step: a menu seat whose reset has passed gets exactly one `esc`, no pause holds, and the freeing is said once", () => {
  const herdr = seatHerdr(MENU);
  const said: string[] = [];
  const pause = limitMenuTick(agents({ "worker-1": "blocked" }), { now: PAST, run: herdr.run, home: homeSaying(SAID), dir: tickDirectory(),
    say: (line) => { said.push(line); }, state: flagOn() });
  assert.equal(pause, null, "the reset has passed, so no account pause holds");
  assert.deepEqual(herdr.keys(), ["--session org agent send-keys worker-1 esc"], "the one key is `esc`");
  assert.deepEqual(said, ["freed 1 seats from the limit menu: worker-1"]);
});

test("through the tick's own step: before the reset the pause holds, the menu seat is left alone, and no key is sent", () => {
  const herdr = seatHerdr(MENU);
  const said: string[] = [];
  const pause = limitMenuTick(agents({ "worker-1": "blocked" }), { now: NOW, run: herdr.run, home: homeSaying(SAID), dir: tickDirectory(),
    say: (line) => { said.push(line); }, state: flagOn() });
  assert.equal(pause?.limitedUntil, RESET, "the account pause holds until the reset");
  assert.deepEqual(herdr.keys(), [], "no key is sent to the seat while the pause holds");
  assert.equal(said.length, 1, "only the pause's entering is said, not the freeing");
  assert.match(said[0], /^Claude allowance spent on/);
});

test("through the tick's own step: with the flag OFF nothing is freed and no pause holds, whatever the menu shows", () => {
  const herdr = seatHerdr(MENU);
  const pause = limitMenuTick(agents({ "worker-1": "blocked" }), { now: PAST, run: herdr.run, home: homeSaying(SAID), dir: tickDirectory(),
    say: quiet, state: flagOff() });
  assert.equal(pause, null);
  assert.deepEqual(herdr.keys(), []);
});

test("the default herdr readers, through a fake `herdr` on PATH: the tick frees a menu seat whose reset has passed with exactly one `esc`", () => {
  const said: string[] = [];
  const { result, calls } = withFakeHerdr(MENU, homeSaying(SAID), () => limitMenuTick(agents({ "worker-1": "blocked" }),
    { now: PAST, dir: tickDirectory(), say: (line) => { said.push(line); }, state: flagOn() }));
  assert.equal(result, null);
  assert.deepEqual(calls.filter((call) => call.includes(" send-keys ")), ["--session org agent send-keys worker-1 esc"],
    "the production reader names the seat, and the only key is `esc`");
  assert.deepEqual(said, ["freed 1 seats from the limit menu: worker-1"]);
});

test("the default pane reader, through a fake `herdr` on PATH: a blocked worker on the menu is neither told nor untold, and one on another question is told once", () => {
  const onMenu = tellBlockedOnPane(MENU);
  assert.deepEqual(onMenu.result, { sent: [], first: { sent: [], untold: [] }, second: { sent: [], untold: [] } });
  const otherQuestion = tellBlockedOnPane("Which branch should I use?\n(y/n)");
  assert.deepEqual(otherQuestion.result.sent, ["worker-1"], "the ordinary stall is told once");
  assert.equal(otherQuestion.calls.some((call) => call.includes(" read worker-1")), true, "the pane is read through the default reader");
});

test("#1412 THE TICK CALLS IT: `main` takes its pause from `limitMenuTick`, and no second copy of the freeing sits beside it (a SOURCE pin on placement only: `main` is not driven whole by any test)", () => {
  const source = moduleSource("wake.ts");
  assert.equal(source.split("const accountPause = limitMenuTick(agents);").length - 1, 1, "one call, in `main`");
  assert.doesNotMatch(source, /if \(accountPause === null\) freeLimitMenuSeats/, "the freeing is not called from `main` a second way");
});
