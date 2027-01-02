import type { CloneReads, ReviewerBoard } from "../../../src/plugins/manifest/reviewer.types.ts";
import type { Clones } from "./port-context.types.ts";

/** A pull request's address: its repository (`owner/name`) and its number. */
export type PullAddress = { repository: string; number: number };

/** A cloned-only seat's key and the checkout its reviewer works in. */
export type ClonedSeat = { key: string; clone: string };

/** The inputs of {@link clonedSeatOf}: the primary's owner and the declared repositories, the host's clones, the clone keys, and the board's readers of a clone by its origin. */
export type ClonedSeatOptions = CloneReads & { clones: Clones; keys: ReadonlyMap<string, string> } & Pick<ReviewerBoard, "cloneOf" | "originOf">;

/** The checkout root a cloned-only seat's gate call names, when it has one. */
export type RepositoryRootOverride = { repoRoot?: string };
