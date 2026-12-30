import type { IssueJson } from "../index.types.ts";
import type { Scope } from "./scope.types.ts";

/** What a blocker's add needs: the repository's reads and writes, the issue that is blocked and the blockers already held. */
export type BlockerLink = Readonly<{ scope: Scope; issue: IssueJson; held: Set<number> }>;
