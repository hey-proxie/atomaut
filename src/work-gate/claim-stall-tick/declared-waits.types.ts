import type { WaitFacts } from "../../holds/wait-condition.ts";

/** The inputs a declared wait is read from: the row, its holder, and the facts and watched canaries. */
export type DeclaredWaitInput = Readonly<{ row: any; holder: string; waitFacts: WaitFacts | null; watching: ReadonlySet<string> | null }>;

/** A wait a row is declared to be in: the kind of wait, and the words that say it. */
export interface DeclaredWait {
  kind: string;
  phrase: string;
}
