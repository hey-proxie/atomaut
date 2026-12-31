import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { exitCodeOf } from "../lib/processes/command-end.ts";
import { asProgram, inProcess } from "../lib/stand-ins/in-process-command.test.support.ts";
import { temporaryDirectoryForFile } from "../lib/temporary-fixture.ts";
import { EXIT, main } from "./token-audit.ts";

const SCRATCH = temporaryDirectoryForFile("token-audit-");

function auditOf(root: string, ...words: string[]) {
  const entry = new URL("../commands/accounts/token-audit-cli.ts", import.meta.url);
  const roots = [`--claude-root=${root}`, `--codex-root=${join(SCRATCH, "none")}`];
  return inProcess(asProgram(entry, [...roots, ...words], () => exitCodeOf(main)));
}

test("an audit that finds no usage cannot ask, and says that this is not an org that spent nothing", async () => {
  const done = await auditOf(join(SCRATCH, "none"));
  assert.equal(done.status, EXIT.CANNOT_ASK);
  assert.match(done.stderr, /^CANNOT ASK: no usage found under .*NOT an org that spent nothing\.\n$/);
});

test("an audit with turns but none on or after the day asked for cannot ask", async () => {
  const root = join(SCRATCH, "claude");
  mkdirSync(root, { recursive: true });
  const turn = { type: "assistant", timestamp: "2026-01-02T03:04:05Z", message: { id: "m", model: "x", usage: { input_tokens: 1, output_tokens: 1 } } };
  writeFileSync(join(root, "one.jsonl"), `${JSON.stringify(turn)}\n`);
  const done = await auditOf(root, "--since=2026-02-01");
  assert.deepEqual(done, { status: EXIT.CANNOT_ASK, stdout: "", stderr: "CANNOT ASK: 1 turn(s) found but none on or after 2026-02-01.\n" });
});
