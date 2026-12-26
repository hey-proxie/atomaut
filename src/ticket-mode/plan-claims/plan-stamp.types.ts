/**
 * What a plan records of the text it was planned against. `files` are the names of every file attached with the plan, the plan itself included.
 * It lives in the plan file, so any instance can read it and show the old text.
 */
export type PlanStamp = Readonly<{ updatedAt: string | null; hash: string; files: readonly string[]; description: string;
  /** When the board read the ticket the plan was written from (HEY-444). */
  ticketRead?: string;
  /** The moved paths, as `<repo>:<path>@<commit>`, the planner was told of: none of them counts again for this plan (HEY-444). */
  told?: readonly string[] }>;
