// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- onboard is run as a child with spies for tailscale, systemctl, launchctl, herdr and security first on PATH, in a scratch HOME and TMPDIR; no network, no account, no service
/** HEY-18: the cases of `onboard:transcript` that need the program really started, and the real spies. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { inProcess } from "../../lib/stand-ins/in-process-command.test.support.ts";
import { compareCodeUnits } from "../../lib/code-unit-order.ts";
import { main } from "./onboard-transcript.ts";
import { hostMachine, transcripts, MACHINE_WIDE } from "./onboard-transcript.test.support.ts";

const BIN = fileURLToPath(new URL("../../bin.ts", import.meta.url));

/** `atomaut onboard:transcript`, started as a person starts it, on `machine` with its own output directory. */
const startCommand = (machine: ReturnType<typeof hostMachine>) =>
  spawnSync(process.execPath, [BIN, "onboard:transcript", machine.out], { env: machine.env, encoding: "utf8", timeout: 120_000, stdio: ["ignore", "pipe", "pipe"] });

test("HEY-18: one command writes a transcript for each platform into the named directory and prints both paths", () => {
  const machine = hostMachine();
  const ran = startCommand(machine);
  assert.equal(ran.status, 0, `${ran.stdout}\n${ran.stderr}`);
  assert.deepEqual(readdirSync(machine.out).toSorted(compareCodeUnits), ["onboard-linux.txt", "onboard-macos.txt"]);
  assert.equal(ran.stdout, `${join(machine.out, "onboard-linux.txt")}\n${join(machine.out, "onboard-macos.txt")}\n`);
  assert.equal(ran.stderr, "");
});

test("HEY-18: a Linux console's TERM does not change the transcripts: the prompts draw the same glyphs on every host", async () => {
  const [usual, console] = [hostMachine({ TERM: "xterm-256color" }), hostMachine({ TERM: "linux" })];
  const usualRun = await inProcess(async () => {
    const result = await main([usual.out]);
    return result.code;
  }, usual.env);
  assert.equal(usualRun.status, 0);
  assert.equal(startCommand(console).status, 0);
  assert.deepEqual(transcripts(console.out), transcripts(usual.out));
  assert.ok(transcripts(console.out).linux.includes("◇  Add repositories not cloned here?"), "the Unicode glyph, not clack's ASCII fallback");
});

test("POSITIVE CONTROL: a spy records the call that a program makes, so an empty log means no call was made", () => {
  const machine = hostMachine();
  for (const name of MACHINE_WIDE) spawnSync("sh", ["-c", `${name} --user stop agent-org`], { env: machine.env });
  assert.deepEqual(machine.spied(), MACHINE_WIDE.map((name) => `${name} --user stop agent-org`));
});
