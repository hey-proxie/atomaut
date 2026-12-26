// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the only programs run are `cat`, a sleeping `node` and a `tailscale` script this file writes, the only one on its `PATH`; nothing reaches the network
/**
 * A11-279: A TEST NEVER RUNS THE REAL `tailscale`. On 2026-10-25 a test reached the real Tailscale plugin's `release` through `realExec`, and the agents host's live serves (:9443, :9444) went
 * off twice. The stand-in here records every call it is given, so "refused" means nothing was spawned at all, not that the call failed.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { temporaryDirectory } from "../lib/temporary-fixture.ts";
import { realExec, realExecAsync, TAILSCALE_OPT_IN_ENV } from "./real-seams.ts";

test("A11-432: realExecAsync writes `input` to the program's stdin and closes it, as realExec does", async () => {
  const answer = await realExecAsync("cat", [], { input: "a prompt on stdin", timeoutMs: 5_000 });
  assert.deepEqual([answer.status, answer.stdout], [0, "a prompt on stdin"]);
});

test("HEY-69: aborting realExecAsync's `signal` stops the program, so a long wait does not outlive its caller", async () => {
  const ending = new AbortController();
  const answering = realExecAsync(process.execPath, ["-e", "setTimeout(() => {}, 60_000)"], { timeoutMs: 8_000, signal: ending.signal });
  ending.abort();
  const answer = await answering;
  assert.equal(answer.status, null);
  assert.match(String(answer.spawnError), /abort/i);
});

test("A11-279: opted in, realExec runs the `tailscale` on the PATH it is given, which is what the switch to local does", () => {
  const bin = temporaryDirectory("real-seams-tailscale-");
  writeFileSync(join(bin, "tailscale"), "#!/bin/sh\necho stand-in \"$*\"\n");
  chmodSync(join(bin, "tailscale"), 0o755);
  const answer = realExec("tailscale", ["serve", "status"], { env: { PATH: bin, [TAILSCALE_OPT_IN_ENV]: "1" } });
  assert.deepEqual([answer.status, answer.stdout], [0, "stand-in serve status\n"]);
});
