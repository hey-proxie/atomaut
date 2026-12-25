// @ts-check
import { test } from "node:test";
import assert from "node:assert/strict";
import type { RefusalError } from "./index.types.ts";
import manifest from "./package.json" with { type: "json" };
import { DEFAULTS, voiceSettings } from "./settings.ts";

test("no settings are the defaults, and each is one the manifest declares", () => {
  assert.deepEqual(voiceSettings({ tokenFile: null, chairmanFile: null, announcementsFile: null }), DEFAULTS);
  assert.deepEqual(Object.keys(manifest.agentOrg.settings), Object.keys(DEFAULTS));
});

test("the manifest's defaults are the plugin's", () => {
  for (const [name, entry] of Object.entries(manifest.agentOrg.settings)) {
    const value = DEFAULTS[name as keyof typeof DEFAULTS];
    assert.equal(entry.default, Array.isArray(value) ? value.join(", ") : String(value), name);
  }
});

test("the default microphone is avfoundation's `default`, the input System Settings picks, and never an index, which can be a Continuity iPhone microphone", () => {
  assert.equal(voiceSettings({}).inputDevice, "default");
  assert.equal(voiceSettings({ inputDevice: "MacBook Pro Microphone" }).inputDevice, "MacBook Pro Microphone", "a device named as ffmpeg lists it is used as given");
});

test("ack defaults to earcon, today's Tink, and takes spoken or off", () => {
  assert.equal(voiceSettings({}).ack, "earcon");
  assert.deepEqual(["spoken", "off"].map((ack) => voiceSettings({ ack }).ack), ["spoken", "off"]);
});

test("voiceprint is off unless set on, and its threshold is a similarity between 0 and 1, 0.35 unless given", () => {
  assert.deepEqual([voiceSettings({}).voiceprint, voiceSettings({}).voiceprintThreshold], ["off", 0.35]);
  assert.deepEqual([voiceSettings({ voiceprint: "on" }).voiceprint, voiceSettings({ voiceprintThreshold: 0.5 }).voiceprintThreshold], ["on", 0.5]);
  assert.throws(() => voiceSettings({ voiceprint: true }), /messaging\.voiceprint must be "off" or "on"/);
  for (const voiceprintThreshold of [0, 1, -0.2, "0.4"]) assert.throws(() => voiceSettings({ voiceprintThreshold }), /messaging\.voiceprintThreshold must be a number above 0 and below 1/);
});

test("endSilenceMs defaults to 1500 ms, and a pause in range is used as given", () => {
  assert.equal(voiceSettings({}).endSilenceMs, 1500);
  assert.equal(voiceSettings({ endSilenceMs: 2000 }).endSilenceMs, 2000);
});

test("a given setting is used, a trailing slash is dropped, and a device index may arrive as a number", () => {
  const read = voiceSettings({ sttUrl: "http://localhost:9000/v1/", ttsUrl: "http://[::1]:8880/v1", inputDevice: 1, duplex: "full", speak: false, sleepAfterSeconds: 5 });
  assert.deepEqual([read.sttUrl, read.ttsUrl, read.inputDevice, read.duplex, read.speak, read.sleepAfterSeconds], ["http://localhost:9000/v1", "http://[::1]:8880/v1", "1", "full", false, 5]);
});

test("an endpoint off this machine is refused by name: recorded speech never leaves it", () => {
  // eslint-disable-next-line unicorn/prefer-https -- the refusal is what is tested: a plain http endpoint must be turned away by name
  for (const url of ["http://example.com/v1", "http://192.0.2.4:2022/v1", "http://127.0.0.1.evil.test/v1", "file:///tmp/x", "not a url"]) {
    assert.throws(() => voiceSettings({ sttUrl: url }), /voice: messaging\.sttUrl must be an http URL on 127\.0\.0\.1/, url);
    assert.throws(() => voiceSettings({ ttsUrl: url }), /voice: messaging\.ttsUrl/, url);
  }
});

test("a refused setting says restarting cannot mend it, so the listener exits as refused and no service restarts it for ever", () => {
  assert.throws(() => voiceSettings({ duplex: "both" }), (error: RefusalError) => error.refusal === true);
});

test("a malformed setting is refused by name and never read as its default", () => {
  const wrong: [string, unknown][] = [
    ["voice", ""], ["inputDevice", -1], ["inputDevice", null], ["wakePhrases", []], ["wakePhrases", "hey claude"], ["stopPhrases", ["..."]],
    ["sleepAfterSeconds", 0], ["sleepAfterSeconds", "120"], ["endSilenceMs", 0], ["endSilenceMs", "1500"], ["endSilenceMs", 30_000], ["ack", "tink"], ["ack", true], ["duplex", "both"], ["earcons", "true"], ["speak", 0],
  ];
  for (const [name, value] of wrong) assert.throws(() => voiceSettings({ [name]: value }), new RegExp(String.raw`^TypeError: voice: messaging\.${name} `), `${name}=${JSON.stringify(value)}`);
});

test("HEY-72: capture is ffmpeg unless it is helper, and anything else is refused by name", () => {
  assert.equal(voiceSettings({}).capture, "ffmpeg");
  assert.equal(voiceSettings({ capture: "helper" }).capture, "helper");
  assert.throws(() => voiceSettings({ capture: "avfoundation" }), (error: RefusalError) => error.refusal === true && /^TypeError: voice: messaging\.capture must be "ffmpeg" or "helper"$/.test(String(error)));
});

test("HEY-72: with the helper an absent duplex is full, since echo cancellation is what makes it safe on speakers; a duplex that is given is honoured; with ffmpeg it stays half", () => {
  assert.deepEqual([voiceSettings({}).duplex, voiceSettings({ capture: "ffmpeg" }).duplex], ["half", "half"]);
  assert.equal(voiceSettings({ capture: "helper" }).duplex, "full");
  assert.equal(voiceSettings({ capture: "helper", duplex: "half" }).duplex, "half");
  assert.equal(voiceSettings({ capture: "helper", duplex: "full" }).duplex, "full");
  assert.throws(() => voiceSettings({ capture: "helper", duplex: null }), /messaging\.duplex must be "half" or "full"/, "a null duplex is wrong, not absent");
});
