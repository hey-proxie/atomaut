// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- every `gh` and `herdr` here is a stub on PATH; nothing reaches the real one
/**
 * A full disk seen by the real gate and the real `wake`. What is low and what the order says is decided in `disk-headroom.test.ts`.
 * That the gate puts the disk order first of several is asked of the one full gate run, in `../reviewer/reviewer-auth-detector.test.ts`.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, readFileSync, writeFileSync, chmodSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SETTLE_TEST_CLOCK_ENV } from "../wake/fyi-delivery-and-limits.ts";
import { hostFileWithoutStateDirectory } from "../lib/stand-ins/undeclared-host-fixture.ts";
import { STUB_MODE, fullDiskIn } from "./disk-headroom.test.support.ts";

const GATE_ENTRY = fileURLToPath(new URL("../work-gate.ts", import.meta.url));
const WAKE_ENTRY = fileURLToPath(new URL("../commands/wake-cli.ts", import.meta.url));
const READ_ONLY = 0o444;

/** The real gate over a full disk, where `gh` answers nothing at all. */
function gateWithoutGitHub() {
  const directory = mkdtempSync(join(tmpdir(), "disk-gate-"));
  try {
    for (const stub of ["gh", "herdr"]) {
      writeFileSync(join(directory, stub), "#!/bin/sh\nexit 1\n");
      chmodSync(join(directory, stub), STUB_MODE);
    }
    return spawnSync(process.execPath, ["--require", fullDiskIn(directory), GATE_ENTRY], { encoding: "utf8",
      env: { ...process.env, HOME: directory, ATOMAUT_HOST: hostFileWithoutStateDirectory(), PATH: `${directory}:${process.env.PATH ?? ""}` } });
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

test("#2163: when GitHub cannot be read the gate still says DISK LOW -- a CANNOT_ASK exit must not hide a full disk", () => {
  const ran = gateWithoutGitHub();
  assert.equal(ran.status, 2, `CANNOT_ASK; got ${ran.status}\n${ran.stderr}`);
  assert.deepEqual(ran.stdout.split("\n").filter(Boolean), [], "nothing is delivered on this path, which is exactly why stderr must carry it");
  assert.match(ran.stderr, /DISK LOW: \/ \+ \/tmp {2}FREE INODES/);
});

const ORDER = { session: "ceo", cause: "disk-headroom-low", subject: "disk-headroom", discriminator: "k",
  prompt: "disk is low", causeKey: "ceo/disk-headroom-low/root+tmp:inodes" };
const isRoot = typeof process.getuid === "function" && process.getuid() === 0;
const SKIP_ROOT = isRoot ? "running as root: a 0444 file is still writable, so a throwing write cannot be provoked" : false;

/**
 * They pin what `wake` does today, so the claim in `work-gate.ts` is checked: whoever makes `wake`'s writes non-fatal must update them.
 * @param lock the state file made read-only before the run, or `"none"` for the control
 */
function wakeProcess(lock: "none" | "wake-emitted" | "wake-ledger") {
  const directory = mkdtempSync(join(tmpdir(), "disk-wake-"));
  try {
    return runWakeIn(directory, lock);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

function runWakeIn(directory: string, lock: "none" | "wake-emitted" | "wake-ledger") {
  const herdrLog = join(directory, "herdr-calls");
  writeFileSync(join(directory, "herdr"), `#!/bin/sh\necho "$*" >> ${herdrLog}\ncase "$*" in\n  *'workspace list') printf '%s' `
    + `'{"result":{"workspaces":[{"label":"ceo","workspace_id":"w1","agent_status":"idle"}]}}' ;;\n  *) : ;;\nesac\n`);
  chmodSync(join(directory, "herdr"), STUB_MODE);
  if (lock !== "none") {
    writeFileSync(join(directory, lock), "");
    chmodSync(join(directory, lock), READ_ONLY);
  }
  writeFileSync(herdrLog, "");
  const ran = spawnSync(process.execPath, [WAKE_ENTRY, `--ledger=${join(directory, "wake-ledger")}`], { encoding: "utf8",
    input: `${JSON.stringify(ORDER)}\n`, env: { ...process.env, HOME: directory, ATOMAUT_HOST: hostFileWithoutStateDirectory(), PATH: `${directory}:${process.env.PATH ?? ""}`, [SETTLE_TEST_CLOCK_ENV]: "0" } });
  const prompts = readFileSync(herdrLog, "utf8").split("\n").filter((line) => line.includes("agent prompt ceo") && !line.includes("/clear"));
  return { ran, prompts: prompts.length };
}

test("#2163 done-when 4 (control): with every state file writable, `wake` delivers the order and exits QUIET", () => {
  const { ran, prompts } = wakeProcess("none");
  assert.equal(ran.status, 0, ran.stderr);
  assert.equal(prompts, 1);
  assert.match(ran.stdout, /WOKE ceo <- ceo\/disk-headroom-low\//);
});

test("#2163 done-when 4: a throwing write to `wake-emitted` ends `wake` BEFORE any delivery -- nothing is woken", { skip: SKIP_ROOT }, () => {
  const { ran, prompts } = wakeProcess("wake-emitted");
  assert.equal(ran.status, 1, "an uncaught exception, which the unit's SuccessExitStatus=0 1 2 does not mark failed");
  assert.equal(prompts, 0, "no order reached herdr, the disk order included");
  assert.match(ran.stderr, /EACCES/);
});

test("#2163 done-when 4: a throwing LEDGER append ends `wake` AFTER the first delivery and before the rest", { skip: SKIP_ROOT }, () => {
  const { ran, prompts } = wakeProcess("wake-ledger");
  assert.equal(ran.status, 1);
  assert.equal(prompts, 1, "the order WAS sent -- which is why the disk order is placed first in the tick");
  assert.equal(ran.stdout, "", "but no WOKE line was written and the delivery is unrecorded, so the next tick sends it again");
});
