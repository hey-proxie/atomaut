/** Test support: what the two `scheduled-reading` test files share. */
import type { PostedComment, ScheduledRow } from "./scheduled-reading.types.ts";

export const SCRIPT = "git worktree list | wc -l";

export const R1 = "2026-10-10T19:00:00Z";

export const AFTER_R1 = Date.parse("2026-10-10T19:00:07Z");

export const body = (...lines: string[]) => ["## What it is", "", ...lines].join("\n");

export const row = (b: string, comments: string[] = []): ScheduledRow => ({ number: 3870, body: b, comments: comments.map((c) => ({ body: c })) });

export function recorder() {
  const posted: PostedComment[] = [];
  return { posted, post: async (rowNumber: number, comment: string) => void posted.push({ row: rowNumber, comment }) };
}
