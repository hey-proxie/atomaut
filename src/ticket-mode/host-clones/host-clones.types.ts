import type { PoolContext } from "../pool/pool-context.types.ts";

/** What says which host file is read for its clones. */
export type HostClonesContext = Pick<PoolContext, "hostFile">;

/** The clone of each key, as the host file names them. */
export type Clones = Readonly<Record<string, string>>;

/** One re-read of the host file's clones. */
export type RereadClones = () => Promise<void>;

/** What stops the re-reading. */
export type StopRereading = () => void;

/** A timer that runs a re-read over and over, and answers what stops it. */
export type RereadEvery = (run: RereadClones) => StopRereading;
