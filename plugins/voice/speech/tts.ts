// @ts-check
/**
 * module: text to speech through an OpenAI-compatible server on this machine, played by a child whose pid is held (HEY-70)
 *
 * With `ffplay` the audio is streamed as it arrives and never touches the disk. Without it the reply is one WAV file, private to the user, that `afplay`
 * plays and that is removed right after: the only sound this plugin ever writes. With the voice helper (HEY-72) the audio is streamed to it as it arrives and no program is started:
 * the helper plays it, so that its echo canceller knows what the speaker said.
 */
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { type ReadableStream, TransformStream } from "node:stream/web";

import { REPLY_FILE, TEMPORARY_PREFIX } from "../queue/reply-file.ts";
import { exitOf, killOnAbort } from "../seams.ts";
import type { Child } from "../seams.types.ts";
import type { HelperClient } from "../helper-link/helper-client.ts";
import type { FilePlayback, FileReply, Playback, Reply, Synthesis } from "./tts.types.ts";

const TTS_TIMEOUT_MS = 60_000;
/** Kokoro's `pcm`: 16-bit mono at this rate. */
const PCM_RATE = 24_000;
const FFPLAY_ARGS = Object.freeze(["-nodisp", "-autoexit", "-loglevel", "quiet", "-f", "s16le", "-sample_rate", String(PCM_RATE), "-ch_layout", "mono", "-i", "-"]);
const PRIVATE_FILE = 0o600;
/**
 * Silence a streamed reply begins with. Kokoro's audio starts on the first phoneme, and the first part of a sound can be lost while the output wakes: a device or an ffplay that opens its audio device for this
 * reply, and the voice helper's engine, which reconnects its player for each sound and runs voice processing (echo cancelling) on the output. Lost silence is nothing; a lost first word was the reply's start
 * "cut off" (seen live, 2026-12-15, with `capture: "helper"` and `duplex: "full"`).
 */
export const LEAD_IN_MS = 250;
const LEAD_IN = new Uint8Array((PCM_RATE * LEAD_IN_MS / 1000) * 2);

/** Synthesises `text` with `synthesis` and plays it to the end, or until the signal of `playback` aborts. */
export async function speakAloud(text: string, synthesis: Synthesis, playback: Playback): Promise<void> {
  const reply = { text, synthesis, playback };
  if (synthesis.helper !== undefined) return streamToHelper(reply, synthesis.helper);
  const ffplay = synthesis.findProgram("ffplay");
  return ffplay === null ? playFile(reply) : stream(reply, ffplay);
}

/** Feeds the audio of `reply` to the voice `helper` as it arrives. A reply that was cut ends quietly, as one cut under `ffplay` does. */
async function streamToHelper(reply: Reply, helper: HelperClient): Promise<void> {
  const body = await pcmOf(reply);
  const { signal, holdHelper } = reply.playback;
  await helper.playStream(afterLeadIn(body), PCM_RATE, { signal, onPlaying: holdHelper });
}

/** `audio`, after `LEAD_IN_MS` of silence. A web stream still, so that cancelling what reads it cancels `audio`, as it did before. */
function afterLeadIn(audio: ReadableStream<Uint8Array>): ReadableStream<Uint8Array> {
  return audio.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({ start: (controller) => { controller.enqueue(LEAD_IN); } }));
}

/** Plays the sound file at `path` in the voice `helper`, to its end or until `playback` is cut. */
export async function playFileInHelper(path: string, helper: HelperClient, playback: Playback): Promise<void> {
  await helper.playFile(path, { signal: playback.signal, onPlaying: playback.holdHelper });
}

/** Feeds the audio of `reply` to `ffplay` as it arrives. */
async function stream(reply: Reply, ffplay: string): Promise<void> {
  const body = await pcmOf(reply);
  const child = reply.synthesis.processes.spawn(ffplay, FFPLAY_ARGS, { stdio: ["pipe", "ignore", "ignore"] });
  await playAndFeed(child, body, reply.playback);
}

/** Plays `body` in `child` for `playback`. A killed player closes its input under the writer: its exit, not the broken pipe, says what happened. */
async function playAndFeed(child: Child, body: ReadableStream, playback: Playback): Promise<void> {
  const [player, audio] = await Promise.allSettled([finished(child, "ffplay", playback), feed(child, body, playback.signal)]);
  if (player.status === "rejected") throw player.reason;
  if (audio.status === "rejected") rethrowUnlessCut(audio.reason, playback.signal);
}

async function feed(child: Child, body: ReadableStream, signal: AbortSignal): Promise<void> {
  if (child.stdin !== null) await pipeline(Readable.fromWeb(afterLeadIn(body as ReadableStream<Uint8Array>)), child.stdin, { signal });
}

function rethrowUnlessCut(reason: unknown, signal: AbortSignal): void {
  if (!signal.aborted && (reason as NodeJS.ErrnoException).code !== "EPIPE") throw reason;
}

/**
 * The raw audio of `reply`, its first sentence asked for on its own: the server makes a short text in a fraction of the time of a whole reply, so speech starts while the rest is still being made.
 * The rest is asked for at once, and played straight after the first sentence's audio.
 */
