// @ts-check
import type { CodeHost } from "../../plugins/contracts/code-host.types.ts";
import type { Offering } from "../../plugins/has-features.types.ts";
import type { PoolContext } from "../pool/pool-context.ts";
import type { Reading } from "./reading.ts";

/** A line said to the board's log. */
export type SayLine = (line: string) => void;

/** A file `reading:put` queued: its path, for a log line, and its text, or null when it could not be read. */
export type QueuedFile = Readonly<{ source: string; text: string | null }>;

/** A code host that reads artifacts: every recent one, or the newest alone. */
export type ArtifactHost = Offering<CodeHost, "readArtifactFiles"> | Offering<CodeHost, "readArtifactFile">;

/** What the sweep reads beside the code host: the repositories the board serves (`owner/name`), the readings queued on the host, what tells the chairman, and where a line is said. A test gives its own. */
export type ReadingReads = Readonly<{
  repositories: (context: PoolContext) => Promise<readonly string[]>;
  queued: (stateDirectory: string) => readonly QueuedFile[];
  announce: (readings: readonly Reading[], context: PoolContext) => Promise<ReadonlySet<string>>;
  say: SayLine;
}>;

/** The line-saying function and the clock a reading is read with. */
export type ReadingFromOptions = Readonly<{ say: SayLine; now: number }>;

/** Loads the project's config module, which holds the checkout of the board's project. */
export type CheckoutLoader = () => Promise<Readonly<{ HOME_CHECKOUT: string }>>;

/** An artifact a test's code host holds, as the host lists it: its text and when it was made. */
export type HeldArtifact = { text: string; createdAt: string };

/** The function that lets a test's slow read finish. */
export type Release = () => void;

/** A period's entry in the readings record, as the file holds it, with the targets it missed by id. */
export type StoredSeen = { period: string; misses: { id: string }[] };

/** The readings record as the file holds it: each reading's periods, by its name. */
export type StoredRecord = Record<string, StoredSeen[]>;
