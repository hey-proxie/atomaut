// @ts-check
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { answerOf, FRONT_ANSWER_MS, FRONT_BRIEF, Front, frontArguments, PASS, SELF } from "./front.ts";
import type { Child, Processes } from "./seams.ts";

const scratch = mkdtempSync(join(tmpdir(), "voice-front-"));
const folder = join(scratch, "front");
after(() => rmSync(scratch, { recursive: true, force: true }));

/** A `claude` that answers each message it is written with `answers`, in turn, as stream-json; `null` is an answer never given. Records what it was written and how it was started. */
function fakeClaude(answers: (string | null)[]) {
  const written: string[] = [];
  const started: { file: string; args: readonly string[] }[] = [];
  let killed = 0;
  const processes: Processes = {
    spawn: (file, args) => {
      started.push({ file, args });
      const [stdin, stdout] = [new PassThrough(), new PassThrough()];
      const events = new EventEmitter();
      stdin.on("data", (chunk: Buffer) => {
        const message = JSON.parse(String(chunk)) as { message: { content: string } };
        written.push(message.message.content);
        const answer = answers.shift();
        if (answer === null || answer === undefined) return;
        stdout.write(`${JSON.stringify({ type: "assistant", message: { content: [{ type: "text", text: answer }] } })}\n`);
        stdout.write(`${JSON.stringify({ type: "result" })}\n`);
      });
      const child = { pid: 4242, stdin, stdout, stderr: null, kill: () => { killed += 1; events.emit("exit", null); return true; }, once: events.once.bind(events) };
      return child as unknown as Child;
    },
    isAlive: () => true,
    signal: () => {},
  };
  return { processes, written, started, killed: () => killed };
}

/** A wait that never ends: the answer always wins the race. */
const never = () => new Promise<void>(() => {});

test("the front is one claude process, started warm with no tools and no settings, asked each message in turn", async () => {
  const claude = fakeClaude([`${PASS} Let me check what's running.`, `${SELF} You're welcome.`]);
  const front = new Front({ processes: claude.processes, claude: "/bin/claude", folder, log: () => {}, wait: never });
  front.warm();
  assert.deepEqual(await front.answer("what is the board doing"), { say: "Let me check what's running.", pass: true });
  assert.deepEqual(await front.answer("thanks"), { say: "You're welcome.", pass: false });
  assert.equal(claude.started.length, 1, "one process, kept warm");
  assert.deepEqual(claude.started[0].args, frontArguments());
  for (const flag of ["--tools", "--strict-mcp-config", "--setting-sources", "--no-session-persistence"]) assert.ok(frontArguments().includes(flag), flag);
  assert.match(FRONT_BRIEF, /Never state or guess one/);
  front.close();
});

test("what the liaison said is told to the front with the next message, once", async () => {
  const claude = fakeClaude([`${PASS} On it.`, `${PASS} Sure.`]);
  const front = new Front({ processes: claude.processes, claude: "/bin/claude", folder, log: () => {}, wait: never });
  front.told("Two runs are going and nothing is queued.");
  await front.answer("tell me more about the first one");
  await front.answer("and the second");
  assert.deepEqual(claude.written, [
    "(After looking it up, you told them: Two runs are going and nothing is queued.)\nThey said: tell me more about the first one",
    "They said: and the second",
  ]);
  front.close();
});

test("a front that is slow, unreadable or missing says nothing and passes the message on, and a failed process is started afresh", async () => {
  const logged: string[] = [];
  const claude = fakeClaude([null, "no prefix here", `${PASS} Okay.`]);
  let waits = 0;
  const front = new Front({ processes: claude.processes, claude: "/bin/claude", folder, log: (line) => logged.push(line), wait: async (ms) => { waits += 1; assert.equal(ms, FRONT_ANSWER_MS); if (waits !== 1) await never(); } });
  assert.deepEqual(await front.answer("one"), { say: "", pass: true });
  assert.deepEqual(await front.answer("two"), { say: "", pass: true });
  assert.deepEqual(await front.answer("three"), { say: "Okay.", pass: true });
  assert.equal(claude.started.length, 3, "started again after each failure");
  assert.equal(logged.length, 2);
  const none = new Front({ processes: claude.processes, claude: null, folder, log: () => {}, wait: never });
  assert.deepEqual(await none.answer("hello"), { say: "", pass: true });
});

test("an answer is read by its mark, in any case, and one with nothing after the mark is no answer", () => {
  assert.deepEqual(answerOf("pass: Checking now."), { say: "Checking now.", pass: true });
  assert.deepEqual(answerOf(" SELF: Bye! "), { say: "Bye!", pass: false });
  assert.equal(answerOf("PASS:"), null);
  assert.equal(answerOf("Checking now."), null);
});
