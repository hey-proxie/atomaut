// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: declaredGhAccount -- herdr, the clock and the board are injected fakes; no `gh` call is made
import assert from "node:assert/strict";
import { test } from "node:test";
import { testEach } from "../../lib/test-each.ts";
import { paneFixture, PRIVATE_ADDRESS } from "../fixtures/pane/pane-fixtures.ts";
import { paneInputRoute } from "./pane-input-route.ts";
import type { PaneType } from "./pane-input-route.types.ts";
import { poolFixture } from "../pool/pool-fixture.ts";
import { herdrName } from "../pool/pool.ts";
import { pickChoice } from "./pool-pane-input.ts";
import type { PaneTyped } from "./pool-pane-input.types.ts";
import { replace, type Entry } from "../queue/queue-entries-and-outcomes.ts";
import { logOf } from "../queue/run-log.ts";
import type { AnswerWithError, WhileSettling } from "./pane-input-route.types.ts";

const PANE = "w1:p1";
const BYPASS = paneFixture("bypass");
const SUBAGENT = paneFixture("safety-rm-2-1-348-subagent");
/** The subagent's prompt on a narrow pane: its key hint wrapped onto a second line. */
const WRAPPED = SUBAGENT.replace(" · esc to cancel", " · esc to\n cancel");
/** A prompt only the warning's text reads: no selector and no numbers. */
const UNMARKED = SUBAGENT.replace(" ❯ 1. Yes", " Yes").replace("   2. No", " No");

/** A board's pool over fakes with NBF-1 running in `w1:p1`, and what it did: herdr's calls, the waits and the board's log lines. */
async function liveRun() {
  const made = poolFixture({ keys: ["NBF-1"], now: () => 100 });
  await made.pool.tick();
  const waits: number[] = [];
  const whileSettling: WhileSettling = {};
  const pool = made.restart({ wait: async (ms: number) => { waits.push(ms); await whileSettling.act?.(); } });
  made.status.set(herdrName("NBF-1"), "idle");
  const set = (change: Partial<Entry>) => made.store.set(replace(made.store.get(), "NBF-1", (entry) => ({ ...entry, ...change })));
  const sent = () => made.herdr.calls.filter((commandArguments) => commandArguments[3] === "prompt" || commandArguments[3] === "send-keys").map((commandArguments) => commandArguments.slice(3));
  const typed = () => logOf(made.store.get(), "NBF-1").filter((event) => event.kind === "pane-input");
  return { ...made, pool, waits, whileSettling, set, sent, typed };
}

type Run = Awaited<ReturnType<typeof liveRun>>;

/**
 * The route's answer to `body` for the run.
 *
 * @param run the board's pool and fakes
 * @param body the request's body
 * @param key the ticket asked for
 */
function ask(run: Run, body: Record<string, unknown>, key?: string) {
  return post(run.pool.typeIntoPane, body, key);
}

/**
 * The route's answer over a pool's typing, and the lines the board logged meanwhile.
 *
 * @param type the pool's typing
 * @param body the request's body
 * @param key the ticket asked for
 */
async function post(type: PaneType | undefined, body: Record<string, unknown>, key = "NBF-1") {
  const logged = captureLog();
  try {
    const [status, answer] = await paneInputRoute(type, key, body);
    return { status, answer: answer as PaneTyped & AnswerWithError, log: logged.lines() };
  } finally {
    logged.restore();
  }
}

/** Hold what is written to stderr until `restore`. */
function captureLog() {
  const written: string[] = [];
  const write = process.stderr.write;
  process.stderr.write = ((chunk: unknown) => { written.push(String(chunk)); return true; }) as typeof process.stderr.write;
  return { lines: () => written.join(""), restore: () => { process.stderr.write = write; } };
}

