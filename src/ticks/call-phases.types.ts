/** A phase of a call, in the order a call passes them. */
export type Phase = "lookup" | "connected" | "tls" | "sent" | "firstByte";

/** The phases of one call, timed from when the clock was made. */
export type CallClock = Readonly<{
  reached: (phase: Phase) => void;
  /** What a call that ran past `timeoutMs` says: every phase with its time or that it was never reached, and how late the timer fired, which shows a thread that was held. */
  timedOut: (timeoutMs: number) => string;
}>;

/** How one phase reads: once reached, and when it never was. */
export type PhaseWords = { phase: Phase; reached: string; missed: string };

/** What a call passes through: whether it does a TLS handshake, and whether its host is a name to look up. */
export type CallRoute = { tls: boolean; named: boolean };

/** What a timed-out call holds: when each phase was reached, which phases it passes through, and how long ago it started. */
export type CallTimings = { times: ReadonlyMap<Phase, number>; passed: Readonly<Partial<Record<Phase, boolean>>>; elapsed: number };
