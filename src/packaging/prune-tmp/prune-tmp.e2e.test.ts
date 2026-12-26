// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- the only `gh` is a stub first on PATH that answers one listing; nothing here reaches GitHub
/** What only a real process can show of `prune-tmp`: that `/proc` reports a child holding a file open, and that the command started as a program reads its argv and lists through `gh`. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { classifyEntry, heldEntries, processStrings } from "../../prune-tmp-program.ts";
import { REMOVAL_LOG_ENV } from "../../worktree/worktree-removal.ts";
import { temporaryDirectoryForFile } from "../../lib/temporary-fixture.ts";
import { age, DEAD_SESSION, makeRoot, scratchpad } from "../fixtures/prune-temporary-fixture.ts";
import { NOTHING_LIVE, leftover } from "../prune-temporary/prune-temporary.test.support.ts";
import type { ReadyCheck } from "./prune-tmp.e2e.test.types.ts";

process.env[REMOVAL_LOG_ENV] = join(temporaryDirectoryForFile("removal-log-"), "worktree-removals");

const CLI = fileURLToPath(new URL("../../prune-tmp.ts", import.meta.url));

test("REFUSED: a path a REAL running process holds open, read through the REAL /proc", () => {
  const root = makeRoot();
  const held = scratchpad(root, DEAD_SESSION);
  const other = scratchpad(root, "1284648c-2242-4e93-b448-b33d52294c79");
  const file = join(held, "scratchpad", "notes.txt");
  const child = spawn(process.execPath,
    ["-e", `const fs=require("node:fs");fs.openSync(${JSON.stringify(file)},"r");setTimeout(()=>{},60000)`],
    { stdio: "ignore" });
  try {
    waitFor(() => heldEntries([held], processStrings()) !== "unknown"
      && (heldEntries([held], processStrings()) as Set<string>).has(held));
    assertHeldRefusedBeside(held, other, root);
  } finally {
    child.kill("SIGKILL");
  }
});

function assertHeldRefusedBeside(held: string, other: string, root: string): void {
  const strings = processStrings();
  const verdict = classifyEntry(held, root, { ...NOTHING_LIVE, held: heldEntries([held, other], strings) });
  assert.equal(verdict.verdict, "refuse");
  assert.equal(verdict.reason,
    "a running process holds this open, names it in its argv, or is standing in it");
  assert.equal(classifyEntry(other, root, { ...NOTHING_LIVE, held: heldEntries([held, other], strings) }).verdict,
    "remove");
}

/**
 * A `gh` on PATH that answers a fixed open-pull-request listing, so the CLI test calls no real API.
 * @param root the disposable tmp root the fake binary is written under
 * @param json the listing the fake `gh` prints
 */
function fakeGh(root: string, json: string): string {
  const bin = join(root, "bin");
  mkdirSync(bin, { recursive: true });
  writeFileSync(join(bin, "gh"), `#!/bin/sh\nprintf '%s' '${json}'\n`);
  chmodSync(join(bin, "gh"), 0o755);
  return bin;
}

test("the CLI defaults to the listing, and only --apply removes -- the argv path, run as a process", () => {
  const root = makeRoot();
  const dead = scratchpad(root, DEAD_SESSION);
  const open = leftover(root, "rv-2049-y");
  for (const path of [dead, open]) age(path, 100);
  const environment = { ...process.env, PATH: `${fakeGh(root, '[{"number":2049}]')}:${process.env.PATH}` };

  const removed = spawnSync(process.execPath, [CLI, `--tmp=${root}`, "--apply"], { encoding: "utf8", env: environment });
  assert.equal(removed.status, 0, removed.stderr);
  assert.match(removed.stdout, /removed 1 of 2 classified path\(s\)/);
  assert.equal(existsSync(dead), false);
  assert.ok(existsSync(open), "--apply must still refuse the open pull request's leftover");
});

/**
 * Spins until `isReady` holds or the deadline passes, since the child process needs a moment to open its fd.
 * @param isReady the check that the child's fd is visible in `/proc`
 * @param timeoutMs how long to wait, in milliseconds
 */
function waitFor(isReady: ReadyCheck, timeoutMs = 10_000): void {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (isReady()) return;
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50);
  }
  assert.fail("the child process never appeared in /proc holding its fd");
}
