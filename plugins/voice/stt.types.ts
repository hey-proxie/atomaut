/** Transcribes the samples of one utterance to their words: null when they hold no speech, and it rejects when the server does not answer. */
export type Transcriber = (samples: Int16Array, signal?: AbortSignal) => Promise<string | null>;

/** The transcription server: where it listens, and the fetch that reaches it. */
export type TranscriptionServer = Readonly<{ url: string; fetch: typeof fetch }>;

/** What the server answers with: the text it heard, and its segments, each with how likely it is to be no speech. */
export type Transcription = { text?: unknown; segments?: { no_speech_prob?: number }[] };
