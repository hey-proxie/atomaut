import type { LogSink } from "../index.types.ts";
import type { CaptureSource } from "../settings.types.ts";

/** What turns 16 kHz speech into a speaker embedding. */
export type Embed = (samples: Float32Array) => ArrayLike<number>;

/** A voiceprint, with the `capture` it was recorded through. One kept before `capture` was recorded was recorded through ffmpeg: no other enrolment existed then. */
export type Voiceprint = Readonly<{ model: string; embedding: readonly number[]; capture?: CaptureSource }>;

/** The voiceprint made of some embeddings, and how many of them were kept for it. */
export type KeptVoiceprint = Readonly<{ embedding: number[]; kept: number }>;

/** What a voice match is given: the embedder, the enrolled voiceprint, the threshold a match must reach, and where a refusal is logged. */
export type VoiceMatchOptions = Readonly<{ embed: Embed; print: readonly number[]; threshold: number; log: LogSink }>;

/** The stream of one utterance, as sherpa-onnx takes it. */
export type SherpaStream = { acceptWaveform: (wave: { sampleRate: number; samples: Float32Array }) => void; inputFinished: () => void };

/** The embedding extractor of sherpa-onnx: it opens a stream, and computes the embedding of a finished one. */
export type SherpaExtractor = { createStream: () => SherpaStream; compute: (stream: SherpaStream) => Float32Array };

/** The minimal sherpa-onnx-node surface this module uses. */
export type Sherpa = { SpeakerEmbeddingExtractor: new (config: { model: string; numThreads: number; debug: boolean }) => SherpaExtractor };
