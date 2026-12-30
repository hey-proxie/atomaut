/** How long after a sound ends the microphone still hears it. */
export const ECHO_TAIL_MS = 300;
/** A wake or stop phrase is short: a sleeping listener, and one hearing over a playing reply, transcribe nothing longer. */
export const SHORT_UTTERANCE_MS = 2500;
/**
 * The longest utterance a sleeping listener transcribes: "hey Claude" and a question said in one breath. It is transcribed on this machine only to see whether it starts with the wake phrase; what does not is
 * dropped as before, and reaches no ledger, no log and no queue. Longer speech asleep is not transcribed at all.
 */
export const ASLEEP_MAX_UTTERANCE_MS = 20_000;

/** Whether an utterance voiced for `voicedMs` is longer than a sleeping listener transcribes: up to {@link ASLEEP_MAX_UTTERANCE_MS} is heard, past it is not. */
export function isPastAsleepCap(voicedMs: number): boolean {
  return voicedMs > ASLEEP_MAX_UTTERANCE_MS;
}
/** Somebody who talks over a playing sound for this long, at the raised threshold, is not an echo or a cough: the sound is cut. */
export const BARGE_IN_MS = 300;
/** With a voiceprint on, talking over a sound cuts it only once this much is voiced and it is the enrolled voice: under about half a second, a voice cannot be told from another. */
export const VERIFIED_BARGE_IN_MS = 700;
