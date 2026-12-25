// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads the no-token declaration only from a line comment
// no-token: gh -- no instance starts; the only processes are a node child of this test and a read of a port nothing listens on
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:net";
import { awaitAnswerOrExit, OutputTail } from "../../scripts/loop-load.ts";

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
  const child = spawn(process.execPath, ["-e", "process.stderr.write('port 41001 is taken\\n'); setTimeout(() => {}, 60000)"], { stdio: ["ignore", "pipe", "pipe"] });
  const output = new OutputTail();
  child.stderr.on("data", (chunk: Buffer) => { output.append("stderr", chunk.toString()); });
  await once(child.stderr, "data");
  const stopped: string[] = [];
  const started = Date.now();
  const waiting = awaitAnswerOrExit({ port: await deadPort(), uiPort: 1, instance: child, output, stop: async () => { stopped.push("stop"); } });
  child.kill("SIGKILL");
  await assert.rejects(waiting, (err: Error) => err.message.includes("was killed by SIGKILL") && err.message.includes("port 41001 is taken"));
  assert.ok(Date.now() - started < 5_000, "the wait ended long before its 60 s");
  assert.deepEqual(stopped, ["stop"]);
});
