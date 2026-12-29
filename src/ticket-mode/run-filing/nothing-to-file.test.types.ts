import type { writing } from "../pool/fixtures/tracker-and-writer-fixture.test.support.ts";

/** A comment the tracker was asked to post. */
export type Said = Readonly<{ key: string; body: string }>;

/** How a run of the test ends: what it writes, what refuses its comment, and what is on the board before it starts. */
export type Told = Readonly<{ request?: Record<string, unknown>; outcome?: Record<string, unknown>; refusal?: string; prepare?: (fixture: ReturnType<typeof writing>) => void }>;

/** Where the test's tracker records comments, and what it refuses them with. */
export type Tracked = Readonly<{ said: Said[]; refusal?: string }>;

/** Work whose log lines are read. */
export type Work = () => Promise<void>;

/** Which run of the test ends. */
export type RunNamed = Readonly<{ id?: string }>;

/** Where the board's lines go while the work runs, and the write that is put back. */
export type Hearing = Readonly<{ capture: typeof process.stderr.write; write: typeof process.stderr.write; work: Work }>;