test("a choice of \"Yes, I accept\" on the bypass dialog sends down and enter to the run's pane, waits 2 seconds, and answers the screen after", async () => {
  const run = await liveRun();
  run.herdr.screens.set(PANE, BYPASS);
  const { status, answer, log } = await ask(run, { choice: "Yes, I accept" });
  assert.equal(status, 200);
  assert.deepEqual(run.sent(), [["send-keys", PANE, "down", "enter"]]);
  assert.deepEqual(run.waits, [2000]);
  assert.deepEqual({ key: answer.key, pane: answer.pane, sent: answer.sent }, { key: "NBF-1", pane: PANE, sent: "choice \"Yes, I accept\" (keys down enter)" });
  assert.match(answer.screen ?? "", /2\. Yes, I accept/);
  assert.match(log, /^ticket:serve: operator: NBF-1 pane w1:p1: typed choice "Yes, I accept" \(keys down enter\)$/m);
  assert.deepEqual(run.typed(), [{ at: 100, kind: "pane-input", by: "person", sent: answer.sent }]);
});

test("a text is typed and submitted to the run's pane, and clears the run's idle clock so the idle watch sends no resume prompt", async () => {
  const run = await liveRun();
  run.set({ idleSince: 5, idleBackground: true });
  const { status, answer } = await ask(run, { text: "continue" });
  assert.deepEqual([status, answer.sent], [200, "text \"continue\""]);
  assert.deepEqual(run.sent(), [["prompt", PANE, "continue"]]);
  assert.deepEqual([run.entry("NBF-1").idleSince, run.entry("NBF-1").idleBackground], [undefined, undefined]);
});

test("a choice clears the idle clock too; keys, such as esc to interrupt, leave it", async () => {
  const run = await liveRun();
  run.set({ idleSince: 5 });
  await ask(run, { keys: ["esc"] });
  assert.deepEqual(run.sent(), [["send-keys", PANE, "esc"]]);
  assert.equal(run.entry("NBF-1").idleSince, 5);
  run.herdr.screens.set(PANE, BYPASS);
  await ask(run, { choice: "No, exit" });
  assert.equal(run.entry("NBF-1").idleSince, undefined);
});

test("a parked run, finished with its workspace open, is typed into too", async () => {
  const run = await liveRun();
  run.set({ phase: "finished", outcome: { kind: "needs-human", reason: "which colour?" } });
  const { status } = await ask(run, { text: "blue" });
  assert.equal(status, 200);
  assert.deepEqual(run.sent(), [["prompt", PANE, "blue"]]);
});

test("what was typed, the screen after and the log lines carry the leak patterns' replacements, while the agent is sent the text as typed", async () => {
  const run = await liveRun();
  run.herdr.screens.set(PANE, paneFixture("working-with-lan-address"));
  const text = `curl ${PRIVATE_ADDRESS}`;
  const { answer, log } = await ask(run, { text });
  assert.deepEqual(run.sent(), [["prompt", PANE, text]]);
  assert.equal(answer.sent, "text \"curl [redacted: private LAN IPv4 address]\"");
  assert.match(answer.screen ?? "", /\[redacted: private LAN IPv4 address\]:8765/);
  assert.match(log, /operator: NBF-1 pane w1:p1: typed text "curl \[redacted: private LAN IPv4 address\]"/);
  assert.ok(![answer.sent, answer.screen, log, JSON.stringify(run.typed())].join("\n").includes(PRIVATE_ADDRESS));
});

test("a typing made while the first waits to read the screen is refused too, since the screen may not yet show the first one's keys", async () => {
  const run = await liveRun();
  run.herdr.screens.set(PANE, BYPASS);
  const meanwhile: number[] = [];
  run.whileSettling.act = async () => {
    run.whileSettling.act = undefined;
    const reply = await paneInputRoute(run.pool.typeIntoPane, "NBF-1", { choice: "No, exit" });
    meanwhile.push(reply[0]);
  };
  await paneInputRoute(run.pool.typeIntoPane, "NBF-1", { choice: "Yes, I accept" });
  assert.deepEqual([meanwhile, run.sent()], [[409], [["send-keys", PANE, "down", "enter"]]]);
});

