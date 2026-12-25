/* eslint-disable-line clean-code/no-vague-paths -- the file keeps its name: the test-spawn baselines and the acceptance notes name it */ // @ts-check
/** The voice helper's source, build and signing step, checked on a machine that has no Mac, no Swift and no microphone: `build.sh` runs against stand-ins for the programs it calls. */
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseDocument } from "yaml";
import { HELPER_PROTOCOL_VERSION } from "./helper-client.ts";
import type { BuildWorld, StandIns, WorkflowStep } from "./index.types.ts";

const helper = new URL("./helper/", import.meta.url).pathname;
const workflow = new URL("../../.github/workflows/voice-helper.yml", import.meta.url).pathname;
const read = (name: string) => readFileSync(join(helper, name), "utf8");
const scratch = mkdtempSync(join(tmpdir(), "voice-helper-build-"));
after(() => rmSync(scratch, { recursive: true, force: true }));
const counter = { next: 0 };

/** Stand-ins for a Mac with Swift, which `uname` says it is: `swiftc` writes the file it is asked for, `codesign` says what it was given and succeeds, `shasum` is the system's sha256sum. */
const mac = (uname = "Darwin") => standIns({
  uname: `echo ${uname}`,
  swiftc: 'echo "swiftc $*" >> CALLS; while [ "$1" != "-o" ]; do shift; done; echo binary > "$2"',
  codesign: 'echo "codesign $*" >> CALLS',
  shasum: "exec sha256sum",
});

/** A directory of stand-in `programs`: each is a shell script, whose text is `body`. `calls` is where every one of them writes its name and arguments. */
function standIns(programs: Record<string, string>): StandIns {
  const directory = join(scratch, `bin-${counter.next++}`);
  const calls = join(directory, "calls.log");
  mkdirSync(directory);
  writeFileSync(calls, "");
  for (const [name, body] of Object.entries(programs)) {
    writeFileSync(join(directory, name), `#!/bin/sh\n${body.replaceAll("CALLS", () => calls)}\n`);
    chmodSync(join(directory, name), 0o755);
  }
  return { directory, calls: () => readFileSync(calls, "utf8").split("\n").filter((line) => line !== "") };
}

const PATH_OF_PLAIN_TOOLS = "/usr/bin:/bin";

