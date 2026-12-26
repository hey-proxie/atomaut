import type { PoolContext } from "../pool/pool-context.ts";
import type { Outcome } from "../queue/queue-entries-and-outcomes.ts";

/** The outcome a worker reports when it names a repository the board does not own: `wrong-repo`, with the repository it names. */
export type WrongRepositoryOutcome = Extract<Outcome, { kind: "wrong-repo" }>;

/** What the notice is decided from: the board's `queue.json`, the setting as the board started with it, and where to say it. */
export type CloningStart = Readonly<{ queuePath: string; cloneOrganisation: boolean | undefined; say: (line: string) => void }>;

/** The pool context a clone decision reads its host file through. */
export type HostFileContext = Pick<PoolContext, "hostFile">;

/** The `tickets.cloneOrganisation` setting as a test starts a board with it, when the setting is written at all. */
export type CloningSetting = Readonly<{ cloneOrganisation?: boolean }>;

/** How a test board starts: whether it ran before, so its `queue.json` exists. */
export type BoardHistory = Readonly<{ ran: boolean }>;
