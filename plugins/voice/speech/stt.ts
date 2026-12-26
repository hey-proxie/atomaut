// @ts-check
/**
 * module: one utterance to words, through an OpenAI-compatible transcription server on this machine (HEY-70)
 *
 * THE AUDIO IS A WAV BUILT IN MEMORY AND NEVER A FILE. Whisper invents text over silence ("Thanks for watching"), so what it says is filtered before anybody acts on it.
 */
import { wordsOf } from "../intent.ts";
import { SAMPLE_RATE } from "../listening/levels.ts";
import type { Transcription, Transcriber, TranscriptionServer } from "./stt.types.ts";

const STT_TIMEOUT_MS = 15_000;
const WAV_HEADER_BYTES = 44;
const BYTES_PER_SAMPLE = 2;
const BITS_PER_SAMPLE = 16;
const FMT_CHUNK_BYTES = 16;
const PCM = 1;
const MONO = 1;
const NO_SPEECH_ABOVE = 0.6;
/** A transcript that is only one of these was heard in silence or noise. */
const HALLUCINATIONS = new Set([
  "thanks for watching", "thank you for watching", "thank you", "you", "bye", "subtitles by the Amara.org community", "[BLANK_AUDIO]", "(music)",
].map((phrase) => wordsOf(phrase).join(" ")));

/** A transcriber over `server`. It rejects when the server does not answer with a transcription. A redirect is refused: it could carry the audio off this machine. */
export function createTranscriber(server: TranscriptionServer): Transcriber {
  return async (samples, signal) => {
    const limit = AbortSignal.timeout(STT_TIMEOUT_MS);
    const either = signal === undefined ? limit : AbortSignal.any([signal, limit]);
    const response = await server.fetch(`${server.url}/audio/transcriptions`, { method: "POST", body: formOf(samples), redirect: "error", signal: either });
    if (!response.ok) throw new Error(`the transcription server answered ${response.status}`);
    return spokenWordsOf(await transcriptionIn(response));
  };
}

/** The JSON of `response`. The parser's own error quotes what it could not read, which may be what was said, so it is not passed on. */
async function transcriptionIn(response: Response): Promise<Transcription> {
  const answer = await jsonOrNull(response);
  if (answer === null) throw new Error("the transcription server did not answer with JSON");
  return answer;
}

/** The JSON of `response`, or null when it is not JSON. */
async function jsonOrNull(response: Response): Promise<Transcription | null> {
  try {
    return await response.json();
  } catch {
    return null;
  }
}

/** The upload of `samples`. */
function formOf(samples: Int16Array): FormData {
  const form = new FormData();
  form.set("file", new Blob([wavOf(samples)], { type: "audio/wav" }), "utterance.wav");
  form.set("model", "whisper-1");
  form.set("response_format", "verbose_json");
  return form;
}

/** `samples` (16-bit mono) as a WAV file in memory. */
export function wavOf(samples: Int16Array): Uint8Array<ArrayBuffer> {
  const audio = Buffer.alloc(samples.length * BYTES_PER_SAMPLE);
  for (const [at, sample] of samples.entries()) audio.writeInt16LE(sample, at * BYTES_PER_SAMPLE);
  return new Uint8Array(Buffer.concat([headerOf(audio.length), audio]));
}

/** The header of a WAV file whose audio is `bytes` long. */
function headerOf(bytes: number): Buffer {
  const header = Buffer.alloc(WAV_HEADER_BYTES);
  for (const [at, tag] of [[0, "RIFF"], [8, "WAVEfmt "], [36, "data"]] as const) header.write(tag, at);
  const longFields = [[4, WAV_HEADER_BYTES - 8 + bytes], [16, FMT_CHUNK_BYTES], [24, SAMPLE_RATE], [28, SAMPLE_RATE * BYTES_PER_SAMPLE], [40, bytes]];
  for (const [at, value] of longFields) header.writeUInt32LE(value, at);
  const shortFields = [[20, PCM], [22, MONO], [32, BYTES_PER_SAMPLE], [34, BITS_PER_SAMPLE]];
  for (const [at, value] of shortFields) header.writeUInt16LE(value, at);
  return header;
}

/** The words in the server's `answer`, or null when it heard no speech. */
export function spokenWordsOf(answer: Transcription): string | null {
  const text = typeof answer.text === "string" ? answer.text.trim() : "";
  const segments = Array.isArray(answer.segments) ? answer.segments : [];
  const isNoise = segments.length > 0 && segments.every((segment) => (segment.no_speech_prob ?? 0) > NO_SPEECH_ABOVE);
  const words = wordsOf(text).join(" ");
  return isNoise || words === "" || HALLUCINATIONS.has(words) ? null : text;
}
