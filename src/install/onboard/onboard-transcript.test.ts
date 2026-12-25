// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- onboard is run as a child with spies for tailscale, systemctl, launchctl, herdr and security first on PATH, in a scratch HOME and TMPDIR; no network, no account, no service
/** HEY-18: `atomaut onboard:transcript <dir>` writes onboard's whole flow as a Linux and a macOS transcript, on any host, and changes nothing on it. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { temporaryDirectory } from "../../lib/tmp-fixture.ts";
import { FAKE_KEY, isTranscriptFailure, main, transcriptOf, writeWithin } from "./onboard-transcript.ts";
import type { EnsuredBun, FlowInTemporary, LeftInTemporary, RefusedRun, TemporaryFlow } from "./onboard-transcript.types.ts";

const BIN = fileURLToPath(new URL("../../bin.ts", import.meta.url));
const MACHINE_WIDE = ["tailscale", "systemctl", "launchctl", "herdr", "security"] as const;
const KEYCHAIN_LINE = "atomaut keeps your Linear key in the macOS Keychain.";
const PRIVATE_FILE_LINE = "atomaut keeps your Linear key in a private file, ~/.atomaut/linear.key, readable only by you.";
const SIGNED_IN = "  ✓ Linear key works: signed in as Casey Chairman";
const SET_UP = "atomaut is set up on this machine.";
const NEXT = ["", "Next:", "  open the board        http://127.0.0.1:4748/",
  "  atomaut ticket:pair   pair a browser with the board (add --terminal for the worker terminal)", "  atomaut doctor        check everything works"];
const INTERNAL_WORDS = /gh repo clone|installed linear as|Cloning|gh-stack/;

/**
 * The order of two file names by their characters, as a plain `sort()` puts them.
 * @param a the first name
 * @param b the second name
 */
const byCharacterOrder = (a: string, b: string): number => (a < b ? -1 : Number(a > b));

/**
 * Drops the two key lines from a transcript, so the two can be compared.
 * @param lines the transcript's lines
 */
const withoutKeyLines = (lines: string[]): string[] => lines.filter((line) => line !== KEYCHAIN_LINE && line !== PRIVATE_FILE_LINE);

/**
 * Every file under `directory` with its text, by relative path: what a run that changes nothing leaves as it was.
 * @param directory the directory to read
 */
function snapshot(directory: string): Record<string, string> {
  const files: Record<string, string> = {};
  const names = readdirSync(directory, { recursive: true }) as string[];
  for (const name of names) if (statSync(join(directory, name)).isFile()) files[name] = readFileSync(join(directory, name), "utf8");
  return files;
}

/** A machine to run the command on: a host home, a temp directory, and spies for the machine-wide programs ahead of the real ones on PATH, each logging its arguments and exiting 1. `extraEnvironment` is added to the environment the command runs in. */
function hostMachine(extraEnvironment: Record<string, string> = {}) {
  const work = temporaryDirectory("onboard-transcript-test-");
  const [bin, home, temporary] = ["bin", "home", "tmp"].map((name) => join(work, name));
  const log = join(work, "spy.log");
  for (const directory of [bin, home, temporary]) mkdirSync(directory);
  writeFileSync(log, "");
  for (const name of MACHINE_WIDE) writeSpy(join(bin, name), name, log);
  const environment = { HOME: home, TMPDIR: temporary, PATH: `${bin}:${process.env.PATH ?? ""}`, LANG: "C", ...extraEnvironment };
  const run = (...commandArguments: string[]) => spawnSync(process.execPath, [BIN, "onboard:transcript", ...commandArguments], { env: environment, encoding: "utf8", timeout: 120_000, stdio: ["ignore", "pipe", "pipe"] });
  return { work, home, temp: temporary, env: environment, out: join(work, "out"), run, spied: () => readFileSync(log, "utf8").split("\n").filter((line) => line !== "") };
}

/** Writes the spy program `name` at `path`: it appends its name and arguments to `log` and exits 1, as a program that is not running does. */
function writeSpy(path: string, name: string, log: string): void {
  writeFileSync(path, `#!/bin/sh\necho "${name} $*" >> "${log}"\nexit 1\n`);
  chmodSync(path, 0o755);
}

/** The two transcripts the command wrote into `out`, as lines. */
function transcripts(out: string) {
  const lines = (name: string) => readFileSync(join(out, name), "utf8").split("\n");
  return { linux: lines("onboard-linux.txt"), macos: lines("onboard-macos.txt") };
}

