import type { DeclaredRepository } from "../../project/declared-clone.types.ts";
import type { OriginReader } from "../reviewer-port/reviewer-port.types.ts";
import type { EventSourceRow, EventSourceSetting, Listening, ReceiverState } from "./event-source.types.ts";

/** A stored delivery, as far as the book reads it. */
export type Delivered = Readonly<{ repo: string | null; receivedAt: string }>;

export type SourceBook = Readonly<{
  /** Every repository's row, or null before the receiver has been looked for. */
  rows(): readonly EventSourceRow[] | null;
  /** Whether the deliveries of `repository` (`owner/name`) are passed over, because it is set to `poll` or to `gh-listen`. */
  passesOver(repository: string): boolean;
  /** Whether the pull requests of `repository` are to be listened to: it is set to `gh-listen`, or to `auto` and no webhook serves it. Not before the receiver has been looked for. */
  listens(repository: string): boolean;
  /** Where the rows get how listening stands for each repository, lower-cased: `read` answers it. */
  listeningFrom(read: () => ReadonlyMap<string, Listening>): void;
  receiverIs(state: ReceiverState): void;
  /** Reads the clones' origins, and on the first call the kept deliveries. */
  refresh(): Promise<void>;
  noteDeliveries(deliveries: readonly Delivered[]): Promise<void>;
}>;

export type SourceBookDependencies = Readonly<{
  /** The host's clones, read at each use: the board adds one it clones on demand. */
  clones: Readonly<Record<string, string>>;
  settings: Readonly<Record<string, EventSourceSetting>>;
  stateDir: string;
  /** Reads the origins of `clones`, as `warmOrigins` does. */
  origins: (clones: Readonly<Record<string, string>>) => Promise<OriginReader>;
  log: (line: string) => void;
  now?: () => number;
  /** The project's declared code repositories, which say whose checkout a clone under a declared key is. None when absent. */
  declared?: () => readonly DeclaredRepository[];
}>;

/** What one book remembers: what the receiver is, the origin reader, and the last delivery of each repository by its lower-cased `owner/name`, once the kept ones are loaded. */
export type Memory = Readonly<{ now: { receiver: ReceiverState | null; origin: OriginReader; isLoaded: boolean; listening: (() => ReadonlyMap<string, Listening>) | null }; delivered: Map<string, number> }>;

/** The clones of a board, each with the identity of its origin. */
export type Identities = Readonly<{ name: string; identity: string }>[];

/** Where the deliveries are noted: the file, the log, and what is remembered. */
export type DeliveryNote = Readonly<{ path: string; log: (line: string) => void; memory: Memory }>;
