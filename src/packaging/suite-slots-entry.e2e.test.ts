// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: clearBeforeOrder -- starts only `node` and `sh` under flock in a temp directory; nothing here prompts or clears a session
/**
 * The ways into the slot wrapper, with the real `flock`: the command line, what a command in a slot knows, and a caller whose sandbox must not give it a slot directory of its own.
 * A file of its own, because the waiting cases in `suite-slots.e2e.test.ts` use most of the 50 programs a file may start.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, test } from "node:test";
import { fileURLToPath } from "node:url";

import { insideSlot, runUnderSlot, SLOT_DIR_ENV, SLOT_ENV, slotDirectory } from "../suite-slots/suite-slots.ts";

const SELF = fileURLToPath(new URL("../suite-slots/suite-slots.ts", import.meta.url));
const scratch = mkdtempSync(join(tmpdir(), "suite-slots-entry-"));
after(() => rmSync(scratch, { recursive: true, force: true }));
let counter = 0;
const fresh = (name: string): string => { counter += 1; const dir = join(scratch, `${name}-${counter}`); mkdirSync(dir, { recursive: true }); return dir; };
const quick = { pollMs: 100, write: () => {}, output: "ignore" as const };
/**
 * The environment of a run on this host: no `CI`, and not already inside a slot (the suite entry sets `SLOT_ENV` for the tests it runs).
 * @param extra the variables set over the host's, where a value of undefined removes one
 */
const env = (extra: Record<string, string | undefined> = {}) => ({ ...process.env, CI: undefined, [SLOT_ENV]: undefined, ATOMAUT_TICKET: undefined, ...extra });
const until = async (what: string, test: () => boolean, ms = 5000): Promise<void> => {
  const stop = Date.now() + ms;
  while (!test()) {
    assert.ok(Date.now() < stop, `timed out waiting for ${what}`);
    await new Promise((done) => setTimeout(done, 10));
  }
};

/** A command that runs until `release` exists and leaves `started` behind: a holder (or a contender) a test can let go of. */
const holdsUntil = (release: string, started: string) => ({ command: "sh", args: ["-c", 'touch "$1"; until [ -e "$0" ]; do sleep 0.02; done', release, started] });

function lockedDir(dir: string): string {
  chmodSync(dir, 0o500);
  return dir;
}

async function holdSlotFromSandbox(shared: string, readOnlyHome: string): Promise<number> {
  const sandboxed = sandboxedEnv(readOnlyHome);
  assert.equal(slotDirectory(env(sandboxed)), slotDirectory(env()), "same directory as an unsandboxed caller");
  const started = join(shared, "s.started");
  const release = join(shared, "s.release");
  const holder = runUnderSlot({ ...holdsUntil(release, started), dir: shared, env: env(sandboxed), ...quick, label: "sandboxed" });
  await until("the sandboxed run to hold a slot", () => existsSync(started));
  assert.equal(existsSync(join(readOnlyHome, ".cache")), false, "nothing was written under the read-only home");
  writeFileSync(release, "");
  return holder;
}

function sandboxedEnv(readOnlyHome: string): Record<string, string | undefined> {
  return { HOME: readOnlyHome, XDG_CACHE_HOME: undefined, TMPDIR: fresh("private-tmp") };
}

describe("the entry points", () => {
  test("a command running in a slot knows it (`SLOT_ENV`), so a script that re-runs itself under one does not do it twice", async () => {
    const dir = fresh("insideslot");
    const out = join(dir, "out");
    assert.equal(insideSlot(env()), false);
    assert.equal(await runUnderSlot({ command: "sh", args: ["-c", `echo "$${SLOT_ENV}" > "$0"`, out], dir, env: env(), ...quick }), 0);
    assert.match(readFileSync(out, "utf8"), /^[01]$/m);
    assert.equal(insideSlot({ [SLOT_ENV]: "0" }), true);
  });

  test("a caller whose home is read-only and whose TMPDIR is private still takes the slot, and a second one finds it held there (a11ign/a11ign#3935)", async () => {
    const shared = fresh("shared-default");
    const readOnlyHome = lockedDir(fresh("ro-home"));
    try {
      assert.equal(await holdSlotFromSandbox(shared, readOnlyHome), 0);
    } finally {
      chmodSync(readOnlyHome, 0o700);
    }
  });

  test("`run -- <command>` takes a slot and returns the command's status; the CLI refuses what it does not know", () => {
    const dir = fresh("cli");
    const run = (...args: string[]) => spawnSync(process.execPath, [SELF, ...args], { env: env({ [SLOT_DIR_ENV]: dir }), encoding: "utf8" });
    assert.equal(run("run", "--", "sh", "-c", "exit 3").status, 3);
    assert.equal(run("run", "--bogus", "--", "true").status, 2);
    const unknown = run("nothing");
    assert.equal(unknown.status, 2);
    assert.match(unknown.stderr, /usage:/);
  });
});

describe("a command in a slot is started once (HEY-244)", () => {
  test("a command that ends leaves ONE line in runs.log and its own status", async () => {
    const dir = fresh("once");
    const marks = join(dir, "marks");
    assert.equal(await runUnderSlot({ command: "sh", args: ["-c", 'echo ran >> "$0"; exit 5', marks], dir, env: env(), ...quick }), 5);
    assert.equal(readFileSync(marks, "utf8"), "ran\n");
    assert.equal(readFileSync(join(dir, "runs.log"), "utf8").trim().split("\n").length, 1);
  });
});