function build(world: BuildWorld, environment: Record<string, string> = {}, path = `${world.directory}:${PATH_OF_PLAIN_TOOLS}`) {
  const installTo = join(scratch, "installed");
  return spawnSync("/bin/sh", [join(helper, "build.sh")], { encoding: "utf8", env: { PATH: path, HOME: scratch, TMPDIR: scratch, VOICE_HELPER_INSTALL_DIR: installTo, ...environment } });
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

test("Info.plist asks for the microphone with a reason, is an agent app with no Dock icon, and has the bundle id the signature names", () => {
  const plist = read("Info.plist");
  assert.match(plist, /<key>NSMicrophoneUsageDescription<\/key>\s*<string>[^<]+microphone[^<]*<\/string>/);
  assert.match(plist, /<key>LSUIElement<\/key>\s*<true\/>/);
  assert.match(plist, /<key>CFBundleIdentifier<\/key>\s*<string>io\.github\.agent-org\.voice-helper<\/string>/);
  assert.match(plist, /<key>CFBundleExecutable<\/key>\s*<string>VoiceHelper<\/string>/);
});

test("the entitlements are the microphone's and no more, which the hardened runtime needs", () => {
  const entitlements = read("VoiceHelper.entitlements");
  assert.deepEqual(entitlements.matchAll(/<key>([^<]+)<\/key>/g).map(([, key]) => key).toArray(), ["com.apple.security.device.audio-input"]);
});

test("the Swift protocol version is the plugin's, so a helper built from another checkout is refused by name", () => {
  assert.match(read("VoiceHelper.swift"), new RegExp(`^let protocolVersion = ${HELPER_PROTOCOL_VERSION}$`, "m"));
});

test("the helper's socket is the user's alone, a stale one is removed, and it quits when idle", () => {
  const source = read("VoiceHelper.swift");
  assert.match(source, /unlink\(path\)\n/, "a stale socket at the path is removed first");
  assert.match(source, /umask\(0o177\)/);
  assert.match(source, /chmod\(path, 0o600\)/);
  assert.match(source, /let idleQuitSeconds = 60\.0/);
  assert.match(source, /setVoiceProcessingEnabled\(true\)/);
});

test("voice processing does not turn down the Mac's other audio: ducking is set to its least, right after voice processing is on", () => {
  const source = read("VoiceHelper.swift");
  assert.match(source, /try input\.setVoiceProcessingEnabled\(true\)\n\s*keepOtherAudioLoud\(input\)\n/);
  assert.match(source, /voiceProcessingOtherAudioDuckingConfiguration = AVAudioVoiceProcessingOtherAudioDuckingConfiguration\(enableAdvancedDucking: false, duckingLevel: \.min\)/);
});

const swiftc = spawnSync("sh", ["-c", "command -v swiftc"], { encoding: "utf8" }).stdout.trim();

const SELF_TEST_SKIP = swiftc === "" || process.platform !== "darwin" ? "needs macOS and swiftc; the voice-helper workflow runs it on macOS" : false;

test("the capture, run by the helper's own --self-test with a stand-in engine and real notifications: a client or an audio change from the engine that finds it stopped opens it again", { skip: SELF_TEST_SKIP }, () => {
  const binary = join(scratch, "VoiceHelper-self-test");
  const build = spawnSync(swiftc, ["-swift-version", "5", "-o", binary, join(helper, "VoiceHelper.swift")], { encoding: "utf8" });
  assert.equal(build.status, 0, build.stderr);
  const run = spawnSync(binary, ["--self-test"], { encoding: "utf8", timeout: 30_000 });
  assert.deepEqual([run.status, run.stdout.trim()], [0, "self-test: the capture lifecycle holds"]);
});

test("the workflow runs the helper's self-test on the app it built, after the signing check and before the second build", () => {
  const steps: WorkflowStep[] = parseDocument(readFileSync(workflow, "utf8")).toJS().jobs.build.steps;
  const at = (needle: string) => steps.findIndex((step) => step.run?.includes(needle));
  const selfTest = steps.findIndex((step) => step.run?.trim() === '"$VOICE_HELPER_INSTALL_DIR/VoiceHelper.app/Contents/MacOS/VoiceHelper" --self-test');
  const signing = at("codesign --verify");
  const secondBuild = at("grep -q 'up to date'");
  assert.ok(signing >= 0 && selfTest > signing, "the self-test comes after the codesign step");
  assert.ok(secondBuild > selfTest, "the self-test comes before the second build");
});

test("the workflow builds on macOS only for a change to the helper, and never for a draft, and is not a required check", () => {
  const text = readFileSync(workflow, "utf8");
  assert.match(text, /paths:\n\s+- "plugins\/voice\/helper\/\*\*"/);
  assert.match(text, /if: github\.event\.pull_request\.draft == false/);
  assert.match(text, /runs-on: macos-latest/);
  assert.match(text, /types: \[opened, synchronize, reopened, ready_for_review\]/);
  assert.match(text, /sh plugins\/voice\/helper\/build\.sh/);
});

test("the workflow is one GitHub accepts: it has no runner context expression, and the install folder reaches the later steps through GITHUB_ENV", () => {
  const text = readFileSync(workflow, "utf8");
  assert.deepEqual(parseDocument(text).errors.map((error) => error.message), [], "the file is valid YAML");
  assert.doesNotMatch(text, /\$\{\{\s*runner\./);
  assert.match(text, /echo "VOICE_HELPER_INSTALL_DIR=\$RUNNER_TEMP\/voice-helper" >> "\$GITHUB_ENV"/);
});
