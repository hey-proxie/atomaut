/** The session and dedupe key of one order, as the epic tests compare them. */
export type SessionAndCauseKey = { session: string; causeKey: string };

/** The cause and discriminator of one order the dead man's switch emits. */
export type CauseAndDiscriminator = { cause: string; discriminator: string };

/** A clock that reads the current time in epoch milliseconds, as `Date.now` does. */
export type NowClock = () => number;
