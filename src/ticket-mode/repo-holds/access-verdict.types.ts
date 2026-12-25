import type { ConnectionsRead } from "../remote-access/connections.types.ts";
import type { RepoHold as RepositoryHold } from "../queue/queue-entries-and-outcomes.ts";

/** A repository a run is held for because the board cannot push there: its key, its hold and the `owner/name`. */
export type Unpushable = Readonly<{ repo: string; hold: RepositoryHold; name: string }>;

/** What the judgement rests on beside the queue: the connections, the sends with no answer, and the open pull requests the code host named for a run. */
export type VerdictFacts = Readonly<{ read: ConnectionsRead; unconfirmed: ReadonlySet<string>; openPulls: (key: string) => string | undefined }>;

/** The repositories a run cannot push to, and what the judgement of it rests on. */
export type Told = Readonly<{ held: readonly Unpushable[]; facts: VerdictFacts }>;

/** The move to make, or why there is none. */
export type AccessVerdict = Readonly<{ move: Readonly<{ name: string; owner: string }> }> | Readonly<{ act: string }>;