test("a second typing into a pane while one is under way is refused, so no keys are counted from a screen the first has yet to change", async () => {
  const run = await liveRun();
  run.herdr.screens.set(PANE, BYPASS);
  const choose = () => paneInputRoute(run.pool.typeIntoPane, "NBF-1", { choice: "Yes, I accept" });
  const both = await Promise.all([choose(), choose()]);
  assert.deepEqual(both.map(([status]) => status).toSorted((a, b) => a - b), [200, 409]);
  assert.deepEqual(both.find(([status]) => status === 409)?.[1], { error: "NBF-1's pane is being typed into by another call: read it with pane, then call again" });
  assert.deepEqual(run.sent(), [["send-keys", PANE, "down", "enter"]]);
  const [chosenStatus] = await choose();
  assert.equal(chosenStatus, 200, "the pane is free again once the first is done");
});

const ESC = "\u{1B}";

testEach("a body that names no one input a person may type is a 400 that says what is allowed, and nothing is typed", [
  { name: "none", body: {}, error: /^give exactly one of text, keys, choice$/ },
  { name: "two", body: { text: "a", keys: ["esc"] }, error: /^give exactly one of/ },
  { name: "a new line", body: { text: "one\ntwo" }, error: /^text must be one line with no control character/ },
  { name: "an escape sequence", body: { text: `a${ESC}[B` }, error: /^text must be one line with no control character/ },
  { name: "a blank text", body: { text: "  " }, error: /^text must be a non-empty string$/ },
  { name: "a long text", body: { text: "x".repeat(2001) }, error: /^text must be at most 2000 characters$/ },
  { name: "a choice that is no string", body: { choice: true }, error: /^choice must be a non-empty string or the number of a choice$/ },
  { name: "a choice that is no whole number", body: { choice: 1.5 }, error: /^choice must be a non-empty string or the number of a choice$/ },
  { name: "an unknown key", body: { keys: ["ctrl+c"] }, error: /^keys must be a list of 1 to 10 of esc, enter/ },
  { name: "no key", body: { keys: [] }, error: /^keys must be a list/ },
  { name: "eleven keys", body: { keys: Array.from({ length: 11 }, () => "down") }, error: /^keys must be a list/ },
], async ({ body, error }) => {
  const run = await liveRun();
  const { status, answer } = await ask(run, body);
  assert.equal(status, 400);
  assert.match(answer.error ?? "", error);
  assert.deepEqual(run.sent(), []);
});

test("a ticket with no run is a 404, a run with no workspace a 409 that says why, and a board whose pool types into no pane a 501", async () => {
  const run = await liveRun();
  const asked = await ask(run, { text: "a" }, "NBF-9");
  assert.deepEqual(asked.answer, { error: "NBF-9 has no run on the board" });
  run.set({ phase: "queued", workspace: undefined, pane: undefined });
  const queued = await ask(run, { text: "a" });
  assert.deepEqual([queued.status, queued.answer.error], [409, "NBF-1 is queued: its run has no terminal yet"]);
  run.set({ phase: "finished" });
  const closed = await ask(run, { text: "a" });
  assert.deepEqual([closed.status, closed.answer.error], [409, "NBF-1's run has ended and its workspace is closed, so there is no terminal to type into"]);
  assert.deepEqual(run.sent(), []);
  const posted = await post(undefined, { text: "a" });
  assert.deepEqual([posted.status, run.typed()], [501, []]);
});

