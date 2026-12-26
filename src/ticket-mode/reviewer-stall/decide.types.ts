import type { ReviewerProgress } from "../../plugins/contracts/reviewer.types.ts";
import type { StallRecord } from "./record.types.ts";

export type Decision = Readonly<{ record: StallRecord; action: "none" | "nudge" | "replace" }>;

export type Seen = Exclude<ReviewerProgress, { unread: string }>;
