// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- onboard is run as a child with spies for tailscale, systemctl, launchctl, herdr and security first on PATH, in a scratch HOME and TMPDIR; no network, no account, no service
/** HEY-18: `atomaut onboard:transcript <dir>` writes onboard's whole flow as a Linux and a macOS transcript, on any host, and changes nothing on it. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { compareCodeUnits } from "../../lib/code-unit-order.ts";
import { asProgram, inProcess } from "../../lib/stand-ins/in-process-command.test.support.ts";
import type { Ran } from "../../lib/stand-ins/in-process-command.test.support.types.ts";
import { cli, FAKE_KEY, isTranscriptFailure, main, transcriptOf, writeWithin } from "./onboard-transcript.ts";
import { hostMachine, snapshot, transcripts, KEYCHAIN_LINE, PRIVATE_FILE_LINE } from "./onboard-transcript.test.support.ts";
import type { EnsuredBun, FlowInTemporary, LeftInTemporary, TemporaryFlow } from "./onboard-transcript.types.ts";

const SIGNED_IN = "  ✓ Linear key works: signed in as Casey Chairman";
const SET_UP = "atomaut is set up on this machine.";
const NEXT = ["", "Next:", "  open the board        http://127.0.0.1:4748/",
  "  atomaut ticket:pair   pair a browser with the board (add --terminal for the worker terminal)", "  atomaut doctor        check everything works"];
const INTERNAL_WORDS = /gh repo clone|installed linear as|Cloning|gh-stack/;

const ENTRY = new URL("../../commands/install/onboard/onboard-transcript-cli.ts", import.meta.url);

/** The command run on `arguments_` in this process, in the environment of `machine`. */
const onMachine = (machine: ReturnType<typeof hostMachine>, ...arguments_: string[]): Promise<Ran> => inProcess(asProgram(ENTRY, arguments_, () => cli()), machine.env);

test("HEY-18: the macOS transcript says the key is kept in the Keychain on the line after Connect to Linear, and the Linux one says a private file", async () => {
  const machine = hostMachine();
  const ran = await onMachine(machine, machine.out);
  assert.equal(ran.status, 0);
  const { linux, macos } = transcripts(machine.out);
  assert.equal(macos[macos.indexOf("Connect to Linear") + 1], KEYCHAIN_LINE);
  assert.equal(linux[linux.indexOf("Connect to Linear") + 1], PRIVATE_FILE_LINE);
  assert.ok(!macos.includes(PRIVATE_FILE_LINE) && !linux.includes(KEYCHAIN_LINE), "each says its own place only");
});

test("HEY-18: both transcripts end the way A11-222 asks: the key works after Connect to Linear, then the machine is set up after the last ✓ line, then the next commands", async () => {
  const machine = hostMachine();
  const ran = await onMachine(machine, machine.out);
  assert.equal(ran.status, 0);
  const transcribed = Object.entries(transcripts(machine.out));
  for (const [name, lines] of transcribed) assertEndsAsAsked(name, lines);
});

/** Asserts that `lines`, the transcript called `name`, reads as A11-222 asks from first line to last. */
function assertEndsAsAsked(name: string, lines: string[]): void {
  const connect = lines.indexOf("Connect to Linear");
  assert.ok(connect !== -1 && lines.indexOf(SIGNED_IN) > connect, `${name}: the key check follows Connect to Linear`);
  assert.ok(lines.indexOf(SET_UP) > lines.findLastIndex((line) => line.startsWith("  ✓ ")), `${name}: set up follows the last ✓ line`);
  assert.deepEqual(lines.slice(lines.indexOf(SET_UP) + 1), [...NEXT, ""], `${name}: the next commands follow it, and the file ends there`);
  assert.ok(lines.every((line) => !line.startsWith("  ✗ ")), `${name}: no step failed`);
}

test("HEY-18: the two transcripts differ only in the sentence that says where the key is kept", async () => {
  const machine = hostMachine();
  const ran = await onMachine(machine, machine.out);
  assert.equal(ran.status, 0);
  const { linux, macos } = transcripts(machine.out);
  assert.deepEqual(withoutKeyLine(macos), withoutKeyLine(linux));
  assert.ok(linux.length > 20, "a whole flow, not a stub");
});

