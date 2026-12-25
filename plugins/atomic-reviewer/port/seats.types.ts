import type { DeclaredRepository } from "../../../src/project/declared-clone.types.ts";
import type { Clones } from "./port-context.types.ts";

/** A pull request's address: its repository (`owner/name`) and its number. */
export type PullAddress = { repository: string; number: number };

/** A cloned-only seat's key and the checkout its reviewer works in. */
export type ClonedSeat = { key: string; clone: string };

/** The inputs of {@link clonedSeatOf}: the primary's owner, the host's clones, the declared repositories and the clone keys. */
export type ClonedSeatOptions = { owner: string; clones: Clones; codes: readonly DeclaredRepository[]; keys: ReadonlyMap<string, string> };

/** The checkout root a cloned-only seat's gate call names, when it has one. */
export type RepositoryRootOverride = { repoRoot?: string };
