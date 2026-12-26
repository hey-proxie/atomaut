// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- no `gh` call is made; the receiver listens on loopback with port 0 and a temp store.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer as createNetServer } from "node:net";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { LOOPBACK } from "./otel-receiver-program.ts";
import { REQUEST, temporaryDirectory, lines } from "./otel-receiver.test.support.ts";
import type { ProbeAddress } from "./otel-receiver.e2e.types.ts";

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), "otel-receiver.ts");

test("THE PROGRAM, STARTED AS THE UNIT STARTS IT, receives a post and appends it (the entry point, not only the library)", async () => {
  const storePath = join(temporaryDirectory("otel-"), "events.ndjson");
  const port = await new Promise<number>((resolve) => {
    const probe = createNetServer().listen(0, LOOPBACK, () => { const { port: free } = probe.address() as ProbeAddress; probe.close(() => resolve(free)); });
  });
  const child = spawn(process.execPath, [SCRIPT, `--port=${port}`, `--store=${storePath}`], { stdio: ["ignore", "pipe", "pipe"] });
  try {
    await untilListening(child);
    await assertPostIsAppended(port, storePath);
  } finally {
    child.removeAllListeners("exit");
    child.kill("SIGTERM");
  }
});

function untilListening(child: ReturnType<typeof spawn>) {
  return new Promise((resolve, reject) => {
    child.once("error", reject);
    child.once("exit", (code) => reject(new Error(`exited ${code} before listening`)));
    child.stdout!.on("data", (chunk) => { if (String(chunk).includes("listening")) resolve(undefined); });
  });
}

async function assertPostIsAppended(port: unknown, storePath: string) {
  const response = await fetch(`http://${LOOPBACK}:${port}/v1/logs`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(REQUEST) });
  assert.equal(response.status, 200);
  assert.deepEqual(lines(storePath).map((event) => event.role), ["worker-probe"]);
}
