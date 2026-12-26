import type { declaredGhAccount } from "../gh/gh-identity.ts";
import type { defaultRun } from "./reads/read-memo-and-exit.ts";
import type { machineryCanaryNow } from "./causes/org-health-github-incident.ts";

/** Writes a block of text, to stderr by default. */
export type TextWriter = (text: string) => void;

/** One repository's lanes that the tick refused, or skipped by pacing. */
export type RefusedLanes = { refused: string[]; };

/** The canary's own inputs: its file access, the state directory and the clock. */
export type CanaryInputs = Omit<Parameters<typeof machineryCanaryNow>[0], "unread">;

/** The options of `cannotAskExit`, by name. */
export type CannotAskExitInput = {
  prs: any[] | null; readyRows: any[] | null; identity: () => ReturnType<typeof declaredGhAccount>; run?: typeof defaultRun; now?: number; dir?: string;
  io?: Parameters<typeof machineryCanaryNow>[0]["io"]; write?: TextWriter;
};

/** The inputs of `tickLanes`, by name: the lanes the tick read or refused, and the canary's inputs. */
export type TickLanesInput = CanaryInputs & {
  prs: any[] | null; readyRows: any[] | null; others: RefusedLanes[]; pacedSkips: RefusedLanes[]; primaryRefused?: string[];
};

/** What a tick's lanes came to: the canary's orders, and the lanes it did not read. */
export type TickLanesOutcome = { orders: any[]; unread: string[]; refused: string[]; paced: string[]; };
