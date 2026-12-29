import type { DependencyPull } from "../../plugins/contracts/code-host/pull-reads.types.ts";

/** The group pull request to read: its repository, the pull request, its group, and the account the board acts as (whose feedback is not read). */
export type GroupPull = Readonly<{ repository: string; pull: DependencyPull; group: string; self: string }>;

/** A failing check of a head: its name, and the address of its details, or null when it has none. */
export type FailedCheck = Readonly<{ name: string; detailsUrl: string | null }>;

/** A red group, to act on: its pull request, the head that stayed red and the failing checks of that head, with the key it is recorded under. */
export type RedGroup = Readonly<{ repository: string; pull: DependencyPull; group: string; recorded: string; head: string; failures: readonly FailedCheck[] }>;

/** A red head to rerun once: the key it is recorded under, the head, the pull request's address and the failing checks. */
export type RerunOfHead = Readonly<{ recorded: string; head: string; url: string; failures: readonly Readonly<{ detailsUrl: string | null }>[] }>;
