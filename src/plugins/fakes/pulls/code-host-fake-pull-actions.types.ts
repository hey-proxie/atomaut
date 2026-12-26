import type { ChangeRef } from "../../contracts/code-host.ts";
import type { FakeComments, Pulls } from "../repository/code-host-fake-state.types.ts";

export type ActionRecord = { armed: string[]; reviewRequests: { ref: ChangeRef; reviewer: string }[] };

/** The scope a fake's comments are read and written in: its comments, the pulls, the calls it logs, and the login it acts as. */
export type CommentsScope = { state: FakeComments; pulls: Pulls; calls: string[]; login: string | null };

/** A pull request a fake closed: its URL and the comment left with the close. */
export type CloseRecord = { url: string; comment: string };
