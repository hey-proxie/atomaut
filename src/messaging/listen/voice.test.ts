import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, test } from "node:test";

import { CHAIRMAN, createInbound, createLedger, createVoiceProvider, defaultLedgerPath, environment, EXIT, github, main, messageUpdate, mint, nextDirectory, queueWillNotLoad, realProcesses, RESTART_NOTE_FILE, RESTARTING_FOR_RELEASE, ROOM_CHAIRMAN, roomChairman, scratch, tellingWhenUndelivered, voiceSettings } from "./listen-fixture.test.support.ts";
import type { RefusalError, RestorePath, RunListener } from "./voice.types.ts";

/**
 * A project whose messaging is the voice, and a PATH whose `ffmpeg` hands over one recorded utterance and then keeps the microphone open. The listener is the real one
 * of the real plugin; only the program on the PATH and `fetch` (the transcription server) are fixtures. The PATH holds the shell's own tools beside it and no
 * more, so a Mac's `afplay` is not found and no test run makes a sound.
 */
function voiceInstallation() {
  const installation = nextDirectory();
  const home = join(scratch, `home-${installation}`);
  const root = join(scratch, `root-${installation}`);
  const bin = join(scratch, `bin-${installation}`);
  for (const directory of [home, join(root, ".agent-org"), bin]) mkdirSync(directory, { recursive: true });
  writeFileSync(join(root, ".agent-org", "project.json"), JSON.stringify({ schema: 1, messaging: { provider: "voice" } }));
  const tone = Buffer.alloc(16_000 * 2);
  for (let sample = 0; sample < 16_000; sample += 1) tone.writeInt16LE(sample % 2 === 0 ? 8000 : -8000, sample * 2);
  const pastEndSilence = Buffer.alloc(64_000);
  writeFileSync(join(bin, "audio.pcm"), Buffer.concat([tone, pastEndSilence]));
  writeFileSync(join(bin, "ffmpeg"), `#!/bin/sh\ncat '${join(bin, "audio.pcm")}'\nexec sleep 30\n`, { mode: 0o700 });
  const path = process.env.PATH;
  process.env.PATH = `${bin}:/bin`;
  return { home, root, state: join(home, ".local", "state", "atomaut", "messaging"), restorePath: () => { process.env.PATH = path; } };
}

/**
 * Runs the listener, then puts back the PATH the installation changed, whatever the listener returns or throws.
 * @param run the listener to run
 * @param restorePath puts back the PATH
 */
async function runThenRestore(run: RunListener, restorePath: RestorePath): Promise<number> {
  try {
    return await run();
  } finally {
    restorePath();
  }
}

/** A transcription server that hears the wake phrase and its request. */
const fetchWakePhrase = async () => Response.json({ text: "Hey Claude, what is ready?" });
/** A transcription server that answers with no words. */
const fetchNoWords = async () => Response.json({ text: "" });
/** A transcription server that is down. */
const fetchDown: typeof globalThis.fetch = async () => { throw new TypeError("fetch failed"); };

describe("HEY-70: a provider with an identity and no chairman file", () => {
  test("the voice listens with no chairman file, forwards what follows the wake phrase, and keeps its offset apart from Telegram's", { timeout: 20_000 }, async () => {
    const { home, root, state, restorePath } = voiceInstallation();
    mkdirSync(state, { recursive: true });
    writeFileSync(join(state, "offset.json"), JSON.stringify({ offset: 41 }));
    const telegramOffset = readFileSync(join(state, "offset.json"), "utf8");
    const controller = new AbortController();
    const forwarded: Record<string, unknown>[] = [];
    const lines: string[] = [];
    const code = await runThenRestore(() => main({
      root, home, env: environment, github, fetch: fetchWakePhrase, signal: controller.signal, err: (line) => { lines.push(line); },
      onForward: (accepted) => { forwarded.push(accepted); controller.abort(); },
    }), restorePath);
    assert.equal(code, EXIT.ok, lines.join("\n"));
    assert.deepEqual(forwarded.map(({ text, from, chatId }) => [text, from, chatId]), [["what is ready?", "voice:room", ROOM_CHAIRMAN.chatId]]);
    assert.equal(readFileSync(join(state, "offset.json"), "utf8"), telegramOffset, "Telegram asked for updates from a voice event id would never be given one again");
    assert.equal(existsSync(join(state, "offset-voice.json")), true);
  });

  test("HEY-296: with both speech servers down for an hour the listener keeps running, and a notice that was not sent is still tried again", { timeout: 20_000 }, async () => {
    const { home, root, restorePath } = voiceInstallation();
    const ledger = createLedger({ path: defaultLedgerPath(home, {}), now: Date.now });
    const inbound = createInbound({ ledger, chairman: CHAIRMAN });
    const telling = tellingWhenUndelivered({ ledger, send: async () => { throw new Error("no speech"); }, converse: queueWillNotLoad });
    const accepted = mint(inbound, messageUpdate(90, "hello"));
    await assert.rejects(telling(accepted), /could not be told/);
    const tries = () => ledger.read().filter((line) => line.origin === "converse-notice").length;
    let clock = 0;
    const controller = new AbortController();
    const lines: string[] = [];
    const sleep = async (ms: number) => {
      clock += ms;
      await new Promise((resolve) => { setTimeout(resolve, 0); });
      if (clock > 3_600_000 && tries() > 0) controller.abort();
    };
    const provider = createVoiceProvider({
      settings: voiceSettings({}), fetch: fetchDown, processes: realProcesses, findProgram: () => null, stateDir: join(home, "voice-state"), temporaryDirectory: scratch,
      now: () => clock, sleep, log: (line) => { lines.push(line); }, program: { binary: process.execPath, pid: process.pid },
    });
    const dependencies = { root, home, env: environment, github, fetch: fetchDown, sleep, provider, signal: controller.signal, err: (line: string) => { lines.push(line); } };
    const code = await runThenRestore(() => main(dependencies), restorePath);
    assert.equal(code, EXIT.ok, lines.join("\n"));
    assert.equal(tries(), 1, "the retry at the listener's start");
  });

  test("a voice listener whose release `current` no longer names ends at its first quiet moment with a failure, so launchd starts it on the new one, and clears its note", { timeout: 20_000 }, async () => {
    const { home, root, state, restorePath } = voiceInstallation();
    const tool = join(scratch, `tool-${nextDirectory()}`);
    for (const name of ["v1", "v2"]) mkdirSync(join(tool, "versions", name, "src"), { recursive: true });
    symlinkSync(join(tool, "versions", "v2"), join(tool, "current"));
    const lines: string[] = [];
    const code = await runThenRestore(() => main({
      root, home, env: environment, github, fetch: fetchNoWords, err: (line) => { lines.push(line); },
      entry: join(tool, "current", "src", "bin.ts"), loaded: join(tool, "versions", "v1"),
    }), restorePath);
    assert.equal(code, EXIT.failed, lines.join("\n"));
    assert.ok(lines.some((line) => line.endsWith(RESTARTING_FOR_RELEASE)), lines.join("\n"));
    assert.equal(existsSync(join(state, RESTART_NOTE_FILE)), false, "the note goes with the listener, so the updater restarts a listener that has not written its own");
  });

  test("a provider with neither a chairman file nor an identity is refused, naming it", () => {
    assert.throws(() => roomChairman({ provider: "mute" }, {}),
      (error: RefusalError) => error.refusal === true && error.message === "messaging.provider mute has no chairman file and declares no identity");
    assert.equal(roomChairman({ provider: "voice" }, { identity: { from: "room" } }), ROOM_CHAIRMAN);
  });
});
