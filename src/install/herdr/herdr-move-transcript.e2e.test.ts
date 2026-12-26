// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the move runs on a stand-in Mac in a child process whose PATH holds spies for launchctl, systemctl, herdr and tailscale; no network, no real service
/** HEY-20: `herdr-move:transcript` writes what the macOS `start herdr --move` prints, from any host, without changing it (A11-225's After-merge check). */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, readdirSync, symlinkSync, writeFileSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { fileURLToPath } from "node:url";
import { tree, writeSpy } from "../../lib/stand-ins/spy-fixture.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { toolVerdict } from "../../ticket-mode/hook.ts";
import { main, writeHerdrMoveTranscripts } from "./herdr-move-transcript.ts";
import type { MainRun } from "./herdr-move-transcript.types.ts";
import { compareCodeUnits } from "../../lib/code-unit-order.ts";
import { RUN_ROOT_ENV } from "../../test-host/private-temporary.ts";

const BIN = fileURLToPath(new URL("../../bin.ts", import.meta.url));
const SUCCESS = "herdr-move-macos.txt";
const NEVER_ANSWERS = "herdr-move-macos-server-never-answers.txt";
const NEVER_SETTLES = "herdr-move-macos-start-never-settles.txt";
const SPIED = ["launchctl", "systemctl", "herdr", "tailscale"] as const;
const CHILD_LIMIT_MS = 15_000;
const USAGE = "usage: atomaut herdr-move:transcript <dir>";

/**
 * Asserts that the scratch machine's spies record a call, so an empty log after a run means no call was made.
 * @param machine the scratch machine
 */
function assertSpiesRecord(machine: ReturnType<typeof scratchMachine>): void {
  const probe = spawnSync("launchctl", ["bootstrap", "gui/501", "probe"], { env: machine.env, encoding: "utf8" });
  assert.equal(probe.status, 1);
  assert.deepEqual(machine.spyCalls(), ["launchctl bootstrap gui/501 probe"]);
  writeFileSync(machine.spyLog, "");
}

/** A scratch machine for the command's own process: a host HOME with a file in it, a TMPDIR, and a PATH whose first folder holds a spy for each machine-wide program. */
function scratchMachine() {
  const root = temporaryDirectory("herdr-move-transcript-");
  const [home, temporary, spies] = ["home", "tmp", "spies"].map((name) => join(root, name));
  const spyLog = join(root, "spy-calls.log");
  for (const directory of [home, temporary, spies]) mkdirSync(directory);
  writeFileSync(join(home, "host-file.txt"), "the host's own file\n");
  writeFileSync(spyLog, "");
  for (const name of SPIED) writeSpy(join(spies, name), name, spyLog);
  const environment = { HOME: home, TMPDIR: temporary, PATH: `${spies}:/usr/bin:/bin`, LANG: "C", [RUN_ROOT_ENV]: process.env[RUN_ROOT_ENV] };
  const run = (...arguments_: string[]) => spawnSync(process.execPath, [BIN, "herdr-move:transcript", ...arguments_], { env: environment, encoding: "utf8", timeout: CHILD_LIMIT_MS, stdio: ["ignore", "pipe", "pipe"] });
  const spyCalls = () => readFileSync(spyLog, "utf8").split("\n").filter((line) => line !== "");
  return { root, home, tmp: temporary, spyLog, env: environment, run, spyCalls, out: join(root, "out") };
}

const linesOf = (path: string): string[] => readFileSync(path, "utf8").trimEnd().split("\n");

/** What `main` says and returns for `argv`. */
async function mainFor(argv: string[]): Promise<MainRun> {
  const said: string[] = [];
  const code = await main(argv, { log: (line: string) => { said.push(line); }, error: (line: string) => { said.push(line); } });
  return { code, said };
}

test("HEY-20 scenario 1: the command, run as the tool runs it, writes the three transcripts into the named directory and prints their absolute paths, success first", () => {
  const machine = scratchMachine();
  const ran = machine.run(machine.out);
  assert.equal(ran.status, 0, ran.stderr);
  const printed = ran.stdout.trimEnd().split("\n");
  assert.deepEqual(printed, [join(machine.out, SUCCESS), join(machine.out, NEVER_ANSWERS), join(machine.out, NEVER_SETTLES)]);
  assert.ok(printed.every(isAbsolute));
  assert.deepEqual(Object.keys(tree(machine.out)).toSorted(compareCodeUnits), [NEVER_ANSWERS, NEVER_SETTLES, SUCCESS]);
});

test("HEY-20 scenario 2: the success transcript reports steps 1 to 4 in order and ends on the result line", async () => {
  const machine = scratchMachine();
  await writeHerdrMoveTranscripts(machine.out);
  const lines = linesOf(join(machine.out, SUCCESS));
  assert.equal(lines.length, 5);
  assert.ok(lines[0].startsWith("step 1 of 4: registered the herdr unit (launchd io.github.atomaut.herdr"), lines[0]);
  assert.ok(lines[1].startsWith("step 2 of 4: stopped the herdr server that ran outside the unit"), lines[1]);
  assert.ok(lines[2].startsWith("step 3 of 4: started the herdr unit (launchd io.github.atomaut.herdr)"), lines[2]);
  assert.ok(lines[3].startsWith("step 4 of 4: the herdr server for session work answers in the unit"), lines[3]);
  assert.equal(lines[4], "moved herdr into its service: the server for session work runs in io.github.atomaut.herdr, and herdr restores its workspaces in it");
});

