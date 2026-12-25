// @ts-check
/** Where one `freshFetch` call got to, so a call that ran out of time says which phase it waited in (HEY-272). */

import type { CallClock, CallRoute, CallTimings, Phase, PhaseWords } from "./call-phases.types.ts";

/** How each phase reads once reached, followed by its time, and how it reads when it never was. */
const WORDS: readonly Readonly<PhaseWords>[] = [
  { phase: "lookup", reached: "lookup", missed: "no lookup" },
  { phase: "connected", reached: "connected", missed: "no connection" },
  { phase: "tls", reached: "TLS", missed: "no TLS" },
  { phase: "sent", reached: "sent", missed: "not sent" },
  { phase: "firstByte", reached: "first byte", missed: "no first byte" },
];
const MS_PER_SECOND = 1_000;

/**
 * A clock for one call, started now.
 * @param call what the call passes through
 * @param call.tls whether it does a TLS handshake
 * @param call.named whether its host is a name to look up, not an address
 */
export function callClock({ tls, named }: Readonly<CallRoute>): CallClock {
  const started = performance.now();
  const times = new Map<Phase, number>();
  const elapsed = (): number => Math.round(performance.now() - started);
  return {
    reached: (phase) => { times.set(phase, times.get(phase) ?? elapsed()); },
    timedOut: (timeoutMs) => messageOf({ times, passed: { lookup: named, tls }, elapsed: elapsed() }, timeoutMs),
  };
}

/**
 * The message of a call that ran past `timeoutMs`, from what its `timed` clock holds.
 * @param timed what the clock holds
 * @param timed.times when each phase was reached, in ms from the start
 * @param timed.passed false for a phase the call does not pass through
 * @param timed.elapsed how long ago the call started, in ms
 */
function messageOf({ times, passed, elapsed }: Readonly<CallTimings>, timeoutMs: number): string {
  const said = WORDS.filter(({ phase }) => passed[phase] !== false).map(({ phase, reached, missed }) => (times.has(phase) ? `${reached} ${times.get(phase)} ms` : missed));
  return `no answer within ${timeoutMs / MS_PER_SECOND} s (${said.join(", ")}; timer ${Math.max(0, elapsed - timeoutMs)} ms late)`;
}
