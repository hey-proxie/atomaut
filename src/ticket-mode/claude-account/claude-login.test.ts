// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the pane texts are fixtures and `claude` is never run: the pure readings, the queue's hold and the card's words are checked as values
/** HEY-120: an expired Claude login on the host is recognised from a pane and from `claude auth status`, not read as an idle agent; the hold, the sentence and the card say it in the ticket's words. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { emptyQueue, loadQueue, nextStarts, saveQueue, writerToStart } from "../queue-store/queue.ts";
import { enqueue, type Queue } from "../queue/queue-entries-and-outcomes.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { join } from "node:path";
import type { Ticket } from "../ticket-source/source.ts";
import { dropLoginHeld, holdLogin, holdRunOnLogin, loginAct, loginFromStatus, hasLoginHold, loginSentence, paneLoginState, releaseLogin, releaseRunOnLogin } from "./claude-login.ts";
import { reasonOf } from "../board-view/run-reason.ts";
import { runStatus } from "../board-view/pull-status-and-notes.ts";
import { requeueStopped } from "../queue/queue-pins.ts";
import { doesResumeStoppedSession } from "../queue/queue-blocker-wait.ts";
import { markStarting } from "../queue/queue-transitions.ts";
import { LIST_FIELDS } from "../queue-view/queue-view.ts";
import { attentionItems } from "../../mcp/needs-attention.ts";
import { healthOf, MINUTE, NOW as ATTENTION_NOW, queueOf } from "../../mcp/board/board-cases.test.support.ts";
import type { BoardSignal } from "../board-signals/store.types.ts";
import type { ViewEntry } from "../board-view/view-types-and-filters.ts";

const fixture = (name: string): string => readFileSync(new URL(`../fixtures/claude-login/${name}`, import.meta.url), "utf8");
const NOW = Date.UTC(2026, 11, 15, 19, 0, 0);
const ticket = (key: string) => ({ key, title: key, description: "", url: `https://linear.app/x/${key}`, branch: key.toLowerCase(), status: "Backlog", statusOrder: 0, team: "NBF", project: null, priority: 0 }) as Ticket;
const queued = (...keys: string[]) => ({ ...enqueue(emptyQueue(3), keys.map(ticket), { choice: { model: "sonnet", effort: "high" }, now: 0, planFirst: null }), paused: false });

test("HEY-120: a pane showing the login-expired text is classified login-expired, and an idle prompt is not", () => {
  assert.equal(paneLoginState(fixture("login-expired.pane.txt")), "login-expired");
  assert.equal(paneLoginState(fixture("idle-prompt.pane.txt")), null, "an idle worker that quoted the text far up its screen is not at the login screen");
  assert.equal(paneLoginState("> \n  ? for shortcuts\n"), null);
  assert.equal(paneLoginState(""), null);
});

test("HEY-120: each text Claude Code says when its login is spent is the login-expired state", () => {
  for (const text of ["Please run /login", "this login reached its time limit and cannot be renewed", "OAuth token has expired · Please sign in again", "Invalid API key · Please run /login"]) {
    assert.equal(paneLoginState(`> hello\n\n  ⎿  ${text}\n\n> `), "login-expired", text);
  }
  assert.equal(paneLoginState("Invalid API key in the config, see the docs\nand run /login elsewhere"), null, "`Invalid API key` counts only with `/login` on the same line");
});

test("HEY-120: loginFromStatus reads ok, expired by flag, expired by date, and unreadable", () => {
  const later = new Date(NOW + 10 * 86_400_000).toISOString();
  assert.deepEqual(loginFromStatus(JSON.stringify({ loggedIn: true, authMethod: "claude.ai", loginExpiresAt: later }), NOW), { state: "ok", authMethod: "claude.ai", expiresAt: NOW + 10 * 86_400_000 });
  assert.deepEqual(loginFromStatus(JSON.stringify({ loggedIn: true, authMethod: "oauth_token" }), NOW), { state: "ok", authMethod: "oauth_token" }, "a token has no time limit");
  assert.equal(loginFromStatus(JSON.stringify({ loggedIn: false }), NOW).state, "expired", "expired by flag");
  const byDate = loginFromStatus(JSON.stringify({ loggedIn: true, loginExpiresAt: new Date(NOW - 1000).toISOString() }), NOW);
  assert.equal(byDate.state, "expired", "expired by date");
  const stateAt = (loginExpiresAt: unknown) => loginFromStatus(JSON.stringify({ loggedIn: true, loginExpiresAt }), NOW).state;
  assert.equal(stateAt(new Date(NOW).toISOString()), "expired", "a time limit equal to now has passed");
  assert.equal(stateAt(NOW + 5_000_000), "ok", "a number of milliseconds");
  assert.equal(stateAt(Math.floor((NOW + 5_000_000) / 1000)), "ok", "a number of seconds");
  const unreadable = ["", "not json", "[]", "null", JSON.stringify({ authMethod: "claude.ai" }), JSON.stringify({ loggedIn: "yes" })];
  for (const text of unreadable) assert.equal(loginFromStatus(text, NOW).state, "unknown", JSON.stringify(text));
});

test("HEY-120: the reading copies only loggedIn, authMethod and loginExpiresAt: the email, the organisation and a token never reach it", () => {
  const status = { loggedIn: true, authMethod: "claude.ai", loginExpiresAt: new Date(NOW + 86_400_000).toISOString(), email: "someone@example.com", orgName: "Secret Org", orgId: "org-123", token: "sk-ant-oat01-SECRET", CLAUDE_CODE_OAUTH_TOKEN: "sk-ant-oat01-SECRET2" };
  const text = JSON.stringify(loginFromStatus(JSON.stringify(status), NOW));
  for (const secret of ["someone@example.com", "Secret Org", "org-123", "SECRET"]) assert.ok(!text.includes(secret), `${secret} is not in the reading`);
  const unreadable = JSON.stringify(loginFromStatus(`{"email":"someone@example.com", broken`, NOW));
  assert.ok(!unreadable.includes("someone@example.com"), "an unparseable text is not echoed either");
});

test("HEY-120: the sentence is the ticket's own, naming the host and the command, and the item says where an unattended host's token goes", () => {
  assert.equal(loginSentence("agents"), "the Claude login on agents expired: run `claude auth login` on agents");
  assert.match(loginAct("agents"), /claude auth login` on agents; for an unattended host, `claude setup-token` and the board's claude\.env \(docs\/guide\/install\.md\)/);
});

test("HEY-120: a login hold holds every start but a talk session's, and a check or retry writer, and is kept in the queue file", () => {
  const free = queued("NBF-1", "NBF-2");
  assert.equal(nextStarts(free, { load: 0, cores: 8 }).length, 2);
  const held = holdLogin(free, { since: NOW, via: "check", host: "agents" });
  assert.equal(hasLoginHold(held), true);
  assert.deepEqual(nextStarts(held, { load: 0, cores: 8 }), [], "no run starts while the login is expired");
  assert.deepEqual(nextStarts(held, { load: 0, cores: 8, now: NOW + 30 * 86_400_000 }), [], "a month later too: the login does not lapse by itself, as the allowance does");
  const talk = { ...held, entries: held.entries.map((entry) => (entry.ticket.key === "NBF-1" ? { ...entry, talk: true } : entry)) };
  assert.deepEqual(nextStarts(talk, { load: 0, cores: 8 }).map((entry) => entry.ticket.key), ["NBF-1"], "a person is at a talk session's terminal and sees the login screen");
  assert.equal(hasLoginHold(releaseLogin(held)), false);
  assert.equal(nextStarts(releaseLogin(held), { load: 0, cores: 8 }).length, 2, "dropping the hold starts them");
  const path = join(temporaryDirectory("claude-login-queue-"), "queue.json");
  saveQueue(path, held);
  assert.deepEqual(loadQueue(path, 3).claudeLogin, { since: NOW, via: "check", host: "agents" });
});

const writer = (id: string, over: object) => ({ id, request: "r", mode: "ticket", phase: "queued", queuedAt: 1, tickets: [], placement: "board", form: {}, model: "sonnet", effort: "high", ...over });
const withWriters = (...writers: object[]): Queue => ({ ...holdLogin(queued("NBF-1"), { since: NOW, via: "check", host: "agents" }), writers: writers as unknown as Queue["writers"] });

test("HEY-120: a check run or a retry of a failed request waits for the login, as it waits for the allowance, and a person's own request is not held", () => {
  const verifying = writer("check", { mode: "verify" });
  const retrying = writer("retry", { retryOf: { id: "w0", failure: "x" } });
  const mine = writer("mine", {});
  assert.equal(writerToStart(withWriters(verifying), NOW), undefined, "a check run waits");
  assert.equal(writerToStart(withWriters(retrying), NOW), undefined, "a retry waits");
  assert.equal(writerToStart(withWriters(verifying, mine), NOW)?.id, "mine", "a person's request is not held");
});

test("HEY-120: a hold keeps the time it began, and a pane seen at the login screen makes it a pane hold that a check never lowers", () => {
  const first = holdLogin(queued("NBF-1"), { since: NOW, via: "check", host: "agents" });
  assert.equal(holdLogin(first, { since: NOW + 60_000, via: "check", host: "agents" }), first, "the same hold again is no change, so no file is written");
  const pane = holdLogin(first, { since: NOW + 60_000, via: "pane", host: "agents" });
  assert.deepEqual(pane.claudeLogin, { since: NOW, via: "pane", host: "agents" });
  assert.deepEqual(holdLogin(pane, { since: NOW + 120_000, via: "check", host: "agents" }).claudeLogin, { since: NOW, via: "pane", host: "agents" });
});

test("HEY-120: a run held at the login screen reads Waiting: Claude login, never Needs you, and is queued again as login-restored with its session and no fallback", () => {
  const running = { ...queued("NBF-1"), entries: queued("NBF-1").entries.map((entry) => ({ ...entry, phase: "running" as const, workspace: "w1", pane: "p1", startedAt: NOW - 1000, waiting: true, prompt: "Do you trust this folder?" })) };
  const held = holdRunOnLogin(running, "NBF-1", NOW);
  const entry = held.entries[0];
  assert.deepEqual(entry.loginHeld, { since: NOW });
  assert.equal(entry.waiting, false, "a dialog it was marked waiting on is cleared: the one item is the host's");
  assert.equal(entry.prompt, undefined);
  assert.equal(runStatus(entry), "waiting");
  assert.equal(reasonOf(entry, NOW).line, "Waiting: Claude login");
  assert.deepEqual(holdRunOnLogin(held, "NBF-1", NOW + 5000).entries[0].loginHeld, { since: NOW }, "it keeps the time it was first held");
  assert.equal(dropLoginHeld(held, "NBF-1").entries[0].loginHeld, undefined);
  const resumed = releaseRunOnLogin(held, "NBF-1", { at: NOW + 600_000, session: "session-1" });
  const back = resumed.entries[0];
  assert.equal(back.phase, "queued");
  assert.equal(back.loginHeld, undefined, "the mark goes with the run's live fields");
  assert.equal(back.workspace, undefined);
  assert.equal(back.session, "session-1", "a session that did start is resumed with its context");
  assert.equal(back.fallbacks, undefined, "not a fallback: the run did no work and was not at fault");
  assert.equal(doesResumeStoppedSession(back), true, "its next round resumes the session, as after an update or a blocker wait");
  assert.equal(markStarting(resumed, "NBF-1", { now: NOW + 700_000 }).entries[0].stoppedForLogin, undefined, "and the mark goes once the round starts");
  assert.deepEqual(resumed.runLog?.["NBF-1"]?.at(-1), { at: NOW + 600_000, kind: "requeued", why: "login-restored" });
  assert.equal(requeueStopped(held, "NBF-1", { now: NOW, why: "update", record: {} }).entries[0].loginHeld, undefined);
});

test("HEY-120: the list view keeps loginHeld, so the board's pages and needs_attention see a held run as held", () => {
  assert.ok((LIST_FIELDS as readonly string[]).includes("loginHeld"));
});

const heldQueue: ViewEntry[] = [1, 2].map((n) => ({ ticket: { key: `NBF-${n}`, url: "u", branch: "b" }, phase: "queued", queuedAt: ATTENTION_NOW - 30 * MINUTE }));
const longHold = healthOf({ freeSlots: 5, startable: 0, holding: "2 queued, and the host's load is past its 16 cores", holdingForMs: 40 * MINUTE, sinceLastStartMs: 40 * MINUTE });
const loginSignal: BoardSignal = { kind: "claude-login", key: null, target: "agents", reason: loginSentence("agents"), since: ATTENTION_NOW - 40 * MINUTE, act: loginAct("agents") };
const kindsOf = (signals: readonly BoardSignal[] | null) => attentionItems({ asks: [], queue: queueOf(heldQueue), health: longHold, signals }, ATTENTION_NOW).map(({ kind }) => kind);

test("HEY-120: a hold the login causes is one item, the login's: the board's own hold item is not listed beside it", () => {
  assert.deepEqual(kindsOf(null), ["not-starting"], "a hold of another cause is still listed");
  assert.deepEqual(kindsOf([loginSignal]), ["claude-login"], "the login's item stands alone");
});