test("HEY-20 scenario 3: a server that never answers in the unit leaves steps 1 to 3, then step 4's refusal naming the unit's log and `atomaut start herdr`", async () => {
  const machine = scratchMachine();
  await writeHerdrMoveTranscripts(machine.out);
  const lines = linesOf(join(machine.out, NEVER_ANSWERS));
  assert.deepEqual(lines.slice(0, 3).map((line) => line.slice(0, 11)), ["step 1 of 4", "step 2 of 4", "step 3 of 4"]);
  assert.equal(lines.length, 4);
  const log = /logging to (\S+)$/.exec(lines[2])?.[1];
  assert.ok(log?.endsWith("herdr.log"), lines[2]);
  assert.ok(lines[3].startsWith("atomaut: step 4 of 4 (waiting for the server in the unit) failed"), lines[3]);
  assert.ok(lines[3].includes(`Read ${log}`), lines[3]);
  assert.ok(lines[3].endsWith("run `atomaut start herdr`"), lines[3]);
});

test("HEY-20 scenario 4: a start that never settles ends on a message naming the wait and its limit, and the command exits 0 within the child's limit", () => {
  const machine = scratchMachine();
  const began = Date.now();
  const ran = machine.run(machine.out);
  assert.equal(ran.status, 0, ran.stderr);
  assert.ok(Date.now() - began < CHILD_LIMIT_MS);
  const lines = linesOf(join(machine.out, NEVER_SETTLES));
  assert.deepEqual(lines.slice(0, 2).map((line) => line.slice(0, 11)), ["step 1 of 4", "step 2 of 4"]);
  assert.equal(lines.length, 3);
  assert.ok(lines[2].startsWith("atomaut: step 3 of 4 (starting the unit) failed: `starting the herdr unit` did not finish within 1s. Run `atomaut status herdr` and read "), lines[2]);
});

test("HEY-20 scenario 5: the command changes nothing on the host: no spy is called, the host's home is as it was, and the scratch HOME is gone from the temp directory", () => {
  const machine = scratchMachine();
  assertSpiesRecord(machine);
  const homeBefore = tree(machine.home);
  const ran = machine.run(machine.out);
  assert.equal(ran.status, 0, ran.stderr);
  assert.deepEqual(machine.spyCalls(), []);
  assert.deepEqual(tree(machine.home), homeBefore);
  assert.deepEqual(readdirSync(machine.tmp), []);
  assert.deepEqual(readdirSync(machine.root).toSorted(compareCodeUnits), ["home", "out", "spies", "spy-calls.log", "tmp"]);
});

test("HEY-20: a move that does not end within the bound is written, ends on a line that says so, and the other two are written whole", async () => {
  const machine = scratchMachine();
  const written = await writeHerdrMoveTranscripts(machine.out, 500);
  assert.deepEqual(written.unfinished, [NEVER_SETTLES]);
  assert.equal(written.paths.length, 3);
  assert.equal(linesOf(join(machine.out, NEVER_SETTLES)).at(-1), "herdr-move:transcript: the move did not end within 0.5s");
  assert.ok(linesOf(join(machine.out, SUCCESS)).at(-1)?.startsWith("moved herdr into its service"));
});

test("HEY-20: the directory is made when absent, the three files are replaced, and a file beside them is left alone", async () => {
  const machine = scratchMachine();
  const out = join(machine.root, "deeper", "out");
  await writeHerdrMoveTranscripts(out);
  writeFileSync(join(out, "notes.txt"), "mine");
  writeFileSync(join(out, SUCCESS), "stale");
  await writeHerdrMoveTranscripts(out);
  assert.equal(readFileSync(join(out, "notes.txt"), "utf8"), "mine");
  assert.match(readFileSync(join(out, SUCCESS), "utf8"), /^step 1 of 4/);
});

test("HEY-20: a transcript file that is a symlink is replaced, and what it pointed at is not written", async () => {
  const machine = scratchMachine();
  const outside = join(machine.root, "outside.txt");
  writeFileSync(outside, "not mine");
  mkdirSync(machine.out);
  symlinkSync(outside, join(machine.out, SUCCESS));
  await writeHerdrMoveTranscripts(machine.out);
  assert.equal(readFileSync(outside, "utf8"), "not mine");
  assert.match(readFileSync(join(machine.out, SUCCESS), "utf8"), /^step 1 of 4/);
});

test("HEY-20: a file where the directory should be exits 2 and names it, with no stack trace", async () => {
  const machine = scratchMachine();
  const blocker = join(machine.root, "a-file");
  writeFileSync(blocker, "x");
  const { code, said } = await mainFor([blocker]);
  assert.equal(code, 2);
  assert.equal(said.length, 1);
  assert.ok(said[0].startsWith(`herdr-move:transcript: cannot write into ${blocker}: `), said[0]);
});

test("HEY-20: no directory, a second one or an unknown flag exits 2 with the usage line", async () => {
  const machine = scratchMachine();
  const refused = await Promise.all([[], [machine.out, join(machine.root, "other")], ["--fast", machine.out]].map(mainFor));
  assert.deepEqual(refused, Array.from({ length: 3 }, () => ({ code: 2, said: [USAGE] })));
  assert.deepEqual(readdirSync(machine.root).toSorted(compareCodeUnits), ["home", "spies", "spy-calls.log", "tmp"]);
});

test("HEY-20: the hook lets `atomaut herdr-move:transcript <dir>` through for a worker and for a verifier run", () => {
  const verdicts = [{}, { writer: true }].map((options) => toolVerdict("Bash", { command: "atomaut herdr-move:transcript out" }, options).code);
  assert.deepEqual(verdicts, [0, 0]);
});
