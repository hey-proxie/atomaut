// @ts-check
/** The voice helper's source, build and signing step, checked on a machine that has no Mac, no Swift and no microphone: `build.sh` runs against stand-ins for the programs it calls. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { parseDocument } from "yaml";

import type { WorkflowStep } from "../index.types.ts";
import { HELPER_PROTOCOL_VERSION } from "./helper-client.ts";
import { read } from "./voice-helper-files.test.support.ts";

const workflow = new URL("../../../.github/workflows/voice-helper.yml", import.meta.url).pathname;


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
