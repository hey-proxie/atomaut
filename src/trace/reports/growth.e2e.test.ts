// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- the transcript is a fixture and the program reads only its directory; nothing reaches the network
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { asProgram, inProcess } from "../../lib/stand-ins/in-process-command.test.support.ts";
import { main } from "./growth-program.ts";
import { stamp, SHELL } from "./growth.test.support.ts";

test("the command refuses a flag it does not know and names --by-command as one it does", async () => {
  const root = mkdtempSync(join(tmpdir(), "growth-cli-"));
  try {
    writeShellTranscript(join(root, "p"));
    await assertFlagsGuarded(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

function writeShellTranscript(project: string) {
  mkdirSync(project);
  writeFileSync(join(project, "s.jsonl"), SHELL);
}

async function assertFlagsGuarded(root: string) {
  const entry = new URL("./growth.ts", import.meta.url);
  const argumentsOf = (flags: string[]) => [`--from=${stamp(0)}`, `--to=${stamp(100)}`, `--root=${root}`, ...flags];
  const run = (...flags: string[]) => inProcess(asProgram(entry, argumentsOf(flags), () => main()));
  const split = await run("--by-command");
  assert.equal(split.status, 0, split.stderr);
  assert.match(split.stdout, /\| git status \| 2 \|/);
  assert.match(split.stdout, /: EQUAL\./);
  const typo = spawnSync(process.execPath, [entry.pathname, ...argumentsOf(["--by-comand"])], { encoding: "utf8" });
  assert.notEqual(typo.status, 0);
  assert.match(typo.stderr, /--by-comand/);
  assert.match(typo.stderr, /--by-command/);
  const plain = await run();
  assert.doesNotMatch(plain.stdout, /Bash by command/);
}
