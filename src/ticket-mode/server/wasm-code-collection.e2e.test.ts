/**
 * HEY-650: the board's process runs without V8's collection of WebAssembly code (nodejs/node#66366). V8 flags cannot be read back, so both tests watch a child process.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { REFUSED_EXIT } from "../../install/service/refused-exit.ts";
import type { StagesAsk } from "../board-figures/flow-figures.types.ts";

const moduleUrl = (path: string) => JSON.stringify(new URL(path, import.meta.url).href);

test("HEY-650: once the setting is made, the board's stage threads collect no WebAssembly code, and without it they do", () => {
  const stateDirectory = mkdtempSync(join(tmpdir(), "wasm-code-collection-"));
  try {
    assert.match(stageThreadsTrace(stateDirectory, ""), /Starting GC/);
    assert.doesNotMatch(stageThreadsTrace(stateDirectory, "stopWasmCodeCollection();"), /Starting GC/);
  } finally {
    rmSync(stateDirectory, { recursive: true, force: true });
  }
});

/** What a stage thread is asked, over an empty `stateDirectory`. Typed here, because the child's program is a string the typecheck does not read. */
const askOver = (stateDirectory: string): StagesAsk => ({ stateDir: stateDirectory, repositories: [], period: { since: 0, until: 1 } });

/**
 * What V8 traces while a process of its own runs `first` and then starts stage threads over `stateDirectory`, under a flag that makes it collect as often as it can.
 * The program is given without `--input-type`: a thread inherits that option, and Node refuses it for a thread started from a file.
 */
function stageThreadsTrace(stateDirectory: string, first: string): string {
  const program = `(async () => {
    const { stopWasmCodeCollection } = await import(${moduleUrl("wasm-code-collection.ts")});
    const { ownAnswerOffThread } = await import(${moduleUrl("../board-figures/stages-off-thread.ts")});
    ${first}
    const ask = ${JSON.stringify(askOver(stateDirectory))};
    for (let round = 0; round < 10; round += 1) await Promise.all(Array.from({ length: 4 }, () => ownAnswerOffThread(ask)));
  })();`;
  return outputOf(["--stress-wasm-code-gc", "--trace-wasm-code-gc", "-e", program], 0);
}

test("HEY-650: the board's program makes the setting before it serves", () => {
  const preload = String.raw`import v8 from "node:v8"; import { syncBuiltinESMExports } from "node:module";
    const set = v8.setFlagsFromString;
    v8.setFlagsFromString = (flags) => { process.stderr.write("set " + flags + "\n"); set(flags); };
    syncBuiltinESMExports();`;
  const program = fileURLToPath(new URL("../../commands/ticket-mode/server-cli.ts", import.meta.url));

  const output = outputOf(["--import", `data:text/javascript,${encodeURIComponent(preload)}`, program, "--no-such-flag"], REFUSED_EXIT);

  assert.match(output, /set --no-wasm-code-gc\n[^]*ticket:serve: .*--no-such-flag/);
});

/** All that a Node process given `arguments_` printed, once it has ended with `status`. The compile cache is off, because a filled one leaves no types to strip. */
function outputOf(arguments_: string[], status: number): string {
  const ran = spawnSync(process.execPath, arguments_, { env: { ...process.env, NODE_DISABLE_COMPILE_CACHE: "1" }, encoding: "utf8", timeout: 120_000, maxBuffer: 64 * 1024 * 1024 });
  const output = ran.stdout + ran.stderr;
  assert.equal(ran.status, status, output.slice(-4000));
  return output;
}
