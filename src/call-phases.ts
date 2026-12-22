// @ts-check
/** Where one `freshFetch` call got to, so a call that ran out of time says which phase it waited in (HEY-272). */

/** A phase of a call, in the order a call passes them. */
export type Phase = "lookup" | "connected" | "tls" | "sent" | "firstByte";

/** How each phase reads once reached, followed by its time, and how it reads when it never was. */
const WORDS: readonly Readonly<{ phase: Phase; reached: string; missed: string }>[] = [
  { phase: "lookup", reached: "lookup", missed: "no lookup" },
  { phase: "connected", reached: "connected", missed: "no connection" },
  { phase: "tls", reached: "TLS", missed: "no TLS" },
  { phase: "sent", reached: "sent", missed: "not sent" },
  { phase: "firstByte", reached: "first byte", missed: "no first byte" },
];
const MS_PER_SECOND = 1_000;

/** The phases of one call, timed from when the clock was made. */
export type CallClock = Readonly<{
  reached: (phase: Phase) => void;
  /** Whether the connection was made: through TLS for a call that uses it. */
  connected: () => boolean;
  /** What a call that ran past `timeoutMs` says: every phase with its time or that it was never reached, and how late the timer fired, which shows a thread that was held. */
  timedOut: (timeoutMs: number) => string;
}>;

/**
 * A clock for one call, started now.
 * @param call what the call passes through
 * @param call.tls whether it does a TLS handshake
 * @param call.named whether its host is a name to look up, not an address
 */
export function callClock({ tls, named }: Readonly<{ tls: boolean; named: boolean }>): CallClock {
  const started = performance.now();
  const times = new Map<Phase, number>();
  const elapsed = (): number => Math.round(performance.now() - started);
  return {
    reached: (phase) => { times.set(phase, times.get(phase) ?? elapsed()); },
    connected: () => times.has(tls ? "tls" : "connected"),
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
function messageOf({ times, passed, elapsed }: Readonly<{ times: ReadonlyMap<Phase, number>; passed: Readonly<Partial<Record<Phase, boolean>>>; elapsed: number }>, timeoutMs: number): string {
  const said = WORDS.filter(({ phase }) => passed[phase] !== false).map(({ phase, reached, missed }) => (times.has(phase) ? `${reached} ${times.get(phase)} ms` : missed));
  return `no answer within ${timeoutMs / MS_PER_SECOND} s (${said.join(", ")}; timer ${Math.max(0, elapsed - timeoutMs)} ms late)`;
}