testEach("a choice the screen does not allow is a 409 that says why, and no key is sent", [
  { name: "no match", screen: BYPASS, choice: "Maybe", error: "NBF-1's pane has no choice matching \"Maybe\": its dialog's choices are \"No, exit\", \"Yes, I accept\"" },
  { name: "two matches", screen: "Run it?\n\n ❯ 1. Yes, once\n   2. Yes, always\n\n Esc to cancel", choice: "Yes", error: "NBF-1's pane has 2 choices matching \"Yes\": its dialog's choices are \"Yes, once\", \"Yes, always\"" },
  { name: "words inside a choice", screen: "Run it?\n\n ❯ 1. Yes\n   2. Yes, I know the risk\n\n Esc to cancel", choice: "No", error: "NBF-1's pane has no choice matching \"No\": its dialog's choices are \"Yes\", \"Yes, I know the risk\"" },
  { name: "part of a word", screen: BYPASS, choice: "Ye", error: "NBF-1's pane has no choice matching \"Ye\": its dialog's choices are \"No, exit\", \"Yes, I accept\"" },
  { name: "no dialog", screen: paneFixture("idle"), choice: "Yes", error: "NBF-1's pane shows no dialog to choose from: read it with pane, and send text or keys" },
], async ({ screen, choice, error }) => {
  const run = await liveRun();
  run.herdr.screens.set(PANE, screen);
  const { status, answer, log } = await ask(run, { choice });
  assert.deepEqual([status, answer.error], [409, error]);
  assert.deepEqual([run.sent(), run.typed(), log], [[], [], ""]);
});

test("a prompt herdr refuses, as it does on a dialog, is a 502 that says what answers one, and nothing is recorded as typed", async () => {
  const run = await liveRun();
  const refusing = run.restart({ herdr: (commandArguments: string[]) => {
    if (commandArguments[3] === "prompt") throw Object.assign(new Error("herdr exited 1"), { stderr: "error: agent_blocked\n" });
    return run.herdr.run(commandArguments);
  } });
  const { status, answer } = await post(refusing.typeIntoPane, { text: "continue" });
  assert.deepEqual([status, answer.error], [502, "herdr did not take the text for NBF-1's pane: error: agent_blocked; it is on a dialog, which choice or keys answer"]);
  assert.deepEqual(run.typed(), []);
});

test("a text is not typed onto a dialog, whose selected choice its enter would press, even when herdr would take it", async () => {
  const run = await liveRun();
  run.herdr.screens.set(PANE, BYPASS);
  const { status, answer, log } = await ask(run, { text: "continue" });
  assert.deepEqual([status, answer.error], [409, "NBF-1's pane shows a dialog, whose selected choice a text's enter would press: answer it with choice or keys. Its choices are \"No, exit\", \"Yes, I accept\""]);
  assert.deepEqual([run.sent(), run.typed(), log], [[], [], ""]);
});

test("a choice is named by the words pane shows, leak patterns' replacements and all, and a choice cut through a private address leaks none of it", async () => {
  const run = await liveRun();
  const long = `Fetch from ${"a".repeat(98)} ${PRIVATE_ADDRESS}`;
  run.herdr.screens.set(PANE, `Which?\n\n ❯ 1. ${long}\n   2. Fetch from ${PRIVATE_ADDRESS}\n\n Esc to cancel`);
  const refused = await ask(run, { choice: "Maybe" });
  assert.equal(refused.status, 409);
  assert.doesNotMatch(refused.answer.error ?? "", new RegExp(PRIVATE_ADDRESS.split(".").slice(0, 2).join(String.raw`\.`)));
  const { status, answer } = await ask(run, { choice: "Fetch from [redacted: private LAN IPv4 address]" });
  assert.deepEqual([status, answer.sent], [200, "choice \"Fetch from [redacted: private LAN IPv4 address]\" (keys down enter)"]);
});

