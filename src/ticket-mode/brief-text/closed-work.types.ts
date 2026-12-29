import type { ClosedWork } from "../../plugins/contracts/code-host/pull-reads.types.ts";

/** What the board kept of a closed pull request: its unique work, or that it had none. A pull request closed without merging can hold work no other branch has, so its unique commits are kept. `posted` is true once the comment is on the ticket. */
export type ClosedWorkRecord =
  | Readonly<{ kind: "unique"; posted?: boolean } & ClosedWork>
  | Readonly<{ kind: "none"; posted?: boolean; number: number; url: string; base: string; branch: string; head: string }>;

/** The unique-work variant of a closed pull request's record. */
export type UniqueRecord = Readonly<{ kind: "unique" }>;
