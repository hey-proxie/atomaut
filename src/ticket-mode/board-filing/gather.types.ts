import type { Entry } from "../queue/queue-entries-and-outcomes.ts";
import type { RepositoryOwner } from "../repo-holds/repository-owner.types.ts";
import type { Finding, FoundRead } from "./agent-filing/found.types.ts";
import type { RequestsRead } from "./agent-filing/writer-requests.types.ts";
import type { Bound } from "./gather/moved.types.ts";
import type { PendingFinding } from "./pending.types.ts";

/** A run whose files are read: its ticket's key and folder, and its entry, undefined once it has left the queue. */
export type Run = Readonly<{ key: string; dir: string; entry: Entry | undefined }>;

/** A finding as its run wrote it, and as the pass would file it, with where the pass collects the findings bound for another board. */
export type Read = Readonly<{ run: Run; found: Finding; finding: PendingFinding; bound: Bound<PendingFinding>[] }>;

/** The repository a finding is about, whose it is, and why the connections file was refused, or null. */
export type Named = Readonly<{ repository: string; owner: RepositoryOwner; refusal: string | null }>;

/** The rule that gathers a finding, and the repositories it was matched by (HEY-609). */
export type Match = Readonly<{ rule: string; repositories: readonly string[]; moved?: true }>;

/** A dropped finding that a person has released, with its run. */
export type ReleasedDrop = Readonly<{ id: string; runKey: string }>;

/** Names an item, for the order of the items that share a name. */
export type NameOf<Item> = (item: Item) => string;

/** Collects a finding to be sent, or holds it, once the pass has decided it is not settled. */
export type Settle = () => void;

/** A run and what its two files hold. */
export type RunFiles = Readonly<{ run: Run; found: FoundRead; requested: RequestsRead }>;
