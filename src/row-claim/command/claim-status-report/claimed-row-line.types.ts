import type { ClaimedObjects,ClaimStatus } from "../../claim-record-reading.types.ts";

/** A claimed row as its line is printed: the subject, title, who filed it, its claim status and what it recorded. */
export type ClaimedRowPrint = { subject: string; title: string; filedBy: string; status: ClaimStatus; recorded: ClaimedObjects; };
