// no-token: none -- the board is a fake in memory; no herdr, instance or network is reached
// HEY-5: pane_input sends the board exactly one of a text, keys or a choice for a run's pane, only when confirmed, and answers the ticket, the pane, what was typed and the screen after
import assert from "node:assert/strict";
import { test } from "node:test";
import { testEach } from "../lib/test-each.ts";
import { CONCISE_BYTES } from "./cap.ts";
import { fakeBoard, type Routes } from "./fake-board.test.support.ts";
import { paneInputTools } from "./pane-input-tool.ts";

const TYPED = { key: "HEY-2", pane: "w1:p1", sent: "text \"continue\"", screen: "● Carrying on.\n\n> \n" };
const ROUTES: Routes = { "POST /api/queue/HEY-2/input": TYPED };

async function call(args: Record<string, unknown>, routes: Routes = ROUTES) {
  const board = fakeBoard(routes);
  const [tool] = paneInputTools({ board });
  return { tool, ...(await tool.call(args)), calls: board.calls };
}

testEach("a confirmed call posts its one input to the run's input action", [
  { name: "text", input: { text: "continue" } },
  { name: "keys", input: { keys: ["esc"] } },
  { name: "choice", input: { choice: "Yes, I accept" } },
], async ({ input }) => {
  const { calls, isError } = await call({ key: "HEY-2", ...input, confirm: true });
  assert.equal(isError, undefined);
  assert.deepEqual(calls, [{ method: "POST", path: "/api/queue/HEY-2/input", body: input }]);
});

test("the answer names the ticket and the pane, says what was typed, and shows the screen after", async () => {
  const { text } = await call({ key: "HEY-2", text: "continue", confirm: true });
  assert.equal(text, "typed text \"continue\" into HEY-2's pane w1:p1; the screen after:\n● Carrying on.\n\n>");
});

test("a screen the board could not read is said, not shown empty", async () => {
  const { text } = await call({ key: "HEY-2", text: "continue", confirm: true }, { "POST /api/queue/HEY-2/input": { ...TYPED, screen: null } });
  assert.equal(text, "typed text \"continue\" into HEY-2's pane w1:p1; the board could not read the screen after: read it with pane");
});

test("a long screen keeps its newest lines within 2 KB, and sends the reader to pane, not to a second call that would type again", async () => {
  const screen = Array.from({ length: 200 }, (_, n) => `line ${n} ${"x".repeat(60)}`).join("\n");
  const { text } = await call({ key: "HEY-2", text: "continue", confirm: true }, { "POST /api/queue/HEY-2/input": { ...TYPED, screen } });
  assert.ok(Buffer.byteLength(text, "utf8") <= CONCISE_BYTES);
  assert.match(text.split("\n")[1], /^\(\d+ older lines left out: read the pane with pane\)$/);
  assert.match(text.split("\n").at(-1) ?? "", /^line 199 x+$/);
  assert.doesNotMatch(text, /call again/);
});

testEach("without confirm: true, or with none or two inputs, the board is sent nothing", [
  { name: "no confirm", args: { key: "HEY-2", text: "continue" }, text: "refused: typing into HEY-2's pane needs confirm: true, so it is never done by a default or a guess" },
  { name: "confirm: false", args: { key: "HEY-2", keys: ["esc"], confirm: false }, text: "refused: typing into HEY-2's pane needs confirm: true, so it is never done by a default or a guess" },
  { name: "no input", args: { key: "HEY-2", confirm: true }, text: "refused: give exactly one of text, keys, choice" },
  { name: "two inputs", args: { key: "HEY-2", text: "a", choice: "b", confirm: true }, text: "refused: give exactly one of text, keys, choice" },
  { name: "no key", args: { text: "a", confirm: true }, text: "key must be a ticket's key, such as A11-467" },
], async ({ args, text }) => {
  const answer = await call(args);
  assert.deepEqual({ text: answer.text, isError: answer.isError, calls: answer.calls }, { text, isError: true, calls: [] });
});

test("the board's refusal is the tool's answer, unchanged", async () => {
  const error = "HEY-2 is queued: its run has no terminal yet";
  const answer = await call({ key: "HEY-2", text: "continue", confirm: true }, { "POST /api/queue/HEY-2/input": () => [409, { error }] });
  assert.deepEqual({ text: answer.text, isError: answer.isError }, { text: error, isError: true });
});

test("the tool is marked destructive, and its input requires the key and confirm", async () => {
  const { tool } = await call({});
  assert.deepEqual(tool.annotations, { readOnlyHint: false, destructiveHint: true, openWorldHint: false });
  assert.deepEqual((tool.inputSchema as { required: string[] }).required, ["key", "confirm"]);
});
