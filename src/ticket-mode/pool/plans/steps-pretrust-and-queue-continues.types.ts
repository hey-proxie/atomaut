import type { TrustRecord } from "../fixtures/run-setup-fixture.types.ts";
import type { CallLog } from "../fixtures/run-setup-fixture/herdr-screens-and-calls.test.support.types.ts";

/** The checks of a pull request as a test gives them: whether they have settled, and the red ones the pull request does not require. */
export type ChecksState = { settled: boolean; unrequiredRed?: string[] };

/** What a step came to, and the lines the board said to stderr while it ran. */
export type SaidRun<T> = { value: T; said: string[] };

/** Puts the stderr write back as it was. */
export type Restore = () => void;

/** What a run's pre-trusts and herdr calls are read from: the pre-trusts written, and the herdr calls made. */
export type TrustedRun = { trusted: TrustRecord[]; fakeHerdr: CallLog };
