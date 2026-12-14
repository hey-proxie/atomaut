// @ts-check
import { test } from "node:test";
import assert from "node:assert/strict";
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

test("a given setting is used, a trailing slash is dropped, and a device index may arrive as a number", () => {
  const read = voiceSettings({ sttUrl: "http://localhost:9000/v1/", ttsUrl: "http://[::1]:8880/v1", inputDevice: 1, duplex: "full", speak: false, sleepAfterSeconds: 5 });
  assert.deepEqual([read.sttUrl, read.ttsUrl, read.inputDevice, read.duplex, read.speak, read.sleepAfterSeconds], ["http://localhost:9000/v1", "http://[::1]:8880/v1", "1", "full", false, 5]);
});

test("an endpoint off this machine is refused by name: recorded speech never leaves it", () => {
  for (const url of ["http://example.com/v1", "http://192.168.1.4:2022/v1", "http://127.0.0.1.evil.test/v1", "file:///tmp/x", "not a url"]) {
    assert.throws(() => voiceSettings({ sttUrl: url }), /voice: messaging\.sttUrl must be an http URL on 127\.0\.0\.1/, url);
    assert.throws(() => voiceSettings({ ttsUrl: url }), /voice: messaging\.ttsUrl/, url);
  }
});

test("a refused setting says restarting cannot mend it, so the listener exits as refused and no service restarts it for ever", () => {
  assert.throws(() => voiceSettings({ duplex: "both" }), (error: Error & { refusal?: boolean }) => error.refusal === true);
});

test("a malformed setting is refused by name and never read as its default", () => {
  const wrong: [string, unknown][] = [
    ["voice", ""], ["inputDevice", -1], ["inputDevice", null], ["wakePhrases", []], ["wakePhrases", "hey claude"], ["stopPhrases", ["..."]],
    ["sleepAfterSeconds", 0], ["sleepAfterSeconds", "120"], ["duplex", "both"], ["earcons", "true"], ["speak", 0],
  ];
  for (const [name, value] of wrong) assert.throws(() => voiceSettings({ [name]: value }), new RegExp(`^TypeError: voice: messaging\\.${name} `), `${name}=${JSON.stringify(value)}`);
});
