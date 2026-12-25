import type { CommandRunner, LineWriter } from "../index.types.ts";
import type { Asker } from "./stuck-cause-keys.types.ts";

/** A stuck row, and the cause key it is asked about. */
export type RowCause = { row: number; key: string; };

/** The seams a label row is asked again through: `gh`, the log and the asker. */
export type LabelReaskSeams = { run: CommandRunner; log: LineWriter; ask: Asker; };

/** A comment on a row: its id, its author's login, its time in epoch ms, and whether it carries the marker. */
export type ReaskComment = { id: number; login: string; at: number; marked: boolean; };

/** The escalation label's last event on a row: what the event was, when it happened, and who made it. */
export type LabelEvent = { event: string; at: number; by: string; };

/** When the escalation label came off a row, in epoch ms, and the login that took it off. */
export type LabelRemoval = { at: number; by: string; };

/** The facts a re-ask comment is written from: the cause, who removed the label and when, the comment they answered with, the time since, and the session's state. */
export type ReaskCommentFacts = {
  key: string; removed: LabelRemoval; answer?: Pick<ReaskComment, "id">; elapsedMs: number; state: string;
};

/** A re-ask about to be posted: the row, its cause, when and by whom the label came off, the row's comments, and the asker. */
export type ReaskPost = { row: number; key: string; removed: LabelRemoval; comments: ReaskComment[]; ask: Asker; };