testEach("pickChoice moves from the selected choice to the one named, whichever way it lies", [
  { name: "the trust dialog, unnumbered", screen: paneFixture("trust"), wanted: "yes, add it", choice: "Yes, add it", keys: ["down", "enter"] },
  { name: "a selector already moved down goes back up", screen: BYPASS.replace("❯ 1.", "  1.").replace("  2.", "❯ 2."), wanted: "No", choice: "No, exit", keys: ["up", "enter"] },
  { name: "the selected choice is only pressed", screen: BYPASS, wanted: "No, exit", choice: "No, exit", keys: ["enter"] },
  { name: "a choice named by the words it begins with", screen: "Run it?\n\n ❯ 1. Yes\n   2. No, and tell Claude what to do\n\n Esc to cancel", wanted: "no", choice: "No, and tell Claude what to do", keys: ["down", "enter"] },
  { name: "a choice named whole wins over one that begins with it", screen: "Run it?\n\n ❯ 1. Yes, and don't ask again\n   2. Yes\n\n Esc to cancel", wanted: "Yes", choice: "Yes", keys: ["down", "enter"] },
], ({ screen, wanted, choice, keys }) => {
  assert.deepEqual(pickChoice(screen, wanted), { choice, keys });
});

test("a dialog that marks no selected choice is chosen from by keys alone", () => {
  const picked = pickChoice("Run it?\n\n   1. Yes\n   2. No\n\n Enter to confirm · Esc to cancel", "Yes");
  assert.ok("refusal" in picked);
  assert.match(picked.refusal, /^shows no selected choice/);
});

testEach("HEY-427: a text is not typed onto a subagent's dialog on a pane herdr calls working", [
  { name: "as captured", screen: SUBAGENT, answer: /answer it with choice or keys\. Its choices are "Yes", "No"$/ },
  { name: "its key hint wrapped", screen: WRAPPED, answer: /answer it with choice or keys\. Its choices are "Yes", "No"$/ },
  { name: "one only the warning's text reads", screen: UNMARKED, answer: /read it with pane and answer it with keys$/ },
], async ({ screen, answer: expected }) => {
  const run = await liveRun();
  run.status.set(herdrName("NBF-1"), "working");
  run.herdr.screens.set(PANE, screen);
  const { status, answer } = await ask(run, { text: "what are you doing?" });
  assert.equal(status, 409);
  assert.match(answer.error ?? "", expected);
  assert.deepEqual([run.sent(), run.typed()], [[], []]);
});

testEach("HEY-427: a choice given by its number, as a number or as text, picks the choice drawn with it and is answered in words", [
  { name: "a number", choice: 2 },
  { name: "a number as text", choice: "2" },
], async ({ choice }) => {
  const run = await liveRun();
  run.herdr.screens.set(PANE, BYPASS);
  const { status, answer } = await ask(run, { choice });
  assert.deepEqual([status, answer.sent], [200, "choice \"Yes, I accept\" (keys down enter)"]);
});

testEach("HEY-427: a number that names no choice is a 409 that lists the choices by their words", [
  { name: "a number the menu lacks", screen: BYPASS, error: "NBF-1's pane has no choice matching \"7\": its dialog's choices are \"No, exit\", \"Yes, I accept\"" },
  { name: "a menu without numbers", screen: paneFixture("trust"), error: /^NBF-1's pane has no choice matching "7": its dialog's choices are "/ },
], async ({ screen, error }) => {
  const run = await liveRun();
  run.herdr.screens.set(PANE, screen);
  const { status, answer } = await ask(run, { choice: 7 });
  assert.equal(status, 409);
  if (typeof error === "string") assert.equal(answer.error, error);
  else assert.match(answer.error ?? "", error);
  assert.deepEqual(run.sent(), []);
});

test("HEY-427: a number on a menu drawn without numbers picks nothing, even one it has as many choices as", () => {
  const picked = pickChoice(paneFixture("trust"), "1");
  assert.ok("refusal" in picked);
  assert.match(picked.refusal, /^has no choice matching "1"/);
});

test("HEY-427: a choice whose words are a number wins over the choice drawn with it", () => {
  assert.deepEqual(pickChoice("How many?\n\n ❯ 1. 2\n   2. 1\n\n Esc to cancel", "1"), { choice: "1", keys: ["down", "enter"] });
});
