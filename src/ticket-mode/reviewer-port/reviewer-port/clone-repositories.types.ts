import type { Clock, OriginRun } from "../reviewer-port.types.ts";

/** The host's checkouts by repository name (`host.json`'s `clones`), which carry no owner: a name is one of this org's repositories. */
export type Clones = Readonly<Record<string, string>>;

/** The answer `git remote get-url origin` gives: its exit status, null when it did not start or was cut off, and what it printed. */
export type OriginAnswer = Readonly<{ status: number | null; stdout: string }>;

/** The clock and the reader a sweep reads one clone's origin with. */
export type OriginReads = Readonly<{ now: Clock; run: OriginRun }>;

/** A clone's kept origin: when it was read (epoch ms) and the URL it had then, undefined for none. */
export type KeptOrigin = { at: number; url: string | undefined };

/** A clone of the host's, as it is listed under its repository. */
export type ClonedRepository = { key: string; repository: string };
