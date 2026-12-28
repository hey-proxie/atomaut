import type { RowsRun } from "./plugins/contracts/code-host-rows/record-shapes.types.ts";

/** The options of a comment read: the runner the code host's reads go through, when a test injects one. */
export type CommentReadOptions = { run?: RowsRun; };

/** A proposed edit of one comment: the body to write, the digest the caller read, and the runner when a test injects one. */
export type CommentEdit = { next: string; expect: string | undefined; run?: RowsRun; };

/** The result of an edit that was written: the digests of the body it replaced and of the body it wrote. */
export type CommentWritten = { written: true; from: string; to: string; };

/** The result of an edit that was refused, with the reason it was not written. */
export type CommentNotWritten = { written: false; reason: string; };

/** The outcome of one edit: written, or refused with its reason. */
export type CommentEditOutcome = CommentWritten | CommentNotWritten;

/** What the pure edit check is given: the comment as it is now, the digest the caller read, and the proposed body. */
export type EditProposal = { current: string; expect: string | undefined; next: string; };