test("HEY-18: neither transcript shows the internal commands and plugin names, or the Linear key", async () => {
  const machine = hostMachine();
  const ran = await onMachine(machine, machine.out);
  assert.equal(ran.status, 0);
  const transcribed = Object.entries(transcripts(machine.out));
  for (const [name, lines] of transcribed) assertShowsNoInternals(name, lines);
});

/** `lines` of a transcript, without the two lines that say where the Linear key is kept. */
const withoutKeyLine = (lines: string[]): string[] => lines.filter((line) => line !== KEYCHAIN_LINE && line !== PRIVATE_FILE_LINE);

/** Asserts that `lines`, the transcript called `name`, holds none of the internal words and not the key. */
function assertShowsNoInternals(name: string, lines: string[]): void {
  assert.ok(lines.every((line) => !INTERNAL_WORDS.test(line)), `${name}: no internal word`);
  assert.ok(!lines.join("\n").includes(FAKE_KEY), `${name}: never the key`);
}

test("HEY-18: the command changes nothing on the host: no spy is called, the host home is as it was, and only the named directory and the temp directory were written, the latter left empty", async () => {
  const machine = hostMachine();
  const [homeBefore, workBefore] = [snapshot(machine.home), readdirSync(machine.work).toSorted(compareCodeUnits)];
  const ran = await onMachine(machine, machine.out);
  assert.equal(ran.status, 0, `${ran.stdout}\n${ran.stderr}`);
  assert.deepEqual(machine.spied(), [], "no tailscale, systemctl, launchctl, herdr or security call");
  assert.deepEqual(snapshot(machine.home), homeBefore, "the host home's files and contents");
  assert.deepEqual(readdirSync(machine.work).toSorted(compareCodeUnits), [...workBefore, "out"].toSorted(compareCodeUnits), "nothing beside the named directory");
  assert.deepEqual(readdirSync(machine.temp), [], "the run's scratch home is removed");
});

test("HEY-18: the named directory is made when absent, and a run replaces the two files and leaves the rest of it alone", async () => {
  const machine = hostMachine();
  const out = join(machine.out, "deeper");
  const first = await onMachine(machine, out);
  assert.equal(first.status, 0);
  writeFileSync(join(out, "notes.txt"), "mine");
  writeFileSync(join(out, "onboard-linux.txt"), "stale");
  const second = await onMachine(machine, out);
  assert.equal(second.status, 0);
  assert.equal(readFileSync(join(out, "notes.txt"), "utf8"), "mine");
  assert.match(readFileSync(join(out, "onboard-linux.txt"), "utf8"), /^Found 2 repositories in ~\/repos/);
});

test("HEY-18: no directory, a second one and a flag each exit 2 and write nothing", async () => {
  const machine = hostMachine();
  for (const arguments_ of [[], [machine.out, join(machine.work, "second")], ["--out", machine.out], [""]]) assertRefused(await onMachine(machine, ...arguments_), arguments_);
  assert.deepEqual(readdirSync(machine.work).toSorted(compareCodeUnits), ["bin", "home", "spy.log", "tmp"], "no directory was made");
  assert.deepEqual(readdirSync(machine.temp), []);
});

/** Asserts that `ran`, the command run on `arguments_`, exited 2 with its usage on stderr and nothing on stdout. */
function assertRefused(ran: Ran, arguments_: string[]): void {
  assert.equal(ran.status, 2, JSON.stringify(arguments_));
  assert.equal(ran.stdout, "");
  assert.match(ran.stderr, /atomaut onboard:transcript/);
}

test("HEY-18: a directory that cannot be made exits 1 with the reason, prints no path and leaves no scratch home", async () => {
  const machine = hostMachine();
  writeFileSync(machine.out, "a file, where the directory should go");
  const ran = await onMachine(machine, join(machine.out, "inside"));
  assert.equal(ran.status, 1);
  assert.equal(ran.stdout, "");
  assert.match(ran.stderr, /^onboard:transcript: /);
  assert.deepEqual(readdirSync(machine.temp), []);
  assert.equal(readFileSync(machine.out, "utf8"), "a file, where the directory should go");
});

/** Runs `flow` with this process's temp directory at a new empty one, and says how `flow` ended and what was left in that directory. */
async function leftInTemporary(flow: FlowInTemporary): Promise<LeftInTemporary> {
  const temporary = temporaryDirectory("onboard-transcript-temp-");
  const failure = await withTmpdir(temporary, () => flow(temporary));
  return { failure, left: readdirSync(temporary) };
}

