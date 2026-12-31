import type { PullTries } from "./index.types.ts";
import type { PullSnapshot } from "./sweep.types.ts";

/** An open pull request the board may rerun the failed checks of: what it read, what it kept of the pull request at its head (`unread` when the record cannot be read), and how to write what it keeps at once. */
export type RedInput = Readonly<PullSnapshot & { tries: PullTries | "unread" | undefined; keep: (tries: PullTries) => void }>;

/** A red pull request: the jobs of its failed checks that can be rerun, and the names of the failed checks with no such job. */
export type RedCase = RedInput & Readonly<{ addresses: readonly string[]; jobless: readonly string[] }>;

/** A red pull request whose record of reruns was read: what was kept of it at its head, if anything. */
export type ReadRedCase = Omit<RedCase, "tries"> & Readonly<{ tries: PullTries | undefined }>;

/** Why the failed checks of a pull request are a person's, or null while there is nothing to list; `isUnread` when a read failed, so the last item stands. */
export type RedVerdict = Readonly<{ why: string | null; isUnread?: boolean }>;

/** Writes down the rerun asked for, with why the host refused it when it did; it answers true, as a rerun's claim does. */
export type RecordRerun = (refused?: string) => boolean;

/** The failed checks a test seeds: when they failed, and each check's address. */
export type RedChecks = Readonly<{ failedAt?: number | "untimed"; addresses?: Readonly<Record<string, string | null>> }>;

/** A test's sweep of its board. */
export type Sweeping = () => Promise<void>;
