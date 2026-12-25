// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads the no-token declaration only from a line comment
// no-token: gh -- no instance starts; the only processes are a node child of this test and a read of a port nothing listens on
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:net";
import { onOtherPortsWhenTaken, awaitAnswerOrExit, describeReadError, exitOf, OutputTail, startFailure, timedRead } from "../../scripts/loop-load.ts";

const FACTS = { waitedMs: 60_000, lastRead: "ECONNREFUSED", exit: null, port: 41001, uiPort: 41002, output: "" } as const;

/** A port nothing listens on: bound, read, and let go. */
async function deadPort(): Promise<number> {
  const server = createServer().listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  server.close();
  await once(server, "close");
  assert.ok(typeof address === "object" && address !== null);
  return address.port;
}

test("an instance killed by a signal ends the wait at once, and the error names the signal and carries its stderr", async () => {
  const child = spawn(process.execPath, ["-e", String.raw`process.stderr.write('port 41001 is taken\n'); setTimeout(() => {}, 60000)`], { stdio: ["ignore", "pipe", "pipe"] });
  const output = new OutputTail();
  child.stderr.on("data", (chunk: Buffer) => { output.append("stderr", chunk.toString()); });
  await once(child.stderr, "data");
  const stopped: string[] = [];
  const started = Date.now();
  const waiting = awaitAnswerOrExit({ port: await deadPort(), uiPort: 1, instance: child, output, stop: async () => { stopped.push("stop"); } });
  child.kill("SIGKILL");
  await assert.rejects(waiting, (error: Error) => error.message.includes("was killed by SIGKILL") && error.message.includes("port 41001 is taken"));
  assert.ok(Date.now() - started < 5_000, "the wait ended long before its 60 s");
  assert.deepEqual(stopped, ["stop"]);
});

test("exitOf says how a child ended, by code or by signal, and null while it runs", () => {
  assert.equal(exitOf({ exitCode: null, signalCode: null }), null);
  assert.equal(exitOf({ exitCode: 2, signalCode: null }), "exited 2");
  assert.equal(exitOf({ exitCode: null, signalCode: "SIGKILL" }), "was killed by SIGKILL");
});

test("a start failure with an ECONNREFUSED last read names the read, both ports and that the instance runs", () => {
  const message = startFailure(FACTS);
  assert.match(message, /did not answer \/api\/queue within 60 s/);
  assert.match(message, /its last read: ECONNREFUSED/);
  assert.match(message, /ports 41001\/41002/);
  assert.match(message, /still running: yes/);
});

test("a start failure with a 503 last read names the status", () => {
  assert.match(startFailure({ ...FACTS, lastRead: "503" }), /its last read: 503;/);
});

test("a start failure of a running instance carries its stdout and stderr lines", () => {
  const output = new OutputTail();
  output.append("stdout", "listening on 41001\n");
  output.append("stderr", "tick failed\n");
  const message = startFailure({ ...FACTS, output: output.text() });
  assert.match(message, /\[stdout\] listening on 41001\n\[stderr\] tick failed$/);
});

test("a start failure of an instance that ended names how it ended, not a timeout", () => {
  assert.equal(startFailure({ ...FACTS, exit: "exited 2", output: "[stderr] port taken" }), "the instance exited 2: [stderr] port taken");
});

test("the output tail keeps only the last 16 KiB, and labels each line of a chunk", () => {
  const output = new OutputTail();
  output.append("stdout", `${"a".repeat(20_000)}\n`);
  output.append("stderr", "one\ntwo\n");
  const kept = output.text();
  assert.ok(kept.length <= 16 * 1024, `kept ${kept.length}`);
  assert.ok(kept.endsWith("[stderr] one\n[stderr] two"));
  assert.ok(!kept.includes("[stdout]"), "the first line fell off the front");
});

test("a read of a port nothing listens on reports the cause of the refusal", async () => {
  const read = await timedRead(await deadPort(), "/api/queue");
  assert.equal(read.status, 0);
  assert.equal(read.error, "TypeError ECONNREFUSED");
  assert.equal(describeReadError(new Error("x")), "Error");
});

const startsBefore = async (failure: string, failures: number) => {
  let starts = 0;
  const started = onOtherPortsWhenTaken(async () => {
    starts += 1;
    if (starts <= failures) throw new Error(failure);
    return "answering";
  });
  try {
    return [await started, starts];
  } catch (error) {
    return [(error as Error).message, starts];
  }
};

test("an instance whose port was taken before it listened is started again, and no other failure is", async () => {
  const taken = "the instance exited 2: [stderr] listen EADDRINUSE: address already in use 127.0.0.1:43261";
  assert.deepEqual(await startsBefore(taken, 1), ["answering", 2]);
  assert.deepEqual(await startsBefore(taken, 9), [taken, 3], "a port that is always taken is a failure, said as it was");
  assert.deepEqual(await startsBefore("the instance exited 1: no key", 9), ["the instance exited 1: no key", 1]);
});