async function pcmOf(reply: Reply): Promise<ReadableStream<Uint8Array>> {
  const [first, rest] = firstSentenceOf(reply.text);
  const firstAudio = await bodyOf(speechOf(reply, "pcm", first));
  if (rest === "") return firstAudio;
  const restAudio = bodyOf(speechOf(reply, "pcm", rest));
  // eslint-disable-next-line unicorn/prefer-await -- a rejection of the rest must be marked as handled at once: the rest is only awaited once the first sentence has played, and an earlier failure would be unhandled
  restAudio.catch(() => undefined);
  return concatenated(firstAudio, restAudio);
}

/** The body of the `response` to come; throws when the server sent none. */
async function bodyOf(response: Promise<Response>): Promise<ReadableStream<Uint8Array>> {
  const { body } = await response;
  if (body === null) throw new Error("the speech server sent no audio");
  return body as ReadableStream<Uint8Array>;
}

/** `first`, then `later` once it comes. Cancelling the result cancels both. */
function concatenated(first: ReadableStream<Uint8Array>, later: Promise<ReadableStream<Uint8Array>>): ReadableStream<Uint8Array> {
  const { readable, writable } = new TransformStream<Uint8Array, Uint8Array>();
  void pipeBoth(first, later, writable);
  return readable;
}

/** Pipes `first`, then `later` once it comes, into `writable`; a failure of either aborts `writable` with it. */
async function pipeBoth(first: ReadableStream<Uint8Array>, later: Promise<ReadableStream<Uint8Array>>, writable: WritableStream<Uint8Array>): Promise<void> {
  try {
    await first.pipeTo(writable, { preventClose: true });
    await pipedFrom(later, writable);
  } catch (error) {
    await abortQuietly(writable, error);
  }
}

/** Pipes the stream that `later` gives, once it comes, into `writable`. */
async function pipedFrom(later: Promise<ReadableStream<Uint8Array>>, writable: WritableStream<Uint8Array>): Promise<void> {
  const audio = await later;
  await audio.pipeTo(writable);
}

/** Aborts `writable` with `reason`, and does nothing more when it is already closed or errored. */
async function abortQuietly(writable: WritableStream<Uint8Array>, reason: unknown): Promise<void> {
  try {
    await writable.abort(reason);
  } catch {
    return;
  }
}

/** `text` split after its first sentence (a full stop, question or exclamation mark and a space), when what follows is long enough to be worth a second request; otherwise all of it and "". */
export function firstSentenceOf(text: string): readonly [string, string] {
  const end = /[.?!]["')\]]*\s+/u.exec(text);
  if (end === null) return [text, ""];
  const cut = end.index + end[0].length;
  const rest = text.slice(cut).trim();
  return rest.length < MIN_REST_CHARACTERS ? [text, ""] : [text.slice(0, cut).trim(), rest];
}

/** What follows a first sentence is asked for on its own only when it is at least this long: a short tail costs less to say with the first sentence than to ask for twice. */
const MIN_REST_CHARACTERS = 20;

/** The server's audio of `text`, the whole of `reply`'s unless it is given, in `format`. A redirect is refused. */
async function speechOf(reply: Reply, format: "pcm" | "wav", text: string = reply.text): Promise<Response> {
  const { url, voice, fetch: fetchImpl } = reply.synthesis;
  const response = await fetchImpl(`${url}/audio/speech`, {
    method: "POST", redirect: "error", headers: { "content-type": "application/json" },
    body: JSON.stringify({ model: "kokoro", input: text, voice, response_format: format }),
    signal: AbortSignal.any([reply.playback.signal, AbortSignal.timeout(TTS_TIMEOUT_MS)]),
  });
  if (!response.ok) throw new Error(`the speech server answered ${response.status}`);
  return response;
}

/** Waits for the player `child`, named `program`, to end for `playback`. One that was not cut and did not exit 0 is a reply nobody heard. */
export async function finished(child: Child, program: string, playback: FilePlayback): Promise<void> {
  const exit = exitOf(child);
  const release = killOnAbort(child, playback.signal);
  try {
    playback.hold(child, playback.file);
    checkEnd(await exit, program, playback.signal);
  } finally {
    release();
  }
}

function checkEnd(status: number | null, program: string, signal: AbortSignal): void {
  if (status !== 0 && !signal.aborted) throw new Error(`${program} exited with ${status}`);
}

/** Plays `reply` with `afplay`, from a file of its own directory that is removed after. */
async function playFile(reply: Reply): Promise<void> {
  const afplay = afplayOf(reply.synthesis);
  const response = await speechOf(reply, "wav");
  const audio = Buffer.from(await response.arrayBuffer());
  const directory = await mkdtemp(join(reply.synthesis.temporaryDirectory, TEMPORARY_PREFIX));
  try {
    await playWritten(join(directory, REPLY_FILE), audio, { afplay, reply });
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

function afplayOf({ findProgram }: Synthesis): string {
  const afplay = findProgram("afplay");
  if (afplay === null) throw new Error("neither ffplay nor afplay is on PATH");
  return afplay;
}

/** Writes `audio` to `file` and plays it with the `player`'s program, unless the reply was cut meanwhile. */
async function playWritten(file: string, audio: Buffer, player: FileReply): Promise<void> {
  const { synthesis, playback } = player.reply;
  await writeFile(file, audio, { mode: PRIVATE_FILE });
  if (playback.signal.aborted) return;
  await finished(synthesis.processes.spawn(player.afplay, [file], { stdio: "ignore" }), "afplay", { ...playback, file });
}