test("HEY-18: one command writes a transcript for each platform into the named directory and prints both paths", () => {
  const machine = hostMachine();
  const ran = machine.run(machine.out);
  assert.equal(ran.status, 0, `${ran.stdout}\n${ran.stderr}`);
  assert.deepEqual(readdirSync(machine.out).toSorted(byCharacterOrder), ["onboard-linux.txt", "onboard-macos.txt"]);
  assert.equal(ran.stdout, `${join(machine.out, "onboard-linux.txt")}\n${join(machine.out, "onboard-macos.txt")}\n`);
  assert.equal(ran.stderr, "");
});

test("HEY-18: the macOS transcript says the key is kept in the Keychain on the line after Connect to Linear, and the Linux one says a private file", () => {
  const machine = hostMachine();
  assert.equal(machine.run(machine.out).status, 0);
  const { linux, macos } = transcripts(machine.out);
  assert.equal(macos[macos.indexOf("Connect to Linear") + 1], KEYCHAIN_LINE);
  assert.equal(linux[linux.indexOf("Connect to Linear") + 1], PRIVATE_FILE_LINE);
  assert.ok(!macos.includes(PRIVATE_FILE_LINE) && !linux.includes(KEYCHAIN_LINE), "each says its own place only");
});

test("HEY-18: both transcripts end the way A11-222 asks: the key works after Connect to Linear, then the machine is set up after the last ✓ line, then the next commands", () => {
  const machine = hostMachine();
  assert.equal(machine.run(machine.out).status, 0);
  const entries = Object.entries(transcripts(machine.out));
  for (const [name, lines] of entries) assertEndsAsAsked(name, lines);
});

/** Asserts that `lines`, the transcript called `name`, reads as A11-222 asks from first line to last. */
function assertEndsAsAsked(name: string, lines: string[]): void {
  const connect = lines.indexOf("Connect to Linear");
  assert.ok(connect !== -1 && lines.indexOf(SIGNED_IN) > connect, `${name}: the key check follows Connect to Linear`);
  assert.ok(lines.indexOf(SET_UP) > lines.findLastIndex((line) => line.startsWith("  ✓ ")), `${name}: set up follows the last ✓ line`);
  assert.deepEqual(lines.slice(lines.indexOf(SET_UP) + 1), [...NEXT, ""], `${name}: the next commands follow it, and the file ends there`);
  assert.ok(lines.every((line) => !line.startsWith("  ✗ ")), `${name}: no step failed`);
}

test("HEY-18: the two transcripts differ only in the sentence that says where the key is kept", () => {
  const machine = hostMachine();
  assert.equal(machine.run(machine.out).status, 0);
  const { linux, macos } = transcripts(machine.out);
  assert.deepEqual(withoutKeyLines(macos), withoutKeyLines(linux));
  assert.ok(linux.length > 20, "a whole flow, not a stub");
});

test("HEY-18: neither transcript shows the internal commands and plugin names, or the Linear key", () => {
  const machine = hostMachine();
  assert.equal(machine.run(machine.out).status, 0);
  const entries = Object.entries(transcripts(machine.out));
  for (const [name, lines] of entries) assertShowsNoInternals(name, lines);
});

/** Asserts that `lines`, the transcript called `name`, holds none of the internal words and not the key. */
function assertShowsNoInternals(name: string, lines: string[]): void {
  assert.ok(lines.every((line) => !INTERNAL_WORDS.test(line)), `${name}: no internal word`);
  assert.ok(!lines.join("\n").includes(FAKE_KEY), `${name}: never the key`);
}

test("POSITIVE CONTROL: a spy records the call that a program makes, so an empty log means no call was made", () => {
  const machine = hostMachine();
  for (const name of MACHINE_WIDE) spawnSync("sh", ["-c", `${name} --user stop agent-org`], { env: machine.env });
  assert.deepEqual(machine.spied(), MACHINE_WIDE.map((name) => `${name} --user stop agent-org`));
});

