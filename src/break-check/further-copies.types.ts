/** The shapes of what makes the copies of further jobs. */
import type { Plan, Say } from "./index.types.ts";

/** The `tree` of the first copy, the `copies` and `isolations` by job that a further one is added to, and what makes its isolation. */
export type FurtherSetup = Readonly<{
  plan: Plan;
  directory: string;
  tree: string;
  copies: string[];
  isolations: Array<readonly string[]>;
  isolationOf: (job: number) => Promise<string[]>;
  say: Say;
}>;
