// @ts-check
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runMessagingConformance } from "../../src/plugins/conformance/messaging.ts";
import { fakePluginDeps } from "../../src/plugins/fakes/deps.ts";
import type { Started } from "./fake-child.ts";
import { FakeProcesses } from "./fake-processes.ts";
import { fakeServers } from "./fake-servers.ts";
import { create, createVoiceProvider, onboardSteps, pair } from "./index.ts";
import { realSleep } from "./seams.ts";
import { voiceSettings } from "./settings.ts";

const scratch = mkdtempSync(join(tmpdir(), "voice-plugin-"));
after(() => rmSync(scratch, { recursive: true, force: true }));
let next = 0;

/** A player, `child`, takes 3 ms for each byte, so that the longest reply plays for longer than the contract's interrupt deadline. */
const playMs = (child: Started) => Buffer.concat(child.input).length * 3;

const freshStateDir = () => join(scratch, `state-${next++}`);

function voice(settings: Record<string, unknown> = {}) {
  const processes = new FakeProcesses({ playMs });
  const provider = createVoiceProvider({
    settings: voiceSettings(settings), fetch: fakeServers().fetch, processes, findProgram: (name) => (name === "ffplay" ? name : null),
    stateDir: freshStateDir(), temporaryDirectory: scratch, now: Date.now, sleep: realSleep, log: () => {},
  });
  return { provider, processes };
}

for (const duplex of ["half", "full"]) {
  test(`the provider passes the messaging contract's suite, ${duplex} duplex`, async () => {
    const { passed, skipped } = await runMessagingConformance(voice({ duplex }).provider);
    for (const check of ["spoken-form-is-enforced", "interrupt-stops-a-send", "duplex-declares-interrupt", "identity-shape"]) assert.ok(passed.includes(check), `${check} in ${passed}`);
    assert.deepEqual(skipped.map(({ check }) => check).filter((check) => /interrupt|spoken|duplex|identity/.test(check)), []);
  });
}

test("what it declares: spoken, 600 characters, one destination, no silence, buttons, replies or conversation, and the room's identity", () => {
  const { provider } = voice();
  assert.deepEqual(provider.capabilities, { silent: false, buttons: false, replies: false, conversation: false, maxText: 600, destinations: 1, spoken: true, duplex: "half" });
  assert.deepEqual([provider.id, provider.identity, typeof provider.listen, typeof provider.interrupt], ["voice", { from: "voice:room" }, "function", "function"]);
});

test("create touches nothing: no program runs and no file is written until it sends or listens", () => {
  const stateDir = join(scratch, "untouched");
  create({}, fakePluginDeps({ stateDir }));
  assert.equal(existsSync(stateDir), false);
  assert.throws(() => create({ duplex: "quarter" }, fakePluginDeps({ stateDir })), /voice: messaging\.duplex must be "half" or "full"/);
});

test("there is nothing to pair", async () => {
  const printed: string[] = [];
  assert.equal(await pair({ tokenFile: "", chairmanFile: "", print: (line) => printed.push(line) }, fakePluginDeps()), 0);
  assert.deepEqual(printed, ["voice needs no pairing: run agent-org doctor for its self-test"]);
  assert.deepEqual(onboardSteps, []);
});

test("listen records, hears and forwards through the provider's own microphone and Whisper, and abort ends it", async () => {
  const processes = new FakeProcesses();
  const provider = createVoiceProvider({
    settings: voiceSettings({}), fetch: fakeServers({ transcript: () => "hey claude what is ready" }).fetch, processes, findProgram: () => null,
    stateDir: freshStateDir(), temporaryDirectory: scratch, now: Date.now, sleep: realSleep, log: () => {},
  });
  const controller = new AbortController();
  const forwarded: unknown[] = [];
  const listening = provider.listen?.({
    inbound: { handle: () => ({ action: "drop", reason: "" }), accept: (event) => ({ action: "forward", accepted: event as never }) },
    offsets: { read: () => undefined, write: () => {} }, chairman: { userId: 1, chatId: 1 }, sleep: realSleep, signal: controller.signal,
    onForward: (accepted) => { forwarded.push((accepted as { text?: string }).text); controller.abort(); },
  });
  while (processes.started.length === 0) await realSleep(1);
  const tone = Buffer.alloc(32_000);
  for (let at = 0; at < 16_000; at += 1) tone.writeInt16LE(at % 2 === 0 ? 8000 : -8000, at * 2);
  processes.started[0].stdout.write(Buffer.concat([tone, Buffer.alloc(32_000)]));
  await listening;
  assert.deepEqual(forwarded, ["what is ready"]);
});
