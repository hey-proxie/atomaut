// @ts-check
/**
 * module: the shape of the microphone's audio, how loud it is, and the thresholds an utterance is cut by (HEY-70)
 */

export const SAMPLE_RATE = 16_000;
export const FRAME_MS = 30;
export const FRAME_SAMPLES = (SAMPLE_RATE * FRAME_MS) / 1000;

/**
 * `raisedDb` is added to both thresholds while a reply plays in full duplex; a voiced part whose mean level is below `gateDb` is not transcribed. `endSilenceMs` is the default of the `endSilenceMs`
 * setting: the silence that ends an utterance. It was 700 ms, and a person's pause for thought in one sentence is often longer, so one question reached the liaison as several messages, each a turn of its own.
 */
export const VAD = Object.freeze({
  startDb: -45, endDb: -50, startFrames: 3, endSilenceMs: 1500, preRollMs: 300, minVoicedMs: 250, maxMs: 30_000, raisedDb: 15, gateDb: -40,
});

const FULL_SCALE = 32_768;

/** How many frames cover `ms`. */
export const framesIn = (ms: number): number => Math.ceil(ms / FRAME_MS);

/** The RMS level of `samples` in dBFS; minus infinity for digital silence or nothing. */
export function levelDatabase(samples: Int16Array): number {
  let squares = 0;
  for (const sample of samples) squares += sample * sample;
  return samples.length === 0 ? -Infinity : 20 * Math.log10(Math.sqrt(squares / samples.length) / FULL_SCALE);
}
