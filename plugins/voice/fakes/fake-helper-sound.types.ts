/** What a play needs to run: the bytes that came with its request, whether it is a sound file, how long it lasts and what to tell when it ends (the PCM it was given, or null for a file). */
export type SoundOptions = Readonly<{ rest: Buffer; isFile: boolean; playMs: number; onEnd: (heard: Buffer | null) => void }>;
