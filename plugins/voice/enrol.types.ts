/** The enrolment made of a recording: the voiceprint's embedding, how many sentences were heard, how many of them were used, and each utterance's score. */
export type Enrolment = Readonly<{ embedding: number[]; sentences: number; used: number; scores: readonly number[] }>;

/** Where an enrolment's recording comes from: a microphone through ffmpeg, or the voice helper whose socket is in the state directory `helper`. */
export type EnrolSource = Readonly<{ device: string } | { helper: string }>;

/** How each source is recorded, for {@link ENROL_SECONDS}: `device` through ffmpeg; `helper` as frames, which {@link framesFor} gathers. */
export type Recorders = Readonly<{ device: (device: string) => Promise<Int16Array>; helper: (stateDirectory: string, signal: AbortSignal) => AsyncIterable<Int16Array> }>;