/** Runs `flow` with TMPDIR set to `temporary`, and says what it threw, or undefined. */
async function withTmpdir(temporary: string, flow: TemporaryFlow): Promise<unknown> {
  const saved = process.env.TMPDIR;
  try {
    process.env.TMPDIR = temporary;
    return await thrownBy(flow);
  } finally {
    if (saved === undefined) delete process.env.TMPDIR;
    else process.env.TMPDIR = saved;
  }
}

/** Runs `flow` and says what it threw, or undefined. */
async function thrownBy(flow: TemporaryFlow): Promise<unknown> {
  try {
    await flow();
    return undefined;
  } catch (error: unknown) {
    return error;
  }
}

test("HEY-18: a flow that throws is a failure with the screen so far, not a hang, and removes its scratch home", async () => {
  let madeInTemporary: string[] = [];
  const codeHost = (temporary: string) => () => { madeInTemporary = readdirSync(temporary); throw new Error("the code host is down"); };
  const { failure, left } = await leftInTemporary((temporary) => transcriptOf({ platform: "darwin", arch: "arm64" }, { codeHost: codeHost(temporary) }));
  assert.ok(isTranscriptFailure(failure));
  assert.match(failure.message, /the code host is down/);
  assert.equal(madeInTemporary.length, 1, "while the flow ran, its scratch home was in the temp directory");
  assert.match(madeInTemporary[0], /^atomaut-onboard-transcript-/);
  assert.deepEqual(left, []);
});

test("HEY-18: a question that is never drawn ends the command after the limit, naming it, and removes the scratch home", async () => {
  const never = new Promise<never>(() => {});
  const { failure, left } = await leftInTemporary(() => transcriptOf({ platform: "linux", arch: "x64" }, { prompts: { pickMany: () => never, confirm: () => never, text: () => never } }));
  assert.ok(isTranscriptFailure(failure));
  assert.match(failure.message, /never reached: Found 2 repositories in ~\/repos/);
  assert.deepEqual(left, []);
});

test("HEY-18: a flow that does not end after its last answer fails the command after the limit instead of hanging it, and when it ends late it makes no scratch home again", async () => {
  const stall = Promise.withResolvers<EnsuredBun>();
  const temps: string[] = [];
  const { failure, left } = await leftInTemporary((temporary) => { temps.push(temporary); return transcriptOf({ platform: "linux", arch: "x64" }, { ensureBun: () => stall.promise }); });
  assert.ok(isTranscriptFailure(failure));
  assert.match(failure.message, /never reached: the end of the flow/);
  assert.match(failure.screen, /Linear key works/, "the screen so far is kept");
  assert.deepEqual(left, []);
  stall.resolve({ path: "/h/.bun/bin/bun", installed: false });
  await new Promise((done) => setTimeout(done, 300));
  assert.deepEqual(readdirSync(temps[0]), [], "the flow that ended late wrote nowhere");
});

test("HEY-18: the flow's writes are private files inside its scratch home, and a path outside it, by `..` or absolute, is refused with nothing written", () => {
  const [home, elsewhere] = [temporaryDirectory("onboard-transcript-home-"), temporaryDirectory("onboard-transcript-elsewhere-")];
  writeWithin(home, join(home, ".atomaut", "host.json"), "{}");
  assert.equal(readFileSync(join(home, ".atomaut", "host.json"), "utf8"), "{}");
  assert.equal(statSync(join(home, ".atomaut", "host.json")).mode & 0o777, 0o600);
  for (const path of [join(home, "..", "escaped.txt"), join(elsewhere, "x.txt")]) assert.throws(() => writeWithin(home, path, "no"), /would write outside its scratch home/);
  assert.deepEqual(readdirSync(elsewhere), []);
  assert.equal(existsSync(join(home, "..", "escaped.txt")), false);
});

test("HEY-18: main refuses a missing directory, a second one and a flag before it runs anything", async () => {
  for (const argv of [[], ["a", "b"], ["--out"], [""]]) assert.deepEqual(await main(argv), { code: 2, out: "usage: atomaut onboard:transcript <dir>", refused: true }, JSON.stringify(argv));
});
