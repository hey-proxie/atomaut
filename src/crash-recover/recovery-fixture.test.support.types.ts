import type { ResumeAction } from "../crash-recover.types.ts";

/** What the ports recorded: what was announced, and what woke ceo. */
export type Heard = Readonly<{ said: string[]; woke: string[] }>;

/** The pane a stand-in for the launch flags is asked about. */
export type ResumedRole = Pick<ResumeAction, "role">;
