import type { LabelledRead as Ask, RowsHelpers, RowsRun as Run } from "../../../../src/plugins/contracts/code-host-rows/record-shapes.types.ts";

/** A named read, with the `gh` runner it is handed, as the tests stub it. */
export type NamedReadStub = { name: string; read: (run: (arguments_: string[]) => string) => unknown; };

/** Undoes what a test set up. */
export type Cleanup = () => void;

/** The text a failed `gh` run carries, as far as it is read. */
export type RunFailureDetails = { message?: string; stderr?: unknown; stdout?: unknown; };

/** The arguments of `readClaimedRows`. */
export type ReadClaimedRowsArguments = { run: Run; repo?: string; log?: (line: string) => void; };

/** The pool and the claim label that a claim read needs. */
export type ClaimPoolArguments = { pool: Pool; claimLabel: string; };

/** The arguments of `collectPage`. */
export type CollectPageArguments = { ask: Ask; run: Run; after: string | null };

/** The cursor of the next page of a read. */
export type NextPageCursor = { after: string };

/** The arguments of `noteRefusal`. */
export type NoteRefusalArguments = { what: string; run: Run; error: unknown; log?: (line: string) => void; pool: Pool; };

/** What core knows of GitHub's rate-limit answers, handed in by the activation (`RowsHelpers.pool`). */
export type Pool = RowsHelpers["pool"];

/** A `read` of rows named `what`, made by `run`, and what a refusal of it is noted with: `log` and `pool`. */
export type RefusableRead<T> = { what: string; run: Run; log?: (line: string) => void; read: () => T; pool: Pool; };

/** What the first refusal for a rate limit said, for the life of this process. */
export type RefusalMemory = { refusal: string | null };