test("HEY-18: the command changes nothing on the host: no spy is called, the host home is as it was, and only the named directory and the temp directory were written, the latter left empty", () => {
  const machine = hostMachine();
  const [homeBefore, workBefore] = [snapshot(machine.home), readdirSync(machine.work).toSorted(byCharacterOrder)];
  const ran = machine.run(machine.out);
  assert.equal(ran.status, 0, `${ran.stdout}\n${ran.stderr}`);
  assert.deepEqual(machine.spied(), [], "no tailscale, systemctl, launchctl, herdr or security call");
  assert.deepEqual(snapshot(machine.home), homeBefore, "the host home's files and contents");
  assert.deepEqual(readdirSync(machine.work).toSorted(byCharacterOrder), [...workBefore, "out"].toSorted(byCharacterOrder), "nothing beside the named directory");
  assert.deepEqual(readdirSync(machine.temp), [], "the run's scratch home is removed");
});

test("HEY-18: a Linux console's TERM does not change the transcripts: the prompts draw the same glyphs on every host", () => {
  const [usual, console] = [hostMachine({ TERM: "xterm-256color" }), hostMachine({ TERM: "linux" })];
  assert.equal(usual.run(usual.out).status, 0);
  assert.equal(console.run(console.out).status, 0);
  assert.deepEqual(transcripts(console.out), transcripts(usual.out));
  assert.ok(transcripts(console.out).linux.includes("◇  Add repositories not cloned here?"), "the Unicode glyph, not clack's ASCII fallback");
});

test("HEY-18: the named directory is made when absent, and a run replaces the two files and leaves the rest of it alone", () => {
  const machine = hostMachine();
  const out = join(machine.out, "deeper");
  assert.equal(machine.run(out).status, 0);
  writeFileSync(join(out, "notes.txt"), "mine");
  writeFileSync(join(out, "onboard-linux.txt"), "stale");
  assert.equal(machine.run(out).status, 0);
  assert.equal(readFileSync(join(out, "notes.txt"), "utf8"), "mine");
  assert.match(readFileSync(join(out, "onboard-linux.txt"), "utf8"), /^Found 2 repositories in ~\/repos/);
});

test("HEY-18: no directory, a second one and a flag each exit 2 and write nothing", () => {
  const machine = hostMachine();
  for (const commandArguments of [[], [machine.out, join(machine.work, "second")], ["--out", machine.out], [""]]) assertRefused(machine.run(...commandArguments), commandArguments);
  assert.deepEqual(readdirSync(machine.work).toSorted(byCharacterOrder), ["bin", "home", "spy.log", "tmp"], "no directory was made");
  assert.deepEqual(readdirSync(machine.temp), []);
});

/** Asserts that `ran`, the command run on `commandArguments`, exited 2 with its usage on stderr and nothing on stdout. */
function assertRefused(ran: RefusedRun, commandArguments: string[]): void {
  assert.equal(ran.status, 2, JSON.stringify(commandArguments));
  assert.equal(ran.stdout, "");
  assert.match(ran.stderr, /atomaut onboard:transcript/);
}

test("HEY-18: a directory that cannot be made exits 1 with the reason, prints no path and leaves no scratch home", () => {
  const machine = hostMachine();
  writeFileSync(machine.out, "a file, where the directory should go");
  const ran = machine.run(join(machine.out, "inside"));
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

/**
 * Runs `flow` with TMPDIR set to `temporary`, and says what it threw, or undefined.
 * @param temporary the directory TMPDIR is set to while `flow` runs
 * @param flow the flow to run
 */
async function withTmpdir(temporary: string, flow: TemporaryFlow): Promise<unknown> {
  const saved = process.env.TMPDIR;
  try {
    process.env.TMPDIR = temporary;
    return await outcomeOf(flow);
  } finally {
    if (saved === undefined) delete process.env.TMPDIR;
    else process.env.TMPDIR = saved;
  }
}

/** What `flow` threw, or undefined when it ended without throwing. */
async function outcomeOf(flow: TemporaryFlow): Promise<unknown> {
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
  const stalled = Promise.withResolvers<EnsuredBun>();
  const temps: string[] = [];
  const { failure, left } = await leftInTemporary((temporary) => { temps.push(temporary); return transcriptOf({ platform: "linux", arch: "x64" }, { ensureBun: () => stalled.promise }); });
  assert.ok(isTranscriptFailure(failure));
  assert.match(failure.message, /never reached: the end of the flow/);
  assert.match(failure.screen, /Linear key works/, "the screen so far is kept");
  assert.deepEqual(left, []);
  stalled.resolve({ path: "/h/.bun/bin/bun", installed: false });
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
