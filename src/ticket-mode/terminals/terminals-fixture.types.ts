import type { ListedAgent, Terminals } from "./index.types.ts";

/** An operation of the double whose answer can be lost. */
export type LosableOperation = "start" | "prompt" | "press" | "close";

/** Whether an answer is lost before the work was done or after it. */
export type Lost = "before" | "after";

/** What the double holds of one run. */
export type FakeTerminal = {
  readonly workspace: string;
  readonly pane: string;
  readonly label: string;
  readonly folder: string;
  readonly env: Record<string, string>;
  readonly agentArguments: readonly string[];
  status: ListedAgent["status"];
  session: string | null;
  screen: string;
  history: string;
  isAsking: boolean;
  readonly prompts: string[];
  readonly keys: string[];
};

/** What was asked of the double, and when by the test's clock. */
export type Asked = Readonly<{ operation: string; at: number }>;

/** A start that has opened its terminal. */
export type Launched = Readonly<{ state: FakeState; terminal: FakeTerminal; what: string }>;

/** The test's clock. */
export type Clock = () => number;

/** The work an operation does. */
export type Work<Result> = () => Result;

export type FakeState = {
  readonly terminals: Map<string, FakeTerminal>;
  readonly asked: Asked[];
  readonly lost: Map<LosableOperation, Lost>;
  refusal: string | null;
  isUnreachable: boolean;
  opened: number;
  readonly now: Clock;
};

export type TerminalsFixture = Readonly<{
  terminals: Terminals;
  asked: readonly Asked[];
  /** The run in `pane`; throws when there is none. */
  at: (pane: string) => FakeTerminal;
  /** The next start is refused with `reason`. */
  refuseStart: (reason: string) => void;
  /** The next answer to `operation` never comes. */
  loseAnswer: (operation: LosableOperation, when: Lost) => void;
  /** Nothing can be asked from now on. */
  cutOff: () => void;
}>;
