/** The fields of one report a fixture prints: the week it reports, the rows whose GitHub events are unread, and the definition lines before the weeks. */
export type ReportFields = { reported: string; unread: number; filler?: string[] };

/** One scenario of the weekly post: the declaration, the report each pass prints, and the faults and pool it runs with. */
export type Setup = {
  declaration?: unknown; reports: string[]; remaining?: string[]; ghFails?: boolean; traceFails?: boolean; env?: Record<string, string>; resource?: string;
};

/** What one run of the weekly post printed, posted and called: its status, its output, the comments, and the tool calls. */
export type Run = { status: number | null; stderr: string; stdout: string; comments: string[]; trace: string[]; gh: string[]; budget: string[] };
