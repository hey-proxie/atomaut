// @ts-check
/** The voice helper's source, build and signing step, checked on a machine that has no Mac, no Swift and no microphone: `build.sh` runs against stand-ins for the programs it calls. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { temporaryDirectory } from "../../../src/lib/temporary-fixture.ts";
import type { BuildWorld } from "../index.types.ts";
import { scratch, helper, read } from "./voice-helper-files.test.support.ts";

import { PATH_OF_PLAIN_TOOLS } from "./voice-helper-files.test.support.ts";

/**
 * Runs `build.sh` with the stand-ins of `world` first on PATH.
 * @param world where the stand-ins are
 * @param world.directory their folder
 * @param environment variables on top of the run's own
 * @param path the whole PATH, by default the stand-ins then the plain tools
 */
function build(world: BuildWorld, environment: Record<string, string> = {}, path = `${world.directory}:${PATH_OF_PLAIN_TOOLS}`) {
  const installTo = join(scratch, "installed");
  return spawnSync("/bin/sh", [join(helper, "build.sh")], { encoding: "utf8", env: { PATH: path, HOME: scratch, TMPDIR: scratch, VOICE_HELPER_INSTALL_DIR: installTo, ...environment } });
}

/** Stand-ins for a Mac with Swift, which `uname` says it is: `swiftc` writes the file it is asked for, `codesign` says what it was given and succeeds, `shasum` is the system's sha256sum. */
const mac = (uname = "Darwin") => standIns({
  uname: `echo ${uname}`,
  swiftc: 'echo "swiftc $*" >> CALLS; while [ "$1" != "-o" ]; do shift; done; echo binary > "$2"',
  codesign: 'echo "codesign $*" >> CALLS',
  shasum: "exec sha256sum",
});

/** A directory of stand-in `programs`: each is a shell script, whose text is `body`. `calls` is where every one of them writes its name and arguments. */
function standIns(programs: Record<string, string>) {
  const directory = temporaryDirectory("voice-helper-stand-ins-");
  const calls = join(directory, "calls.log");
  writeFileSync(calls, "");
  for (const [name, body] of Object.entries(programs)) {
    writeFileSync(join(directory, name), `#!/bin/sh\n${body.replaceAll("CALLS", () => calls)}\n`);
    chmodSync(join(directory, name), 0o755);
  }
  return { directory, calls: () => readFileSync(calls, "utf8").split("\n").filter((line) => line !== "") };
}

test("build.sh is valid POSIX sh", () => {
  const checked = spawnSync("/bin/sh", ["-n", join(helper, "build.sh")], { encoding: "utf8" });
  assert.deepEqual([checked.status, checked.stderr], [0, ""]);
});

test("build.sh refuses a machine that is not a Mac, by name", () => {
  const refused = build(mac("Linux"));
  assert.equal(refused.status, 1);
  assert.match(refused.stderr, /VoiceHelper\.app is a macOS app, and this machine is Linux/);
});

test("build.sh refuses a Mac with no swiftc, and says to install the Xcode command line tools", () => {
  const world = standIns({ uname: "echo Darwin" });
  const refused = build(world, {}, world.directory);
  assert.equal(refused.status, 1);
  assert.match(refused.stderr, /swiftc is not installed: install the Xcode command line tools with 'xcode-select --install'/);
});

test("it builds the one source file, and signs ad hoc with the hardened runtime, the microphone entitlement and the bundle id", () => {
  const world = mac();
  const built = build(world);
  assert.equal(built.status, 0, built.stderr);
  const [compile, sign, verify] = world.calls();
  assert.match(compile, new RegExp(String.raw`^swiftc -O -swift-version 5 -o .*/VoiceHelper\.app/Contents/MacOS/VoiceHelper ${helper}VoiceHelper\.swift$`));
  assert.match(sign, new RegExp(String.raw`^codesign --force --options runtime --entitlements ${helper}VoiceHelper\.entitlements --identifier io\.github\.agent-org\.voice-helper --sign - .*/VoiceHelper\.app$`));
  assert.match(verify, /^codesign --verify --strict /);
  assert.ok(existsSync(join(scratch, "installed", "VoiceHelper.app", "Contents", "Info.plist")));
  assert.ok(existsSync(join(scratch, "installed", "VoiceHelper.app", "Contents", "MacOS", "VoiceHelper")));
});

test("the installed app is in the user's Library, which an atomaut update does not change, unless a folder is named", () => {
  const world = mac();
  const home = join(scratch, "a-home");
  mkdirSync(home);
  const built = build(world, { HOME: home, VOICE_HELPER_INSTALL_DIR: "" });
  assert.equal(built.status, 0, built.stderr);
  assert.ok(existsSync(join(home, "Library", "Application Support", "agent-org", "VoiceHelper.app", "Contents", "MacOS", "VoiceHelper")));
});

test("run again with nothing changed it does nothing, so that the grant stays; a new identity, or a changed source, builds and signs again", () => {
  rmSync(join(scratch, "installed"), { recursive: true, force: true });
  const world = mac();
  assert.equal(build(world).status, 0);
  const afterFirst = world.calls().length;
  const again = build(world);
  assert.match(again.stdout, /VoiceHelper\.app is up to date .* the microphone grant stays/);
  assert.deepEqual(world.calls().slice(afterFirst).map((call) => call.split(" ").slice(0, 2).join(" ")), ["codesign --verify"], "it only verified the signature");
  const named = build(world, { VOICE_HELPER_SIGN_IDENTITY: "Apple Development: Someone (ABCDE12345)" });
  assert.equal(named.status, 0, named.stderr);
  assert.match(world.calls().at(-2) ?? "", /--sign Apple Development: Someone \(ABCDE12345\) /);
  const stamped = readFileSync(join(scratch, "installed", "VoiceHelper.app", "Contents", "Resources", "source.sha256"), "utf8").trim();
  assert.match(stamped, /^[0-9a-f]{64}$/);
});

test("voice processing does not turn down the Mac's other audio: ducking is set to its least, right after voice processing is on", () => {
  const source = read("VoiceHelper.swift");
  assert.match(source, /try input\.setVoiceProcessingEnabled\(true\)\n\s*keepOtherAudioLoud\(input\)\n/);
  assert.match(source, /voiceProcessingOtherAudioDuckingConfiguration = AVAudioVoiceProcessingOtherAudioDuckingConfiguration\(enableAdvancedDucking: false, duckingLevel: \.min\)/);
});

const swiftc = spawnSync("sh", ["-c", "command -v swiftc"], { encoding: "utf8" }).stdout.trim();

test("the capture, run by the helper's own --self-test with a stand-in engine and real notifications: a client or an audio change from the engine that finds it stopped opens it again", { skip: swiftc === "" || process.platform !== "darwin" ? "needs macOS and swiftc; the voice-helper workflow runs it on macOS" : false }, () => {
  const binary = join(scratch, "VoiceHelper-self-test");
  const build = spawnSync(swiftc, ["-swift-version", "5", "-o", binary, join(helper, "VoiceHelper.swift")], { encoding: "utf8" });
  assert.equal(build.status, 0, build.stderr);
  const run = spawnSync(binary, ["--self-test"], { encoding: "utf8", timeout: 30_000 });
  assert.deepEqual([run.status, run.stdout.trim()], [0, "self-test: the capture lifecycle holds"]);
});
