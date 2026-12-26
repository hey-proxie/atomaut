/** The types of tick-in-process.test.support.ts. */
import type { createFakeCodeHost } from "../plugins/fakes/code-host.ts";
import type { TickHands } from "../work-tick-program.ts";
import type { readCompletion } from "../lib/state-files/tick-completion.ts";

/** What a program the tick started came back with. */
export type Answer = { status?: number | null; stdout?: string; stderr?: string; error?: Error };

/** The answers a tick is given: the gate's and `wake`'s, and the code host. */
export type TickAnswers = {
  /** the gate, told where the tick wants its spans */
  gate?: (gateSpansPath: string) => Answer;
  /** `wake`, told what it was handed */
  wake?: (input: string) => Answer;
  /** the code host, the fake unless named; `null` leaves the configured one, whose `gh` the test must answer */
  host?: ReturnType<typeof createFakeCodeHost> | null;
  /** any other hand, in place of the quiet one */
  hands?: Partial<TickHands>;
};

/** What one tick in the test's process left behind: its status and output, what `wake` was handed, and what it wrote. */
export type TickRead = {
  status: number; stdout: string; stderr: string;
  /** what each start of `wake` was handed, in order */
  delivered: string[];
  lines: any[];
  record: ReturnType<typeof readCompletion> | null;
  markerLeft: boolean;
};

/** What a tick was handed to run its exit steps with: what `wake` was handed, and the steps to run at exit. */
export type Kept = { delivered: string[]; atExit: ExitStep[] };

/** A step the tick runs at its exit. */
export type ExitStep = () => void;

/** The output a tick printed, by stream. */
export type Said = { stdout: string[]; stderr: string[] };

/** The tick, run once, as a function of nothing. */
export type TickFunction = () => void;
