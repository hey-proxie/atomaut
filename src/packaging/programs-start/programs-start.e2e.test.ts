/** The control of the `programs-start-*` files beside this one, which start every program of the command table: what they report when a program has lost its start. */
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { startEach, startProgram } from "./programs-start.test.support.ts";

const MODULE = fileURLToPath(new URL("../../ticket-mode/watchdog.ts", import.meta.url));

test("a program whose start is taken out is reported, also when a comment still holds it", () => {
  const directory = mkdtempSync(join(tmpdir(), "programs-start-control-"));
  try {
    const outcomes = startEach([...writePrograms(directory), MODULE]).map(({ outcome }) => outcome);
    assert.deepEqual(outcomes, ["started", "did nothing", "did nothing"]);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("a program that is started can open no port and make no connection, on any version of node", () => {
  const directory = mkdtempSync(join(tmpdir(), "programs-start-network-"));
  try {
    const attempts = { "port.ts": 'createServer().listen(0, () => console.log("NETWORK OPEN"));', "connection.ts": 'connect(9, "127.0.0.1").on("error", () => console.log("NETWORK OPEN"));' };
    for (const [name, attempt] of Object.entries(attempts)) assert.match(saidBy(join(directory, name), attempt), /may not use the network/);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

/**
 * What a program writes that makes the attempt.
 * @param file where the program is written
 * @param attempt its one statement
 */
function saidBy(file: string, attempt: string): string {
  writeFileSync(file, `import { connect, createServer } from "node:net";\n${attempt}\n`);
  return startProgram(file, process.env).said;
}

/**
 * Writes the same program twice: with its start, and with the start only in a comment.
 * @param directory where they are written
 */
function writePrograms(directory: string): string[] {
  const declaration = `#!/usr/bin/env node\nimport { main } from ${JSON.stringify(MODULE)};\n`;
  const start = "if (import.meta.url === import.meta.url) await main(process.argv.slice(2));\n";
  const programs = { "started.ts": declaration + start, "silent.ts": `${declaration}// ${start}` };
  for (const [name, source] of Object.entries(programs)) writeFileSync(join(directory, name), source);
  return Object.keys(programs).map((name) => join(directory, name));
}
