import type { ReviewState } from "../../plugins/contracts/code-host/review.types.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import type { Miss } from "./misses.types.ts";

/** What a gate look works from: the pool, the pull request, its state at the head, and how the pool writes its reviewer memory. */
export type Look = Readonly<{ ctx: PoolContext; url: string; state: ReviewState; remember: () => void }>;

/** The head judged by a read: its key, the head and body pair seen, and the pairs cleared so far. */
export type JudgedHead = Readonly<{ key: string; seenAs: string; cleared: Set<string> }>;

/** Work that writes to standard error, as the board's tests run it. */
export type StderrWork = () => Promise<unknown>;

/** A pull request as a test edits it: its body may be unset. */
export type PullRun = Readonly<{ pull: { body?: string } }>;

/** The kind of one recorded send-back or held head, as the record keeps it. */
export type RecordedKind = Readonly<{ kind: string }>;

/** How to put back what was written to standard error before it was captured. */
export type StderrRestore = () => void;

/** A hold a test keeps as made by `release`, absent for one from before releases were recorded. */
export type ReleaseCase = Readonly<{ name: string; release: string | undefined }>;

/** The misses of a pull request whose description is `body`, as a test's paperwork check answers them. */
export type MissesOf = (body: string) => readonly Miss[];
