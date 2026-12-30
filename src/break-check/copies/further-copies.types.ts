/** The shapes of what makes the copies of further jobs. */
import type { Say } from "../index.types.ts";
import type { Plan } from "../index/command.types.ts";

/** The `tree` of the first copy, the `copies` and `isolations` by job that a further one is added to, and what makes its isolation; whether one is still wanted, and who is told when none can be made. */
export type FurtherSetup = Readonly<{
  plan: Plan;
  directory: string;
  tree: string;
  copies: string[];
  isolations: Array<readonly string[]>;
  isolationOf: (job: number) => Promise<string[]>;
  say: Say;
  /** Whether a further copy is still wanted. */
  isWanted: () => boolean;
  /** Told that no further copy can be made. */
  onRefused: () => void;
}>;
