// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: declaredGhAccount -- the transcript records are built here and `eventsOfTranscript` only reads them; no case asks which GitHub account
import assert from "node:assert/strict";
import { test } from "node:test";
import { eventsOfTranscript } from "../store.ts";
import type { TraceEvent } from "../store.ts";
import type { Carry } from "../ingest/ingest-state.types.ts";
import type { Block } from "./tool-call.types.ts";

const order = (second: number) => JSON.stringify({ type: "user", timestamp: stamp(second), message: { role: "user", content: '\n\n<pasted_content id="1">\nYou are `worker-9001` -- go.\n</pasted_content>' } });
const stamp = (second: number) => new Date(Date.parse("2026-10-04T10:00:00Z") + second * 1000).toISOString();
const usage = { input_tokens: 2, output_tokens: 20, cache_read_input_tokens: 100, cache_creation_input_tokens: 0 };
const bash = (command: string) => ({ type: "tool_use", id: command, name: "Bash", input: { command } });
const readFile = { type: "tool_use", id: "r", name: "Read", input: { file_path: "/x" } };
const said = { type: "text", text: "x" };

/** One record of message `id`, written `second`s in: the harness writes a message once per content block, its `content`. `side` marks a subagent's. */
const message = (second: number, { id, content, side = false }: Block) => JSON.stringify({ type: "assistant", timestamp: stamp(second), isSidechain: side, message: { id, model: "claude-sonnet-5-5", role: "assistant", content: [content], usage } });
const result = (second: number, thread: "main" | "side" = "main") => JSON.stringify({ type: "user", timestamp: stamp(second), isSidechain: thread === "side", message: { role: "user", content: [{ type: "tool_result", tool_use_id: "t", content: "ok" }] } });

const read = (lines: string[], carry: Carry | null = null, now?: number) => eventsOfTranscript({ text: lines.join("\n"), file: "t.jsonl", ledger: [], rowRepo: "a11ign/a11ign", carry, now });
/** What the next run is handed: `carry` as the state file holds it. */
// eslint-disable-next-line unicorn/prefer-structured-clone -- the state file is JSON, so the round trip through JSON is what the next run is handed
const saved = (carry: Carry): Carry => JSON.parse(JSON.stringify(carry));
const turn = (events: TraceEvent[], id: string) => events.find((event) => event.id === `turn:${id}`);

const CHECK = [order(0), message(5, { id: "m1", content: bash("cd x && pnpm run check:changed 2>&1 | tail") }), result(65), message(70, { id: "m2", content: said }), result(71)];
const NAMED = { tools: ["Bash"], commands: ["pnpm run check:changed"] };

test("the turn after a Bash call carries the call's tool and command head beside its tool time", () => {
  const after = turn(read(CHECK).events, "m2");
  assert.equal(after?.toolMs, 60_000);
  assert.deepEqual(after?.toolCall, NAMED);
});

test("a turn that follows no tool call has `toolCall: null`: after an order, after plain text, and after a prompt that came between", () => {
  const { events } = read(CHECK);
  assert.equal(turn(events, "m1")?.toolCall, null);
  const afterText = read([...CHECK.slice(0, 4), message(80, { id: "m3", content: said })]).events;
  assert.equal(turn(afterText, "m3")?.toolCall, null);
  const interrupted = read([...CHECK.slice(0, 3), order(68), message(70, { id: "m2", content: said })]).events;
  assert.deepEqual([turn(interrupted, "m2")?.toolMs, turn(interrupted, "m2")?.toolCall], [null, null]);
});

test("parallel calls are all named, and only the Bash ones have a command", () => {
  const lines = [order(0), message(5, { id: "m1", content: bash("npm run lint") }), message(6, { id: "m1", content: readFile }), result(7), result(9), message(10, { id: "m2", content: said })];
  assert.deepEqual(turn(read(lines).events, "m2")?.toolCall, { tools: ["Bash", "Read"], commands: ["npm run lint"] });
});

test("a read resumed between the call and its result still names the call", () => {
  const first = read(CHECK.slice(0, 2));
  const rest = read(CHECK.slice(2), saved(first.carry));
  assert.deepEqual(turn(rest.events, "m2")?.toolCall, NAMED);
});

test("a sidechain call is named on the next sidechain turn, not on the main thread's", () => {
  const lines = [order(0), message(1, { id: "m1", content: bash("npm test") }), message(2, { id: "s1", content: bash("npm run lint"), side: true }), result(3, "side"), message(4, { id: "s2", content: said, side: true }), result(9), message(10, { id: "m2", content: said })];
  const { events } = read(lines);
  assert.deepEqual(turn(events, "s2")?.toolCall?.commands, ["npm run lint"]);
  assert.deepEqual(turn(events, "m2")?.toolCall?.commands, ["npm test"]);
});

const timed = (events: TraceEvent[]) => [turn(events, "m2")?.toolMs, turn(events, "m2")?.toolCall];

test("a read that ends after the result, before the reply is written, still times and names the call", () => {
  const first = read(CHECK.slice(0, 3));
  const rest = read(CHECK.slice(3), saved(first.carry));
  assert.deepEqual(timed(rest.events), [60_000, NAMED]);
});

test("a reply held back as too young, after a call old enough to be read, is timed and named by the later run", () => {
  const lines = [order(0), message(5, { id: "m1", content: bash("npm test") }), result(605), message(610, { id: "m2", content: said })];
  const first = read(lines, null, Date.parse(stamp(615)));
  assert.deepEqual([turn(first.events, "m1")?.id, turn(first.events, "m2")], ["turn:m1", undefined], "POSITIVE CONTROL: the call is read and the reply is held");
  const rest = lines.join("\n").slice(first.consumed).split("\n");
  const resumed = read(rest, saved(first.carry));
  assert.deepEqual(timed(resumed.events), [600_000, { tools: ["Bash"], commands: ["npm test"] }]);
});

test("a read that ends between two parallel results times the call from the message that made it", () => {
  const lines = [order(0), message(5, { id: "m1", content: bash("npm test") }), result(20), result(65), message(70, { id: "m2", content: said })];
  const first = read(lines.slice(0, 3));
  const rest = read(lines.slice(3), saved(first.carry));
  assert.equal(turn(rest.events, "m2")?.toolMs, 60_000);
});

test("a prompt read before its reply still means no tool ran before the reply", () => {
  const first = read([...CHECK.slice(0, 3), order(68)]);
  const reply = read([message(70, { id: "m2", content: said })], saved(first.carry));
  assert.deepEqual(timed(reply.events), [null, null]);
});

test("neither the events nor the carry hold the token a command carried", () => {
  const token = `ghp_${"a1B2".repeat(9)}`;
  const { events, carry } = read([order(0), message(5, { id: "m1", content: bash(`node deploy.mjs ${token} && npm test ${token}`) }), result(65), message(70, { id: "m2", content: said })]);
  assert.deepEqual(turn(events, "m2")?.toolCall?.commands, ["npm test"], "POSITIVE CONTROL: the call was read");
  assert.equal(JSON.stringify({ events, carry }).includes(token), false);
});
